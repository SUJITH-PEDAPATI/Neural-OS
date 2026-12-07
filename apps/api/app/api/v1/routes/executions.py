"""Central execution, approval and authenticated WebSocket APIs."""
import asyncio
import json
import secrets
import time
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List, Optional
from uuid import UUID

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Query, WebSocket, WebSocketDisconnect
from fastapi import Body

from app.api.v1.dependencies import get_ai_provider, get_repository
from app.api.v1.schemas import ApprovalCreate, ApprovalDecision, EngineExecutionCreate, EngineExecutionOut, ExecutionCancel
from app.core.auth import AuthenticatedUser, get_current_user
from app.core.config import Settings, get_settings
from app.execution.approvals import ApprovalManager
from app.execution.dispatcher import ACTIVE_EXECUTIONS, launch_execution
from app.execution.engine import ExecutionEngine
from app.services.ai import AgentProvider
from app.services.supabase import SupabaseRepository

router = APIRouter(tags=["execution-engine"])
WS_TICKETS: Dict[str, tuple[str, str, float]] = {}


@router.post("/executions", response_model=EngineExecutionOut, status_code=202)
async def create_execution(request: EngineExecutionCreate, background: BackgroundTasks,
                           repository: SupabaseRepository = Depends(get_repository),
                           user: AuthenticatedUser = Depends(get_current_user),
                           settings: Settings = Depends(get_settings),
                           provider: AgentProvider = Depends(get_ai_provider)):
    workspace = await repository.resolve_workspace(request.workspace_id)
    if request.idempotency_key:
        prior = await repository.find_idempotent_execution(workspace["id"], request.idempotency_key)
        if prior:
            if prior["user_id"] != user.id:
                raise HTTPException(409, detail={"code": "idempotency_conflict", "message": "That idempotency key is already in use."})
            return prior
    if request.conversation_id:
        conversation = await repository.get_conversation(request.conversation_id)
        if conversation["workspace_id"] != workspace["id"]:
            raise HTTPException(404, detail="Conversation unavailable.")
    if request.task_id:
        task = await repository.get_task(request.task_id)
        if task["workspace_id"] != workspace["id"] or task["created_by"] != user.id:
            raise HTTPException(404, detail="Task unavailable.")
    task_id = str(request.task_id) if request.task_id else None
    target: Dict[str, Any] = {}
    if request.execution_type == "agent":
        target = await repository.get_agent(request.agent_id)
        if target["workspace_id"] != workspace["id"] or not target.get("is_active"):
            raise HTTPException(404, detail="Agent unavailable.")
    if request.execution_type == "workflow":
        target = await repository.get_workflow(request.workflow_id)
        if target["workspace_id"] != workspace["id"] or target["user_id"] != user.id:
            raise HTTPException(404, detail="Workflow unavailable.")
    payload = request.model_dump(mode="json", exclude={"workspace_id", "idempotency_key", "timeout_seconds", "max_retries", "task_id", "input"})
    if request.input is not None: payload["input"] = request.input
    record = await ExecutionEngine(repository).create(
        workspace_id=workspace["id"], user_id=user.id, execution_type=request.execution_type,
        request=payload, task_id=task_id, idempotency_key=request.idempotency_key,
        timeout_seconds=request.timeout_seconds or settings.execution_default_timeout_seconds, max_retries=request.max_retries,
    )
    if not record.get("_created"):
        return record
    if request.execution_type == "intelligence":
        if record.get("task_id"):
            return record
        try:
            task = await repository.create_task(workspace["id"], request.conversation_id, request.objective.strip(), "normal")
            linked = await repository._patch("executions", {"id": f"eq.{record['id']}"}, {"task_id": task["id"]}, user_owned=True)
            if not linked: raise HTTPException(502, detail="Execution task could not be linked.")
            record = linked[0]
        except Exception:
            current = await repository.get_engine_execution(UUID(record["id"]))
            if current["status"] == "queued": await ExecutionEngine(repository).transition(current, "failed", error_message="Task initialization failed.")
            raise
    background.add_task(launch_execution, record, repository, provider, settings)
    return record


@router.get("/tools")
async def list_tools():
    from app.services.agents import TOOL_REGISTRY
    return [{"tool_id": key, "name": key.replace("_", " ").title(), **value} for key, value in TOOL_REGISTRY.items() if value.get("enabled")]


