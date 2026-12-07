import asyncio
from typing import Any, Dict, List, Optional
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query, status

from app.api.v1.dependencies import get_ai_provider, get_repository
from app.api.v1.schemas import AgentCreate, AgentExecute, AgentOut, AgentOverviewOut, AgentUpdate, ExecutionOut
from app.core.auth import AuthenticatedUser, get_current_user
from app.core.config import DEFAULT_GEMINI_MODEL, GEMINI_AGENT_MODELS, Settings, get_settings
from app.execution.engine import ExecutionEngine
from app.execution.dispatcher import ACTIVE_EXECUTIONS
from app.knowledge.context import ContextBuilder
from app.services.agents import TOOL_REGISTRY, execute_tool
from app.services.agent_executor import AgentExecutor
from app.services.ai import AIServiceError, AgentProvider
from app.services.supabase import SupabaseRepository

router = APIRouter(tags=["agents"])


def _agent(row: Dict[str, Any]) -> Dict[str, Any]:
    configured_model = row.get("model_name")
    model = configured_model if configured_model in GEMINI_AGENT_MODELS else DEFAULT_GEMINI_MODEL
    return {"id": row["id"], "workspace_id": row["workspace_id"], "name": row["name"], "description": row.get("description") or "", "role": row["role"], "system_prompt": row.get("system_prompt", ""), "model": model, "temperature": float(row.get("temperature", 0.2)), "max_output_tokens": row.get("max_output_tokens", 1200), "allowed_tools": row.get("tool_permissions") or [], "is_active": row.get("is_active", True), "is_builtin": row.get("is_builtin", False), "icon": row.get("icon", "Bot"), "executions_count": row.get("executions_count", 0), "last_executed_at": row.get("last_executed_at"), "created_at": row["created_at"], "updated_at": row["updated_at"]}


def _check_tools(tools: Optional[List[str]]) -> None:
    unknown = set(tools or []) - set(TOOL_REGISTRY)
    if unknown:
        raise HTTPException(status_code=422, detail={"code": "invalid_tool_permissions", "message": f"Unknown tools: {', '.join(sorted(unknown))}"})


def _check_model(model: Optional[str]) -> None:
    if model is not None and model not in GEMINI_AGENT_MODELS:
        raise HTTPException(status_code=422, detail={"code": "invalid_agent_model", "message": "Choose a supported Gemini model."})


@router.get("/agents", response_model=List[AgentOut])
async def list_agents(workspace_id: Optional[UUID] = Query(default=None), repository: SupabaseRepository = Depends(get_repository)):
    workspace = await repository.resolve_workspace(workspace_id)
    agents = await repository.ensure_builtin_agents(workspace["id"])
    async def activity(row):
        filters = {"workspace_id": f"eq.{workspace['id']}", "agent_id": f"eq.{row['id']}"}
        count, latest = await asyncio.gather(repository.count("agent_executions", filters), repository.list_executions(workspace["id"], agent_id=UUID(row["id"]), limit=1))
        return _agent({**row, "executions_count": count, "last_executed_at": latest[0]["created_at"] if latest else None})
    return await asyncio.gather(*(activity(row) for row in agents))


@router.post("/agents", response_model=AgentOut, status_code=status.HTTP_201_CREATED)
async def create_agent(request: AgentCreate, repository: SupabaseRepository = Depends(get_repository)):
    _check_tools(request.allowed_tools)
    _check_model(request.model)
    workspace = await repository.resolve_workspace(request.workspace_id)
    return _agent(await repository.create_agent(workspace["id"], request.model_dump(exclude={"workspace_id"})))


