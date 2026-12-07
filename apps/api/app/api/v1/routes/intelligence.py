from datetime import datetime, timezone
from typing import Any, Dict, List
from uuid import UUID

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException

from app.api.v1.dependencies import get_ai_provider, get_repository
from app.api.v1.schemas import TaskCreate, TaskOut
from app.core.auth import AuthenticatedUser
from app.core.auth import get_current_user
from app.core.config import Settings, get_settings
from app.intelligence.events import IntelligenceEvents
from app.intelligence.orchestrator import ACTIVE_CANCELLATIONS
from app.execution.engine import ExecutionEngine
from app.execution.dispatcher import launch_execution
from app.services.ai import GeminiChatProvider
from app.services.supabase import SupabaseRepository

router = APIRouter(prefix="/intelligence", tags=["intelligence"])


def _owned(task: Dict[str, Any], user: AuthenticatedUser) -> None:
    if task.get("created_by") != user.id:
        raise HTTPException(status_code=404, detail={"code": "not_found", "message": "Task not found."})


async def _task(task_id: UUID, repository: SupabaseRepository, user: AuthenticatedUser) -> Dict[str, Any]:
    task = await repository.get_task(task_id)
    _owned(task, user)
    return task


@router.post("/execute", response_model=TaskOut, status_code=202)
async def execute_intelligence(
    request: TaskCreate,
    background: BackgroundTasks,
    repository: SupabaseRepository = Depends(get_repository),
    user: AuthenticatedUser = Depends(get_current_user),
    settings: Settings = Depends(get_settings),
    provider: GeminiChatProvider = Depends(get_ai_provider),
) -> TaskOut:
    if request.priority not in {"low", "normal", "high"}:
        raise HTTPException(status_code=422, detail={"code": "invalid_priority", "message": "Priority must be low, normal, or high."})
    conversation = await repository.get_conversation(request.conversation_id) if request.conversation_id else None
    workspace = await repository.resolve_workspace(request.workspace_id or (UUID(conversation["workspace_id"]) if conversation else None))
    if conversation and conversation["workspace_id"] != workspace["id"]:
        raise HTTPException(status_code=422, detail={"code": "workspace_mismatch", "message": "The task and conversation must belong to the same workspace."})
    task = await repository.create_task(workspace["id"], request.conversation_id, request.objective.strip(), request.priority)
    execution = await ExecutionEngine(repository).create(
        workspace_id=workspace["id"], user_id=user.id, execution_type="intelligence",
        request={"objective": task["objective"], "conversation_id": task.get("conversation_id")},
        task_id=task["id"], timeout_seconds=settings.intelligence_max_duration_seconds,
        max_retries=settings.intelligence_max_agent_retries,
    )
    background.add_task(launch_execution, execution, repository, provider, settings)
    return TaskOut.model_validate(task)


@router.get("/tasks/{task_id}", response_model=TaskOut)
async def intelligence_task(task_id: UUID, repository: SupabaseRepository = Depends(get_repository), user: AuthenticatedUser = Depends(get_current_user)) -> TaskOut:
    return TaskOut.model_validate(await _task(task_id, repository, user))


@router.get("/tasks/{task_id}/plan")
async def intelligence_plan(task_id: UUID, repository: SupabaseRepository = Depends(get_repository), user: AuthenticatedUser = Depends(get_current_user)) -> Dict[str, Any]:
    task = await _task(task_id, repository, user)
    return {"task_id": str(task_id), "plan": task.get("plan") or {}}


@router.get("/tasks/{task_id}/agents")
async def intelligence_agents(task_id: UUID, repository: SupabaseRepository = Depends(get_repository), user: AuthenticatedUser = Depends(get_current_user)) -> List[Dict[str, Any]]:
    await _task(task_id, repository, user)
    return await repository.list_intelligence_subtasks(task_id)


@router.get("/tasks/{task_id}/messages")
async def intelligence_messages(task_id: UUID, repository: SupabaseRepository = Depends(get_repository), user: AuthenticatedUser = Depends(get_current_user)) -> List[Dict[str, Any]]:
    await _task(task_id, repository, user)
    return await repository.list_intelligence_messages(task_id)


@router.get("/tasks/{task_id}/events")
async def intelligence_events(task_id: UUID, repository: SupabaseRepository = Depends(get_repository), user: AuthenticatedUser = Depends(get_current_user)) -> List[Dict[str, Any]]:
    await _task(task_id, repository, user)
    return await repository.list_intelligence_events(task_id)


@router.get("/tasks/{task_id}/result")
async def intelligence_result(task_id: UUID, repository: SupabaseRepository = Depends(get_repository), user: AuthenticatedUser = Depends(get_current_user)) -> Dict[str, Any]:
    task = await _task(task_id, repository, user)
    return {"task_id": str(task_id), "status": task.get("status"), "result": task.get("result") or {}}


@router.post("/tasks/{task_id}/cancel")
async def cancel_intelligence(task_id: UUID, repository: SupabaseRepository = Depends(get_repository), user: AuthenticatedUser = Depends(get_current_user)) -> Dict[str, Any]:
    task = await _task(task_id, repository, user)
    if task.get("status") in {"completed", "failed", "cancelled"}:
        return {"task_id": str(task_id), "status": task["status"]}
    signal = ACTIVE_CANCELLATIONS.get(str(task_id))
    if signal:
        signal.set()
    execution = await repository.get_engine_execution_for_task(task_id)
    if execution and execution.get("status") in {"queued", "validating", "running", "retrying", "waiting_for_approval"}:
        await ExecutionEngine(repository).transition(execution, "cancelled", cancellation_reason="Cancellation requested from task detail.")
    updated = await repository.update_task(task_id, {"status": "cancelled", "error_message": "Cancellation requested.", "completed_at": datetime.now(timezone.utc).isoformat()})
    await IntelligenceEvents(repository, task).publish("intelligence.cancelled", {"requested": True})
    return {"task_id": str(task_id), "status": updated["status"]}
