from datetime import datetime, timezone
from typing import Any, Dict, Optional
from uuid import UUID

from app.services.supabase import SupabaseRepository


class IntelligenceEvents:
    """Persist task events and structured agent messages through user-JWT RLS."""

    def __init__(self, repository: SupabaseRepository, task: Dict[str, Any], execution_id: Optional[str] = None):
        self.repository = repository
        self.task = task
        self.execution_id = execution_id

    async def publish(self, event_type: str, payload: Optional[Dict[str, Any]] = None) -> None:
        values = {
            "task_id": self.task["id"], "workspace_id": self.task["workspace_id"],
            "user_id": self.task["created_by"], "event_type": event_type,
            "payload": payload or {}, "created_at": datetime.now(timezone.utc).isoformat(),
        }
        await self.repository.create_intelligence_event(values)
        if self.execution_id:
            safe_keys = {"stage", "status", "task_type", "complexity", "subtask_id", "agent_id", "agent_name", "cycle", "attempt", "usage", "failed_subtasks", "count"}
            safe_payload = {key: value for key, value in (payload or {}).items() if key in safe_keys}
            await self.repository.create_engine_event({
                "execution_id": self.execution_id, "workspace_id": self.task["workspace_id"],
                "user_id": self.task["created_by"], "event_type": event_type,
                "payload": safe_payload, "created_at": values["created_at"],
            })

    async def message(self, message_type: str, content: str, correlation_id: str,
                      sender_agent_id: Optional[str] = None, receiver_agent_id: Optional[str] = None,
                      structured_payload: Optional[Dict[str, Any]] = None) -> None:
        await self.repository.create_intelligence_message({
            "task_id": self.task["id"], "workspace_id": self.task["workspace_id"],
            "user_id": self.task["created_by"], "sender_agent_id": sender_agent_id,
            "receiver_agent_id": receiver_agent_id, "message_type": message_type,
            "content": content[:8000], "structured_payload": structured_payload or {},
            "correlation_id": correlation_id, "created_at": datetime.now(timezone.utc).isoformat(),
        })