@router.get("/agents/overview", response_model=AgentOverviewOut)
async def agent_overview(workspace_id: Optional[UUID] = Query(default=None), repository: SupabaseRepository = Depends(get_repository)):
    workspace = await repository.resolve_workspace(workspace_id)
    workspace_id = workspace["id"]
    agents = await repository.ensure_builtin_agents(workspace_id)
    successful, failed, active_runs, recent = await asyncio.gather(
        repository.count("agent_executions", {"workspace_id": f"eq.{workspace_id}", "status": "eq.completed"}),
        repository.count("agent_executions", {"workspace_id": f"eq.{workspace_id}", "status": "eq.failed"}),
        repository.list_running_executions(workspace_id),
        repository.list_executions(workspace_id, limit=8),
    )
    active_count = sum(1 for agent in agents if agent.get("is_active"))
    executing_count = len({run["agent_id"] for run in active_runs if run.get("agent_id")})
    return {"workspace_id": workspace_id, "total_agents": len(agents), "active_agents": active_count, "inactive_agents": len(agents) - active_count, "executing_agents": executing_count, "successful_executions": successful, "failed_executions": failed, "recent_activity": recent}


@router.get("/agents/{agent_id}", response_model=AgentOut)
async def get_agent(agent_id: UUID, repository: SupabaseRepository = Depends(get_repository)):
    return _agent(await repository.get_agent(agent_id))


@router.patch("/agents/{agent_id}", response_model=AgentOut)
async def update_agent(agent_id: UUID, request: AgentUpdate, repository: SupabaseRepository = Depends(get_repository)):
    existing = await repository.get_agent(agent_id)
    if existing.get("is_builtin") and any(key != "is_active" for key in request.model_fields_set):
        raise HTTPException(status_code=403, detail={"code": "builtin_agent_protected", "message": "Built-in agents cannot be edited. Duplicate this agent to customize it."})
    values = request.model_dump(exclude_unset=True, exclude_none=True)
    _check_tools(values.get("allowed_tools"))
    _check_model(values.get("model"))
    return _agent(await repository.update_agent(agent_id, values))


