"""Common, validated execution lifecycle shared by existing executors."""
from __future__ import annotations

from datetime import datetime, timezone
from typing import Any, Dict, Optional
from uuid import UUID

from fastapi import HTTPException

TERMINAL = {"completed", "failed", "cancelled", "timed_out"}
TRANSITIONS = {
    "queued": {"validating", "cancelled", "failed"},
    "validating": {"running", "waiting_for_approval", "failed", "cancelled"},
    "running": {"completed", "failed", "cancelled", "timed_out", "waiting_for_approval", "retrying"},
    "retrying": {"running", "failed", "cancelled"},
    "waiting_for_approval": {"running", "failed", "cancelled"},
}


def validate_transition(current: str, next_status: str) -> None:
    if next_status not in TRANSITIONS.get(current, set()):
        raise HTTPException(status_code=409, detail={"code": "invalid_execution_transition", "message": f"Cannot move execution from {current} to {next_status}."})


class ExecutionEngine:
    """Persists one shared lifecycle without taking over agent/workflow reasoning."""

    def __init__(self, repository):
        self.repository = repository

    async def create(self, *, workspace_id: str, user_id: str, execution_type: str,
                     request: Dict[str, Any], task_id: Optional[str] = None,
                     idempotency_key: Optional[str] = None, timeout_seconds: int = 600,
                     max_retries: int = 0) -> Dict[str, Any]:
        existing = await self.repository.find_idempotent_execution(workspace_id, idempotency_key) if idempotency_key else None
        if existing:
            if existing["user_id"] != user_id:
                raise HTTPException(status_code=409, detail={"code": "idempotency_conflict", "message": "That idempotency key is already in use."})
            existing["_created"] = False
            return existing
        record = await self.repository.create_engine_execution({
            "workspace_id": workspace_id, "user_id": user_id, "execution_type": execution_type,
            "task_id": task_id, "request": request, "idempotency_key": idempotency_key,
            "timeout_seconds": int(timeout_seconds), "max_retries": int(max_retries), "status": "queued",
        })
        if not record.pop("_created", True):
            record["_created"] = False
            return record
        record["_created"] = True
        await self.event(record, "execution.created", {"execution_type": execution_type, "status": "queued"})
        await self.event(record, "execution.queued", {"status": "queued"})
        return record

    async def transition(self, record: Dict[str, Any], status: str, **changes: Any) -> Dict[str, Any]:
        validate_transition(record["status"], status)
        updated = await self.repository.transition_engine_execution(UUID(record["id"]), status, changes)
        event_name = "execution.started" if status == "running" else f"execution.{status}"
        await self.event(updated, event_name, {k: v for k, v in changes.items() if k != "result"})
        return updated

    async def event(self, record: Dict[str, Any], event_type: str, payload: Optional[Dict[str, Any]] = None, actor_user_id: Optional[str] = None) -> Dict[str, Any]:
        return await self.repository.create_engine_event({
            "execution_id": record["id"], "workspace_id": record["workspace_id"],
            "user_id": actor_user_id or record["user_id"], "event_type": event_type,
            "payload": payload or {}, "created_at": datetime.now(timezone.utc).isoformat(),
        })
