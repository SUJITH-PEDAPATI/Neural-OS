"""Human approval persistence and bounded wait/resume for guarded operations."""
import asyncio
from datetime import datetime, timedelta, timezone
from typing import Any, Dict

from fastapi import HTTPException

from app.execution.engine import ExecutionEngine


class ApprovalRejected(Exception):
    pass


class ApprovalManager:
    def __init__(self, repository):
        self.repository = repository

    async def request_and_wait(self, execution: Dict[str, Any], *, action: str, description: str,
                               requested_by: str, input_summary: str, risk_level: str,
                               expires_in_seconds: int = 86400) -> Dict[str, Any]:
        row = await self.repository.create_approval({
            "execution_id": execution["id"], "workspace_id": execution["workspace_id"],
            "user_id": execution["user_id"], "requested_by": requested_by,
            "action": action, "description": description, "input_summary": input_summary[:2000],
            "risk_level": risk_level,
            "expires_at": (datetime.now(timezone.utc) + timedelta(seconds=expires_in_seconds)).isoformat(),
        })
        engine = ExecutionEngine(self.repository)
        await engine.event(execution, "approval.required", {"approval_id": row["id"], "action": action, "risk_level": risk_level})
        waiting = await engine.transition(execution, "waiting_for_approval")
        try:
            while datetime.now(timezone.utc) < datetime.fromisoformat(row["expires_at"].replace("Z", "+00:00")):
                current = await self.repository.get_approval(row["id"])
                if current["status"] == "approved":
                    await engine.transition(waiting, "running")
                    return current
                if current["status"] in {"rejected", "cancelled", "expired"}:
                    raise ApprovalRejected("The requested action was not approved.")
                await asyncio.sleep(1)
            await self.repository.expire_approval(row["id"])
            await engine.event(waiting, "approval.expired", {"approval_id": row["id"]})
            raise ApprovalRejected("Approval request expired before a decision was made.")
        except asyncio.CancelledError:
            await self.repository.cancel_approval(row["id"])
            await engine.event(waiting, "approval.cancelled", {"approval_id": row["id"]})
            raise

    async def decide(self, approval_id, decision: str) -> Dict[str, Any]:
        row = await self.repository.get_approval(approval_id)
        if row["status"] != "pending":
            raise HTTPException(status_code=409, detail={"code": "approval_not_pending", "message": "This approval has already been decided."})
        if datetime.fromisoformat(row["expires_at"].replace("Z", "+00:00")) <= datetime.now(timezone.utc):
            await self.repository.expire_approval(approval_id)
            raise HTTPException(status_code=409, detail={"code": "approval_expired", "message": "This approval request has expired."})
        return await self.repository.decide_approval(approval_id, decision)