@router.delete("/agents/{agent_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_agent(agent_id: UUID, repository: SupabaseRepository = Depends(get_repository)):
    if (await repository.get_agent(agent_id)).get("is_builtin"):
        raise HTTPException(status_code=403, detail={"code": "builtin_agent_protected", "message": "Built-in agents cannot be deleted."})
    await repository.delete_agent(agent_id)


@router.post("/agents/{agent_id}/duplicate", response_model=AgentOut, status_code=status.HTTP_201_CREATED)
async def duplicate_agent(agent_id: UUID, repository: SupabaseRepository = Depends(get_repository)):
    source = await repository.get_agent(agent_id)
    source_model = source.get("model_name")
    values = {"name": f"{source['name']} Copy", "description": source.get("description") or "", "role": source["role"], "system_prompt": source["system_prompt"], "model": source_model if source_model in GEMINI_AGENT_MODELS else DEFAULT_GEMINI_MODEL, "temperature": source.get("temperature", 0.2), "max_output_tokens": source.get("max_output_tokens", 1200), "allowed_tools": source.get("tool_permissions", []), "is_active": False, "icon": source.get("icon", "Bot")}
    return _agent(await repository.create_agent(source["workspace_id"], values))


@router.post("/agents/{agent_id}/execute", response_model=ExecutionOut, status_code=status.HTTP_201_CREATED)
async def execute_agent(agent_id: UUID, request: AgentExecute, repository: SupabaseRepository = Depends(get_repository), provider: AgentProvider = Depends(get_ai_provider), user: AuthenticatedUser = Depends(get_current_user), settings: Settings = Depends(get_settings)):
    agent = await repository.get_agent(agent_id)
    if not agent.get("is_active"):
        raise HTTPException(status_code=409, detail={"code": "agent_inactive", "message": "Activate this agent before running it."})
    if not settings.supabase_service_role_key:
        raise HTTPException(status_code=503, detail={"code": "supabase_service_role_not_configured", "message": "Configure SUPABASE_SERVICE_ROLE_KEY on the API server to persist agent execution records."})
    permissions = agent.get("tool_permissions") or []
    _check_tools(permissions)
    temperature = float(agent.get("temperature", 0.2))
    max_tokens = int(agent.get("max_output_tokens", 1200))
    overrides = request.configuration or {}
    if set(overrides) - {"temperature", "max_output_tokens", "tool_calls"}:
        raise HTTPException(status_code=422, detail={"code": "invalid_execution_configuration", "message": "Execution overrides support temperature, max_output_tokens, and explicitly permitted tool_calls only."})
    if "temperature" in overrides:
        temperature = float(overrides["temperature"])
        if not 0 <= temperature <= 2: raise HTTPException(status_code=422, detail="temperature must be between 0 and 2")
    if "max_output_tokens" in overrides:
        max_tokens = int(overrides["max_output_tokens"])
        if not 64 <= max_tokens <= 8192: raise HTTPException(status_code=422, detail="max_output_tokens must be between 64 and 8192")
    tool_calls = overrides.get("tool_calls", [])
    if not isinstance(tool_calls, list) or len(tool_calls) > 5:
        raise HTTPException(status_code=422, detail={"code": "invalid_tool_calls", "message": "Provide at most five tool calls."})
    tool_results = []
    for call in tool_calls:
        if not isinstance(call, dict) or set(call) != {"name", "arguments"} or not isinstance(call.get("arguments"), dict):
            raise HTTPException(status_code=422, detail={"code": "invalid_tool_call", "message": "Each tool call needs a name and an arguments object."})
        name = call["name"]
        if name not in permissions:
            raise HTTPException(status_code=403, detail={"code": "tool_permission_denied", "message": f"Agent is not allowed to use {name}."})
        if name not in TOOL_REGISTRY or not TOOL_REGISTRY[name]["enabled"]:
            raise HTTPException(status_code=422, detail={"code": "tool_unavailable", "message": "Requested tool is unavailable."})
        try:
            tool_results.append({"tool": name, "result": execute_tool(name, call["arguments"])})
        except (ValueError, TypeError, ArithmeticError, SyntaxError) as exc:
            raise HTTPException(status_code=422, detail={"code": "invalid_tool_input", "message": str(exc)}) from exc
    retrieved = await ContextBuilder(repository, settings).build(
        agent["workspace_id"], request.input, extra_context=request.context, strict=False,
    )
    context_text = retrieved["context"] or request.context
    if retrieved["citations"]:
        context_text = (context_text or "") + "\n\nSource references (cite only these retrieved sources):\n" + "\n".join(
            f"[S{index}] [{source['document_name']}](/knowledge?document={source['document_id']}&chunk={source['chunk_id']}) (document_id={source['document_id']}, chunk_id={source['chunk_id']}"
            + (f", page={source['page_number']}" if source.get("page_number") else "")
            + (f", section={source['section_title']}" if source.get("section_title") else "") + ")"
            for index, source in enumerate(retrieved["citations"], 1)
        )
    if request.conversation_id:
        if not settings.supabase_service_role_key:
            raise HTTPException(status_code=503, detail={"code": "supabase_service_role_not_configured", "message": "Configure SUPABASE_SERVICE_ROLE_KEY to save agent replies to conversations."})
        conversation = await repository.get_conversation(request.conversation_id)
        if conversation["workspace_id"] != agent["workspace_id"]:
            raise HTTPException(status_code=404, detail={"code": "conversation_not_found", "message": "Conversation unavailable."})
    if request.task_id:
        task = await repository.get_task(request.task_id)
        if task["workspace_id"] != agent["workspace_id"]:
            raise HTTPException(status_code=404, detail={"code": "task_not_found", "message": "Task unavailable."})
    lifecycle = None
    if hasattr(repository, "create_engine_execution"):
        engine = ExecutionEngine(repository)
        lifecycle = await engine.create(workspace_id=agent["workspace_id"], user_id=user.id, execution_type="agent",
            request={"agent_id": str(agent_id), "input": request.input, "conversation_id": str(request.conversation_id) if request.conversation_id else None},
            task_id=str(request.task_id) if request.task_id else None, timeout_seconds=settings.execution_default_timeout_seconds)
        lifecycle = await engine.transition(lifecycle, "validating")
        lifecycle = await engine.transition(lifecycle, "running")
    try:
        if lifecycle:
            await engine.event(lifecycle, "agent.started", {"agent_id": str(agent_id), "agent_name": agent["name"]})
            current_task = asyncio.current_task()
            if current_task: ACTIVE_EXECUTIONS[str(lifecycle["id"])] = current_task
        run = await asyncio.wait_for(AgentExecutor(repository, provider).execute(agent, user.id, request.input, temperature, max_tokens, context_text, request.conversation_id, request.task_id, tool_results), timeout=settings.execution_default_timeout_seconds)
        if lifecycle:
            await repository._patch("executions", {"id": f"eq.{lifecycle['id']}"}, {"agent_execution_id": run["id"]}, user_owned=True)
            current = await repository.get_engine_execution(UUID(lifecycle["id"]))
            await engine.transition(current, "completed", result={"agent_execution_id": run["id"], "model": run.get("model"), "input_tokens": run.get("input_tokens"), "output_tokens": run.get("output_tokens")})
            await engine.event(current, "agent.completed", {"agent_id": str(agent_id), "agent_execution_id": run["id"]})
        return run
    except asyncio.CancelledError:
        if lifecycle:
            current = await repository.get_engine_execution(UUID(lifecycle["id"]))
            if current["status"] in {"running", "validating"}: await engine.transition(current, "cancelled", cancellation_reason="Agent execution was cancelled. Provider cancellation is best effort.")
        raise
    except asyncio.TimeoutError:
        if lifecycle:
            current = await repository.get_engine_execution(UUID(lifecycle["id"]))
            await engine.transition(current, "timed_out", error_message="Agent execution exceeded its configured timeout.")
        raise HTTPException(504, detail={"code": "agent_execution_timeout", "message": "Agent execution exceeded its configured timeout. Provider cancellation is best effort."})
    except HTTPException as exc:
        if lifecycle:
            current = await repository.get_engine_execution(UUID(lifecycle["id"]))
            if current["status"] in {"running", "validating"}: await engine.transition(current, "failed", error_message="Agent execution was rejected or failed.")
        raise
    except AIServiceError as exc:
        if lifecycle:
            current = await repository.get_engine_execution(UUID(lifecycle["id"]))
            if current["status"] in {"running", "validating"}: await engine.transition(current, "failed", error_message=str(exc)[:1000])
        raise HTTPException(status_code=exc.status_code, detail={"code": exc.code, "message": str(exc)}) from exc
    except Exception as exc:
        if lifecycle:
            current = await repository.get_engine_execution(UUID(lifecycle["id"]))
            if current["status"] in {"running", "validating"}: await engine.transition(current, "failed", error_message="Agent execution failed unexpectedly.")
        raise HTTPException(status_code=502, detail={"code": "agent_execution_failed", "message": "Agent execution failed unexpectedly."}) from exc
    finally:
        if lifecycle: ACTIVE_EXECUTIONS.pop(str(lifecycle["id"]), None)


@router.get("/agents/{agent_id}/executions", response_model=List[ExecutionOut])
async def agent_executions(agent_id: UUID, limit: int = Query(default=100, ge=1, le=500), repository: SupabaseRepository = Depends(get_repository)):
    agent = await repository.get_agent(agent_id)
    return await repository.list_executions(agent["workspace_id"], agent_id=agent_id, limit=limit)


@router.get("/executions", response_model=List[ExecutionOut])
async def executions(workspace_id: Optional[UUID] = Query(default=None), limit: int = Query(default=100, ge=1, le=500), repository: SupabaseRepository = Depends(get_repository)):
    workspace = await repository.resolve_workspace(workspace_id)
    return await repository.list_executions(workspace["id"], limit=limit)


@router.get("/executions/{execution_id}", response_model=ExecutionOut)
async def execution(execution_id: UUID, repository: SupabaseRepository = Depends(get_repository)):
    return await repository.get_execution(execution_id)
