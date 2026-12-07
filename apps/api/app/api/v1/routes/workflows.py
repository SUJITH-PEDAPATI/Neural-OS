import asyncio
from typing import Any, Dict, List, Optional
from uuid import UUID

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Query, status

from app.api.v1.dependencies import get_ai_provider, get_repository
from app.api.v1.schemas import WorkflowCreate, WorkflowOut, WorkflowRunCreate, WorkflowRunOut, WorkflowStepOut, WorkflowUpdate, WorkflowValidate
from app.core.auth import AuthenticatedUser, get_current_user
from app.core.config import Settings, get_settings
from app.execution.engine import ExecutionEngine
from app.execution.dispatcher import launch_execution
from app.services.ai import AgentProvider
from app.services.supabase import SupabaseRepository
from app.services.workflows import WorkflowExecutor, validate_graph, validate_input_mapping, validate_start_input

router = APIRouter(tags=["workflows"])


async def _validation(graph: Dict[str, Any], workspace_id: str, repository: SupabaseRepository, input_data: Optional[Dict[str, Any]] = None) -> List[Dict[str, Any]]:
    agents = await repository.list_agents(workspace_id)
    errors = validate_graph(graph, {str(agent["id"]) for agent in agents if agent.get("is_active")})
    if input_data is not None:
        errors.extend(validate_input_mapping(graph, input_data))
        errors.extend(validate_start_input(graph, input_data))
    return errors


@router.post("/workflows/validate")
async def validate_workflow(request: WorkflowValidate, repository: SupabaseRepository = Depends(get_repository)):
    workspace = await repository.resolve_workspace(request.workspace_id)
    errors = await _validation(request.graph_data.model_dump(), workspace["id"], repository)
    return {"valid": not errors, "errors": errors}


@router.post("/workflows", response_model=WorkflowOut, status_code=status.HTTP_201_CREATED)
async def create_workflow(request: WorkflowCreate, repository: SupabaseRepository = Depends(get_repository)):
    workspace = await repository.resolve_workspace(request.workspace_id)
    if request.status not in {"draft", "active", "archived"}: raise HTTPException(422, detail="Invalid workflow status.")
    graph = request.graph_data.model_dump()
    return await repository.create_workflow(workspace["id"], {"name": request.name.strip(), "description": request.description, "graph_data": graph, "status": request.status})


@router.get("/workflows", response_model=List[WorkflowOut])
async def list_workflows(workspace_id: Optional[UUID] = Query(default=None), repository: SupabaseRepository = Depends(get_repository)):
    workspace = await repository.resolve_workspace(workspace_id)
    rows = await repository.list_workflows(workspace["id"])
    async def activity(row: Dict[str, Any]) -> Dict[str, Any]:
        count, latest = await asyncio.gather(
            repository.count("workflow_runs", {"workflow_id": f"eq.{row['id']}"}),
            repository.list_workflow_runs(UUID(row["id"]), 1),
        )
        return {**row, "execution_count": count, "last_executed_at": latest[0]["created_at"] if latest else None}
    return await asyncio.gather(*(activity(row) for row in rows))


@router.get("/workflows/overview")
async def workflow_overview(workspace_id: Optional[UUID] = Query(default=None), repository: SupabaseRepository = Depends(get_repository)):
    workspace = await repository.resolve_workspace(workspace_id)
    wid = workspace["id"]
    workflows = await repository.list_workflows(wid)
    total_runs, completed, failed, recent = await asyncio.gather(
        repository.count("workflow_runs", {"workspace_id": f"eq.{wid}"}),
        repository.count("workflow_runs", {"workspace_id": f"eq.{wid}", "status": "eq.completed"}),
        repository.count("workflow_runs", {"workspace_id": f"eq.{wid}", "status": "eq.failed"}),
        repository.list_workspace_workflow_runs(wid, 8),
    )
    return {"total_workflows": len(workflows), "active_workflows": sum(row.get("status") == "active" for row in workflows), "draft_workflows": sum(row.get("status") == "draft" for row in workflows), "completed_runs": completed, "failed_runs": failed, "total_runs": total_runs, "recent_runs": recent}


@router.get("/workflows/{workflow_id}", response_model=WorkflowOut)
async def get_workflow(workflow_id: UUID, repository: SupabaseRepository = Depends(get_repository)):
    return await repository.get_workflow(workflow_id)


@router.patch("/workflows/{workflow_id}", response_model=WorkflowOut)
async def update_workflow(workflow_id: UUID, request: WorkflowUpdate, repository: SupabaseRepository = Depends(get_repository)):
    values = request.model_dump(exclude_unset=True, exclude_none=True)
    if "status" in values and values["status"] not in {"draft", "active", "archived"}: raise HTTPException(422, detail="Invalid workflow status.")
    if "name" in values: values["name"] = values["name"].strip()
    if "graph_data" in values and hasattr(values["graph_data"], "model_dump"): values["graph_data"] = values["graph_data"].model_dump()
    return await repository.update_workflow(workflow_id, values)