@router.get("/executions/summary")
async def execution_summary(workspace_id: Optional[UUID] = Query(None), status: Optional[str] = Query(None, pattern="^(queued|validating|running|waiting_for_approval|retrying|completed|failed|cancelled|timed_out)$"), q: Optional[str] = Query(None, max_length=100), repository: SupabaseRepository = Depends(get_repository)):
    workspace = await repository.resolve_workspace(workspace_id)
    counts = await asyncio.gather(
        repository.count("executions", {"workspace_id": f"eq.{workspace['id']}", "status": "in.(queued,validating,running,retrying,waiting_for_approval)"}),
        repository.count("executions", {"workspace_id": f"eq.{workspace['id']}", "status": "eq.queued"}),
        repository.count("executions", {"workspace_id": f"eq.{workspace['id']}", "status": "eq.completed"}),
        repository.count("executions", {"workspace_id": f"eq.{workspace['id']}", "status": "in.(failed,timed_out)"}),
        repository.count("executions", {"workspace_id": f"eq.{workspace['id']}"}),
    )
    filters = {"workspace_id": f"eq.{workspace['id']}"}
    if status: filters["status"] = f"eq.{status}"
    if q:
        import re
        needle = re.sub(r"[^A-Za-z0-9_-]", "", q)[:80]
        if needle:
            if re.fullmatch(r"[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}", needle): filters["id"] = f"eq.{needle}"
            else: filters["or"] = f"(execution_type.ilike.*{needle}*,status.ilike.*{needle}*)"
    filtered = counts[4] if not status and not q else await repository.count("executions", filters)
    return {"workspace_id": workspace["id"], "active": counts[0], "queued": counts[1], "completed": counts[2], "failed": counts[3], "total": counts[4], "filtered_total": filtered}


@router.post("/tools/{tool_id}/execute", status_code=202)
async def execute_tool_request(tool_id: str, background: BackgroundTasks, workspace_id: UUID = Query(...), tool_input: Dict[str, Any] = Body(...),
                               repository: SupabaseRepository = Depends(get_repository),
                               user: AuthenticatedUser = Depends(get_current_user), settings: Settings = Depends(get_settings),
                               provider: AgentProvider = Depends(get_ai_provider)):
    from app.services.agents import TOOL_REGISTRY
    tool = TOOL_REGISTRY.get(tool_id)
    if not tool or not tool.get("enabled"):
        raise HTTPException(404, detail={"code": "tool_unavailable", "message": "Tool unavailable."})
    workspace = await repository.resolve_workspace(workspace_id)
    record = await ExecutionEngine(repository).create(workspace_id=workspace["id"], user_id=user.id,
        execution_type="tool", request={"tool_id": tool_id, "tool_input": tool_input},
        timeout_seconds=max(30, min(settings.execution_default_timeout_seconds, int(tool.get("timeout_seconds", 0)) + 30)), max_retries=0)
    background.add_task(launch_execution, record, repository, provider, settings)
    return record


@router.get("/executions", response_model=List[Dict[str, Any]])
async def list_executions(workspace_id: Optional[UUID] = Query(None), source: str = Query("legacy", pattern="^(legacy|engine)$"),
                          status: Optional[str] = Query(None, pattern="^(queued|validating|running|waiting_for_approval|retrying|completed|failed|cancelled|timed_out)$"), limit: int = Query(100, ge=1, le=500),
                          offset: int = Query(0, ge=0),
                          q: Optional[str] = Query(None, max_length=100), sort: str = Query("desc", pattern="^(asc|desc)$"),
                          repository: SupabaseRepository = Depends(get_repository)):
    workspace = await repository.resolve_workspace(workspace_id)
    if source == "engine":
        rows = await repository.list_engine_executions(workspace["id"], limit, status, offset, q, sort)
        for index, row in enumerate(rows):
            if row.get("user_id") != repository.user.id or row.get("status") not in {"queued", "validating", "running", "retrying", "waiting_for_approval"} or str(row["id"]) in ACTIVE_EXECUTIONS:
                continue
            try: stale = datetime.fromisoformat(row["updated_at"].replace("Z", "+00:00")) < datetime.now(timezone.utc) - timedelta(seconds=60)
            except (ValueError, TypeError): stale = False
            if stale:
                rows[index] = await ExecutionEngine(repository).transition(row, "failed", error_message="Execution was interrupted by an API restart. Review its history before retrying.")
                if row.get("task_id") and row["execution_type"] == "intelligence":
                    task = await repository.get_task(UUID(row["task_id"]))
                    if task.get("status") in {"queued", "planning", "running", "waiting_approval"}:
                        await repository.update_task(UUID(row["task_id"]), {"status": "failed", "error_message": "Execution was interrupted by an API restart.", "completed_at": datetime.now(timezone.utc).isoformat()})
                for approval in await repository.cancel_pending_approvals(UUID(row["id"])):
                    await ExecutionEngine(repository).event(rows[index], "approval.cancelled", {"approval_id": approval["id"]})
        return rows
    rows = await repository.list_executions(workspace["id"], limit=limit)
    return rows