@router.delete("/workflows/{workflow_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_workflow(workflow_id: UUID, repository: SupabaseRepository = Depends(get_repository)):
    await repository.delete_workflow(workflow_id)


@router.post("/workflows/{workflow_id}/duplicate", response_model=WorkflowOut, status_code=status.HTTP_201_CREATED)
async def duplicate_workflow(workflow_id: UUID, repository: SupabaseRepository = Depends(get_repository)):
    source = await repository.get_workflow(workflow_id)
    return await repository.create_workflow(source["workspace_id"], {"name": f"{source['name']} Copy"[:120], "description": source.get("description", ""), "graph_data": source["graph_data"], "status": "draft"})


@router.post("/workflows/{workflow_id}/validate")
async def validate_saved_workflow(workflow_id: UUID, repository: SupabaseRepository = Depends(get_repository)):
    workflow = await repository.get_workflow(workflow_id)
    errors = await _validation(workflow["graph_data"], workflow["workspace_id"], repository)
    return {"valid": not errors, "errors": errors}


async def _execute_run(workflow: Dict[str, Any], user_id: str, input_data: Dict[str, Any], run: Dict[str, Any], repository: SupabaseRepository, provider: AgentProvider) -> None:
    await WorkflowExecutor(repository, provider).execute(workflow, user_id, input_data, run)


@router.post("/workflows/{workflow_id}/runs", response_model=WorkflowRunOut, status_code=status.HTTP_202_ACCEPTED)
async def run_workflow(workflow_id: UUID, request: WorkflowRunCreate, background_tasks: BackgroundTasks, repository: SupabaseRepository = Depends(get_repository), user: AuthenticatedUser = Depends(get_current_user), provider: AgentProvider = Depends(get_ai_provider), settings: Settings = Depends(get_settings)):
    workflow = await repository.get_workflow(workflow_id)
    if workflow["user_id"] != user.id: raise HTTPException(404, detail={"code": "workflow_not_found", "message": "Workflow unavailable."})
    errors = await _validation(workflow["graph_data"], workflow["workspace_id"], repository, request.input_data)
    if errors: raise HTTPException(422, detail={"code": "workflow_invalid", "message": "Workflow validation failed.", "errors": errors})
    run = await repository.create_workflow_run({"workflow_id": workflow["id"], "workspace_id": workflow["workspace_id"], "user_id": user.id, "input_data": request.input_data, "status": "queued"})
    if hasattr(repository, "create_engine_execution"):
        execution = await ExecutionEngine(repository).create(workspace_id=workflow["workspace_id"], user_id=user.id, execution_type="workflow", request={"workflow_id": str(workflow_id), "workflow_run_id": run["id"], "input_data": request.input_data}, timeout_seconds=settings.execution_default_timeout_seconds, max_retries=0)
        await repository._patch("executions", {"id": f"eq.{execution['id']}"}, {"workflow_run_id": run["id"]}, user_owned=True)
        background_tasks.add_task(launch_execution, execution, repository, provider, settings)
    else:
        background_tasks.add_task(_execute_run, workflow, user.id, request.input_data, run, repository, provider)
    return run


@router.get("/workflows/{workflow_id}/runs", response_model=List[WorkflowRunOut])
async def workflow_runs(workflow_id: UUID, limit: int = Query(100, ge=1, le=500), repository: SupabaseRepository = Depends(get_repository)):
    await repository.get_workflow(workflow_id)
    return await repository.list_workflow_runs(workflow_id, limit)


@router.get("/workflow-runs/{run_id}", response_model=WorkflowRunOut)
async def get_workflow_run(run_id: UUID, repository: SupabaseRepository = Depends(get_repository)):
    return await repository.get_workflow_run(run_id)


@router.get("/workflow-runs/{run_id}/steps", response_model=List[WorkflowStepOut])
async def workflow_steps(run_id: UUID, repository: SupabaseRepository = Depends(get_repository)):
    await repository.get_workflow_run(run_id)
    return await repository.list_workflow_steps(run_id)


@router.post("/workflow-runs/{run_id}/retry", response_model=WorkflowRunOut, status_code=status.HTTP_202_ACCEPTED)
async def retry_workflow(run_id: UUID, background_tasks: BackgroundTasks, repository: SupabaseRepository = Depends(get_repository), user: AuthenticatedUser = Depends(get_current_user), provider: AgentProvider = Depends(get_ai_provider), settings: Settings = Depends(get_settings)):
    previous = await repository.get_workflow_run(run_id)
    if previous["status"] != "failed": raise HTTPException(409, detail={"code": "run_not_failed", "message": "Only failed workflow runs can be retried."})
    if previous["user_id"] != user.id: raise HTTPException(404, detail={"code": "workflow_run_not_found", "message": "Workflow run unavailable."})
    workflow = await repository.get_workflow(UUID(previous["workflow_id"]))
    if workflow["user_id"] != user.id: raise HTTPException(404, detail={"code": "workflow_not_found", "message": "Workflow unavailable."})
    input_data = previous.get("input_data") or {}
    errors = await _validation(workflow["graph_data"], workflow["workspace_id"], repository, input_data)
    if errors: raise HTTPException(422, detail={"code": "workflow_invalid", "message": "Workflow validation failed.", "errors": errors})
    run = await repository.create_workflow_run({"workflow_id": workflow["id"], "workspace_id": workflow["workspace_id"], "user_id": user.id, "input_data": input_data, "status": "queued"})
    if hasattr(repository, "create_engine_execution"):
        execution = await ExecutionEngine(repository).create(workspace_id=workflow["workspace_id"], user_id=user.id, execution_type="workflow", request={"workflow_id": workflow["id"], "workflow_run_id": run["id"], "input_data": input_data}, timeout_seconds=settings.execution_default_timeout_seconds, max_retries=0)
        await repository._patch("executions", {"id": f"eq.{execution['id']}"}, {"workflow_run_id": run["id"]}, user_owned=True)
        background_tasks.add_task(launch_execution, execution, repository, provider, settings)
    else:
        background_tasks.add_task(_execute_run, workflow, user.id, input_data, run, repository, provider)
    return run