@router.get("/executions/{execution_id}")
async def get_execution(execution_id: UUID, source: str = Query("legacy", pattern="^(legacy|engine)$"),
                        repository: SupabaseRepository = Depends(get_repository)):
    return await repository.get_engine_execution(execution_id) if source == "engine" else await repository.get_execution(execution_id)


@router.post("/executions/{execution_id}/cancel")
async def cancel_execution(execution_id: UUID, request: ExecutionCancel = ExecutionCancel(),
                           repository: SupabaseRepository = Depends(get_repository), user: AuthenticatedUser = Depends(get_current_user)):
    record = await repository.get_engine_execution(execution_id)
    if record["user_id"] != user.id:
        raise HTTPException(404, detail="Execution unavailable.")
    if record["status"] not in {"queued", "validating", "running", "retrying", "waiting_for_approval"}:
        raise HTTPException(409, detail={"code": "execution_not_cancellable", "message": "This execution has already finished."})
    updated = await ExecutionEngine(repository).transition(record, "cancelled", cancellation_reason=request.reason)
    for approval in await repository.cancel_pending_approvals(execution_id):
        await ExecutionEngine(repository).event(updated, "approval.cancelled", {"approval_id": approval["id"]})
    active = ACTIVE_EXECUTIONS.get(str(execution_id))
    if active and not active.done():
        active.cancel()
    if record.get("task_id"):
        from app.intelligence.orchestrator import ACTIVE_CANCELLATIONS
        signal = ACTIVE_CANCELLATIONS.get(str(record["task_id"]))
        if signal: signal.set()
        if record["execution_type"] == "intelligence":
            task = await repository.get_task(UUID(record["task_id"]))
            if task.get("status") in {"queued", "planning", "running", "waiting_approval"}:
                await repository.update_task(UUID(record["task_id"]), {"status": "cancelled", "error_message": request.reason, "completed_at": datetime.now(timezone.utc).isoformat()})
    return updated


@router.get("/executions/{execution_id}/events")
async def execution_events(execution_id: UUID, after: int = Query(0, ge=0), limit: int = Query(500, ge=1, le=1000),
                           repository: SupabaseRepository = Depends(get_repository)):
    await repository.get_engine_execution(execution_id)
    return await repository.list_engine_events(execution_id, after, limit)


@router.post("/executions/{execution_id}/websocket-ticket")
async def create_websocket_ticket(execution_id: UUID, repository: SupabaseRepository = Depends(get_repository), user: AuthenticatedUser = Depends(get_current_user)):
    record = await repository.get_engine_execution(execution_id)
    if record["user_id"] != user.id: raise HTTPException(404, detail="Execution unavailable.")
    now = time.monotonic()
    for key, value in list(WS_TICKETS.items()):
        if value[2] < now: WS_TICKETS.pop(key, None)
    ticket = secrets.token_urlsafe(32)
    WS_TICKETS[ticket] = (str(execution_id), user.access_token, now + 60)
    return {"ticket": ticket, "expires_in": 60}


@router.get("/executions/{execution_id}/result")
async def execution_result(execution_id: UUID, repository: SupabaseRepository = Depends(get_repository)):
    record = await repository.get_engine_execution(execution_id)
    return {"execution_id": str(execution_id), "status": record["status"], "result": record.get("result"), "error_message": record.get("error_message")}


@router.post("/executions/{execution_id}/retry", response_model=EngineExecutionOut, status_code=202)
async def retry_execution(execution_id: UUID, background: BackgroundTasks, repository: SupabaseRepository = Depends(get_repository),
                          user: AuthenticatedUser = Depends(get_current_user), settings: Settings = Depends(get_settings),
                          provider: AgentProvider = Depends(get_ai_provider)):
    previous = await repository.get_engine_execution(execution_id)
    if previous["user_id"] != user.id: raise HTTPException(404, detail="Execution unavailable.")
    if previous["status"] not in {"failed", "timed_out"}: raise HTTPException(409, detail="Only failed or timed out executions can be retried.")
    if previous["execution_type"] not in {"intelligence", "tool"}:
        raise HTTPException(409, detail={"code": "unsafe_retry", "message": "This execution type may have repeated side effects and cannot be retried automatically."})
    next_count = int(previous.get("retry_count", 0)) + 1
    if next_count > int(previous.get("max_retries", 0)):
        raise HTTPException(409, detail={"code": "retry_limit_reached", "message": "This execution has reached its configured retry limit."})
    workspace = await repository.resolve_workspace(UUID(previous["workspace_id"]))
    task_id = previous.get("task_id")
    if previous["execution_type"] == "tool":
        from app.services.agents import TOOL_REGISTRY
        tool = TOOL_REGISTRY.get(previous.get("request", {}).get("tool_id"))
        if not tool or tool.get("permission_level") != "READ":
            raise HTTPException(409, detail={"code": "unsafe_retry", "message": "Only read-only tools can be retried."})
    if previous["execution_type"] == "intelligence":
        old_task = await repository.get_task(UUID(task_id))
        new_task = await repository.create_task(workspace["id"], old_task.get("conversation_id"), old_task["objective"], old_task.get("priority", "normal"))
        task_id = new_task["id"]
    clone = await ExecutionEngine(repository).create(workspace_id=workspace["id"], user_id=user.id,
        execution_type=previous["execution_type"], request=previous["request"], task_id=task_id,
        timeout_seconds=previous["timeout_seconds"], max_retries=previous["max_retries"])
    clone_id = UUID(clone["id"])
    clone_rows = await repository._patch("executions", {"id": f"eq.{clone_id}"}, {"retry_count": next_count, "parent_execution_id": str(execution_id)}, user_owned=True)
    clone = clone_rows[0] if clone_rows else await repository.get_engine_execution(clone_id)
    await ExecutionEngine(repository).event(clone, "execution.retrying", {"parent_execution_id": str(execution_id), "attempt": next_count})
    background.add_task(launch_execution, clone, repository, provider, settings)
    return clone


@router.get("/approvals")
async def list_approvals(workspace_id: Optional[UUID] = Query(None), status: Optional[str] = Query(None), limit: int = Query(100, ge=1, le=500), repository: SupabaseRepository = Depends(get_repository)):
    workspace = await repository.resolve_workspace(workspace_id)
    return await repository.list_approvals(workspace["id"], status, limit)


@router.get("/approvals/{approval_id}")
async def get_approval(approval_id: UUID, repository: SupabaseRepository = Depends(get_repository)):
    return await repository.get_approval(approval_id)


@router.post("/approvals/{approval_id}/approve")
async def approve(approval_id: UUID, decision: ApprovalDecision = ApprovalDecision(), repository: SupabaseRepository = Depends(get_repository)):
    row = await ApprovalManager(repository).decide(approval_id, "approved")
    await ExecutionEngine(repository).event(await repository.get_engine_execution(UUID(row["execution_id"])), "approval.approved", {"approval_id": str(approval_id)}, actor_user_id=repository.user.id)
    return row


@router.post("/approvals/{approval_id}/reject")
async def reject(approval_id: UUID, decision: ApprovalDecision = ApprovalDecision(), repository: SupabaseRepository = Depends(get_repository)):
    row = await ApprovalManager(repository).decide(approval_id, "rejected")
    await ExecutionEngine(repository).event(await repository.get_engine_execution(UUID(row["execution_id"])), "approval.rejected", {"approval_id": str(approval_id)}, actor_user_id=repository.user.id)
    return row


@router.websocket("/ws/executions/{execution_id}")
async def monitor_execution(websocket: WebSocket, execution_id: UUID, ticket: str = Query(...), after: int = Query(0),
                            settings: Settings = Depends(get_settings)):
    try:
        ticket_data = WS_TICKETS.pop(ticket, None)
        if not ticket_data or ticket_data[0] != str(execution_id) or ticket_data[2] < time.monotonic(): raise ValueError("Invalid or expired socket ticket")
        token = ticket_data[1]
        import httpx
        async with httpx.AsyncClient(timeout=10) as client:
            response = await client.get(f"{settings.supabase_url.rstrip('/')}/auth/v1/user", headers={"apikey": settings.supabase_anon_key, "Authorization": f"Bearer {token}"})
        if response.is_error: raise ValueError("Invalid session")
        identity = response.json()
        user = AuthenticatedUser(id=identity["id"], email=identity.get("email"), access_token=token)
        repository = SupabaseRepository(settings, user)
        execution = await repository.get_engine_execution(execution_id)
        if execution["user_id"] != user.id: raise ValueError("Execution unavailable")
    except Exception:
        await websocket.close(code=4401)
        return
    await websocket.accept()
    last = max(0, after)
    try:
        while True:
            events = await repository.list_engine_events(execution_id, last, 100)
            for event in events:
                await websocket.send_json(event)
                last = max(last, int(event["sequence_number"]))
            execution = await repository.get_engine_execution(execution_id)
            if execution["status"] in {"completed", "failed", "cancelled", "timed_out"} and not events:
                await websocket.send_json({"event_type": "execution.snapshot", "execution": execution})
                break
            await asyncio.sleep(1)
    except WebSocketDisconnect:
        return
