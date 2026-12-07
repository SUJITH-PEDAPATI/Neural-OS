import logging
import re
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional, Sequence, Union
from urllib.parse import quote
from uuid import UUID

import httpx
from fastapi import HTTPException

from app.core.auth import AuthenticatedUser
from app.core.config import Settings

logger = logging.getLogger("neuralos.supabase")
JsonValue = Union[Dict[str, Any], List[Dict[str, Any]], None]


class SupabaseRepository:
    """PostgREST client that forwards the user's JWT so Supabase RLS stays authoritative."""

    def __init__(self, settings: Settings, user: AuthenticatedUser):
        self.settings = settings
        self.user = user
        self.rest_url = f"{settings.supabase_url.rstrip('/')}/rest/v1"
        self.headers = {
            "apikey": settings.supabase_anon_key,
            "Authorization": f"Bearer {user.access_token}",
            "Content-Type": "application/json",
        }

    async def _request(
        self,
        method: str,
        table: str,
        params: Optional[Dict[str, str]] = None,
        payload: Optional[Union[Dict[str, Any], Sequence[Dict[str, Any]]]] = None,
        prefer: Optional[str] = None,
        range_header: Optional[str] = None,
        service_role: bool = False,
    ) -> httpx.Response:
        headers = dict(self.headers)
        if service_role:
            key = self.settings.supabase_service_role_key
            if not key:
                raise HTTPException(status_code=503, detail={"code": "supabase_service_role_not_configured", "message": "Configure SUPABASE_SERVICE_ROLE_KEY on the API server to store assistant replies securely."})
            headers["apikey"] = key
            if key.startswith("sb_secret_"):
                # Current Supabase secret keys are opaque API keys, not JWTs.
                # Sending one as a Bearer token makes gateways reject it.
                headers.pop("Authorization", None)
            else:
                # Legacy service_role keys are JWTs and remain valid.
                headers["Authorization"] = f"Bearer {key}"
        if prefer:
            headers["Prefer"] = prefer
        if range_header:
            headers["Range"] = range_header
        try:
            async with httpx.AsyncClient(timeout=20.0) as client:
                response = await client.request(method, f"{self.rest_url}/{table}", params=params, json=payload, headers=headers)
        except httpx.TimeoutException as exc:
            raise HTTPException(status_code=504, detail={"code": "database_timeout", "message": "Supabase took too long to respond."}) from exc
        except httpx.HTTPError as exc:
            raise HTTPException(status_code=503, detail={"code": "database_unavailable", "message": "Could not connect to Supabase."}) from exc

        if response.status_code in (401, 403):
            raise HTTPException(status_code=403, detail={"code": "workspace_access_denied", "message": "You do not have access to this workspace data."})
        if response.is_error:
            # Avoid returning Postgres details, tokens, or SQL to clients.
            logger.error("Supabase %s %s failed with status %s", method, table, response.status_code)
            raise HTTPException(status_code=502, detail={"code": "database_request_failed", "message": "Supabase could not complete the request."})
        return response

    @staticmethod
    def _json(response: httpx.Response) -> JsonValue:
        if not response.content:
            return None
        return response.json()

    @staticmethod
    def _rows(data: JsonValue) -> List[Dict[str, Any]]:
        if isinstance(data, list):
            return data
        if isinstance(data, dict):
            return [data]
        return []

    @staticmethod
    def _one(data: JsonValue, not_found: str = "The requested record was not found.") -> Dict[str, Any]:
        rows = SupabaseRepository._rows(data)
        if not rows:
            raise HTTPException(status_code=404, detail={"code": "not_found", "message": not_found})
        return rows[0]

    async def _select(self, table: str, params: Dict[str, str], limit: Optional[int] = None) -> List[Dict[str, Any]]:
        if limit is not None:
            params = {**params, "limit": str(limit)}
        return self._rows(self._json(await self._request("GET", table, params=params)))

    async def _insert(self, table: str, payload: Union[Dict[str, Any], Sequence[Dict[str, Any]]]) -> JsonValue:
        return self._json(await self._request("POST", table, payload=payload, prefer="return=representation"))

    async def _patch(self, table: str, params: Dict[str, str], payload: Dict[str, Any], user_owned: bool = False) -> List[Dict[str, Any]]:
        if user_owned:
            params = {**params, "user_id": f"eq.{self.user.id}"}
        return self._rows(self._json(await self._request("PATCH", table, params=params, payload=payload, prefer="return=representation")))

    async def list_workspaces(self) -> List[Dict[str, Any]]:
        memberships = await self._select(
            "workspace_members",
            {"select": "workspace_id,role,workspaces(id,name)", "user_id": f"eq.{self.user.id}", "order": "created_at.asc"},
            limit=100,
        )
        result = []
        for item in memberships:
            workspace = item.get("workspaces")
            if isinstance(workspace, dict):
                result.append({"id": workspace.get("id"), "name": workspace.get("name"), "role": item.get("role", "member")})
        if result:
            return result
        # New/legacy auth accounts get a personal workspace through the same
        # user JWT and owner_id RLS policy. The DB trigger adds membership.
        created = self._one(await self._insert("workspaces", {"name": "Personal Space", "owner_id": self.user.id}), "Could not create a personal workspace.")
        return [{"id": created["id"], "name": created["name"], "role": "owner"}]

    async def resolve_workspace(self, workspace_id: Optional[UUID]) -> Dict[str, Any]:
        workspaces = await self.list_workspaces()
        if workspace_id is not None:
            selected = next((workspace for workspace in workspaces if workspace.get("id") == str(workspace_id)), None)
            if selected is None:
                raise HTTPException(status_code=404, detail={"code": "workspace_not_found", "message": "That workspace is unavailable to your account."})
            return selected
        if not workspaces:
            raise HTTPException(status_code=409, detail={"code": "workspace_required", "message": "Create or join a workspace before continuing."})
        return workspaces[0]

    async def list_conversations(self, workspace_id: str, limit: int = 100) -> List[Dict[str, Any]]:
        return await self._select("conversations", {"select": "*", "workspace_id": f"eq.{workspace_id}", "order": "updated_at.desc"}, limit)

    async def create_conversation(self, workspace_id: str, title: str) -> Dict[str, Any]:
        row = {"workspace_id": workspace_id, "user_id": self.user.id, "title": title}
        return self._one(await self._insert("conversations", row), "Conversation was not created.")

    async def get_conversation(self, conversation_id: UUID, owner_only: bool = False) -> Dict[str, Any]:
        params = {"select": "*", "id": f"eq.{conversation_id}"}
        if owner_only:
            params["user_id"] = f"eq.{self.user.id}"
        return self._one(await self._select("conversations", params, limit=1))

    async def update_conversation(self, conversation_id: UUID, title: str) -> Dict[str, Any]:
        rows = await self._patch("conversations", {"id": f"eq.{conversation_id}"}, {"title": title, "updated_at": datetime.now(timezone.utc).isoformat()}, user_owned=True)
        return self._one(rows)

    async def delete_conversation(self, conversation_id: UUID) -> None:
        response = await self._request("DELETE", "conversations", params={"id": f"eq.{conversation_id}", "user_id": f"eq.{self.user.id}"}, prefer="return=representation")
        self._one(self._json(response))

    async def list_messages(self, conversation_id: UUID, limit: int = 100, offset: int = 0) -> List[Dict[str, Any]]:
        response = await self._request("GET", "messages", params={"select": "*", "conversation_id": f"eq.{conversation_id}", "order": "created_at.asc", "limit": str(limit), "offset": str(offset)})
        return self._rows(self._json(response))

    async def recent_messages(self, conversation_id: UUID, limit: int = 20) -> List[Dict[str, Any]]:
        response = await self._request("GET", "messages", params={"select": "role,content", "conversation_id": f"eq.{conversation_id}", "order": "created_at.desc", "limit": str(limit)})
        return list(reversed(self._rows(self._json(response))))

    async def create_messages(self, conversation_id: UUID, user_content: str, assistant_content: str, model: str) -> List[Dict[str, Any]]:
        response = await self._request(
            "POST",
            "rpc/append_conversation_exchange",
            payload={"target_conversation": str(conversation_id), "actor_user_id": self.user.id, "actor_email": self.user.email or "Workspace member", "user_content": user_content, "assistant_content": assistant_content, "model_name": model},
            prefer="return=representation",
            service_role=True,
        )
        return self._rows(self._json(response))

    async def list_tasks(self, workspace_id: str, limit: int = 100) -> List[Dict[str, Any]]:
        return await self._select("tasks", {"select": "*", "workspace_id": f"eq.{workspace_id}", "order": "created_at.desc"}, limit)

    async def create_engine_execution(self, values: Dict[str, Any]) -> Dict[str, Any]:
        if values.get("idempotency_key"):
            payload = self._json(await self._request("POST", "executions", params={"on_conflict": "workspace_id,user_id,idempotency_key"}, payload=values, prefer="resolution=ignore-duplicates,return=representation"))
            rows = self._rows(payload)
            if rows:
                rows[0]["_created"] = True
                return rows[0]
            existing = await self.find_idempotent_execution(values["workspace_id"], values["idempotency_key"])
            if existing and existing["user_id"] == values["user_id"]:
                existing["_created"] = False
                return existing
            raise HTTPException(status_code=409, detail={"code": "idempotency_conflict", "message": "That idempotency key is already in use."})
        row = self._one(await self._insert("executions", values), "Execution could not be queued.")
        row["_created"] = True
        return row

    async def find_idempotent_execution(self, workspace_id: str, key: str) -> Optional[Dict[str, Any]]:
        rows = await self._select("executions", {"select": "*", "workspace_id": f"eq.{workspace_id}", "idempotency_key": f"eq.{key}"}, 1)
        return rows[0] if rows else None

    async def get_engine_execution(self, execution_id: UUID) -> Dict[str, Any]:
        return self._one(await self._select("executions", {"select": "*", "id": f"eq.{execution_id}"}, 1), "Execution not found.")

    async def get_engine_execution_for_task(self, task_id: UUID) -> Optional[Dict[str, Any]]:
        rows = await self._select("executions", {"select": "*", "task_id": f"eq.{task_id}", "order": "created_at.desc"}, 1)
        return rows[0] if rows else None

    async def list_engine_executions(self, workspace_id: str, limit: int = 100, status: Optional[str] = None, offset: int = 0, query: Optional[str] = None, sort: str = "desc") -> List[Dict[str, Any]]:
        params = {"select": "*", "workspace_id": f"eq.{workspace_id}", "order": f"created_at.{sort}"}
        if status: params["status"] = f"eq.{status}"
        if offset: params["offset"] = str(offset)
        needle = re.sub(r"[^A-Za-z0-9_-]", "", (query or ""))[:80]
        if needle:
            if re.fullmatch(r"[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}", needle): params["id"] = f"eq.{needle}"
            else: params["or"] = f"(execution_type.ilike.*{needle}*,status.ilike.*{needle}*)"
        return await self._select("executions", params, limit)

    async def transition_engine_execution(self, execution_id: UUID, next_status: str, changes: Dict[str, Any]) -> Dict[str, Any]:
        response = await self._request("POST", "rpc/transition_execution", payload={"target_id": str(execution_id), "next_status": next_status, "changes": changes}, prefer="return=representation")
        return self._one(self._json(response), "Execution transition could not be persisted.")

    async def create_engine_event(self, values: Dict[str, Any]) -> Dict[str, Any]:
        return self._one(await self._insert("execution_events", values), "Execution event could not be saved.")

    async def list_engine_events(self, execution_id: UUID, after_sequence: int = 0, limit: int = 500) -> List[Dict[str, Any]]:
        return await self._select("execution_events", {"select": "*", "execution_id": f"eq.{execution_id}", "sequence_number": f"gt.{after_sequence}", "order": "sequence_number.asc"}, limit)

    async def cancel_engine_execution(self, execution_id: UUID, reason: str) -> Dict[str, Any]:
        return await self.transition_engine_execution(execution_id, "cancelled", {"cancellation_reason": reason})

    async def create_approval(self, values: Dict[str, Any]) -> Dict[str, Any]:
        return self._one(await self._insert("execution_approvals", values), "Approval request could not be created.")

    async def get_approval(self, approval_id: UUID) -> Dict[str, Any]:
        return self._one(await self._select("execution_approvals", {"select": "*", "id": f"eq.{approval_id}"}, 1), "Approval not found.")

    async def list_approvals(self, workspace_id: str, status: Optional[str] = None, limit: int = 100) -> List[Dict[str, Any]]:
        params = {"select": "*", "workspace_id": f"eq.{workspace_id}", "order": "requested_at.desc"}
        if status: params["status"] = f"eq.{status}"
        return await self._select("execution_approvals", params, limit)

    async def decide_approval(self, approval_id: UUID, decision: str) -> Dict[str, Any]:
        rows = await self._patch("execution_approvals", {"id": f"eq.{approval_id}", "status": "eq.pending"}, {"status": decision, "decision_by": self.user.id, "decided_at": datetime.now(timezone.utc).isoformat()}, user_owned=False)
        return self._one(rows, "Approval is no longer pending or is unavailable.")

    async def expire_approval(self, approval_id: UUID) -> Optional[Dict[str, Any]]:
        rows = await self._patch("execution_approvals", {"id": f"eq.{approval_id}", "status": "eq.pending"}, {"status": "expired", "decision_by": self.user.id, "decided_at": datetime.now(timezone.utc).isoformat()}, user_owned=False)
        return rows[0] if rows else None

    async def cancel_approval(self, approval_id: UUID) -> Optional[Dict[str, Any]]:
        rows = await self._patch("execution_approvals", {"id": f"eq.{approval_id}", "status": "eq.pending"}, {"status": "cancelled", "decision_by": self.user.id, "decided_at": datetime.now(timezone.utc).isoformat()}, user_owned=False)
        return rows[0] if rows else None

    async def cancel_pending_approvals(self, execution_id: UUID) -> List[Dict[str, Any]]:
        rows = await self._select("execution_approvals", {"select": "id", "execution_id": f"eq.{execution_id}", "user_id": f"eq.{self.user.id}", "status": "eq.pending"}, 100)
        cancelled = []
        for row in rows:
            item = await self.cancel_approval(UUID(row["id"]))
            if item: cancelled.append(item)
        return cancelled

    async def create_task(self, workspace_id: str, conversation_id: Optional[UUID], objective: str, priority: str) -> Dict[str, Any]:
        row = {"workspace_id": workspace_id, "conversation_id": str(conversation_id) if conversation_id else None, "created_by": self.user.id, "objective": objective, "priority": priority, "status": "queued"}
        return self._one(await self._insert("tasks", row), "Task was not created.")

    async def get_task(self, task_id: UUID) -> Dict[str, Any]:
        return self._one(await self._select("tasks", {"select": "*", "id": f"eq.{task_id}"}, limit=1))

    async def update_task(self, task_id: UUID, values: Dict[str, Any]) -> Dict[str, Any]:
        values = {**values, "updated_at": datetime.now(timezone.utc).isoformat()}
        return self._one(await self._patch("tasks", {"id": f"eq.{task_id}"}, values, user_owned=True), "Task not found.")

    async def create_intelligence_subtasks(self, values: Sequence[Dict[str, Any]]) -> List[Dict[str, Any]]:
        if not values: return []
        return self._rows(self._json(await self._request("POST", "intelligence_subtasks", payload=values, prefer="return=representation")))

    async def list_intelligence_subtasks(self, task_id: UUID) -> List[Dict[str, Any]]:
        return await self._select("intelligence_subtasks", {"select": "*", "task_id": f"eq.{task_id}", "order": "priority.asc,created_at.asc"}, 50)

    async def update_intelligence_subtask(self, subtask_id: UUID, values: Dict[str, Any]) -> Dict[str, Any]:
        values = {**values, "updated_at": datetime.now(timezone.utc).isoformat()}
        return self._one(await self._patch("intelligence_subtasks", {"id": f"eq.{subtask_id}", "user_id": f"eq.{self.user.id}"}, values, user_owned=True), "Subtask not found.")

    async def create_intelligence_message(self, values: Dict[str, Any]) -> Dict[str, Any]:
        return self._one(await self._insert("intelligence_messages", values), "Agent communication could not be persisted.")

    async def list_intelligence_messages(self, task_id: UUID, limit: int = 100) -> List[Dict[str, Any]]:
        return await self._select("intelligence_messages", {"select": "*", "task_id": f"eq.{task_id}", "order": "created_at.asc"}, limit)

    async def create_intelligence_event(self, values: Dict[str, Any]) -> Dict[str, Any]:
        return self._one(await self._insert("intelligence_events", values), "Execution event could not be persisted.")

    async def list_intelligence_events(self, task_id: UUID, limit: int = 500) -> List[Dict[str, Any]]:
        return await self._select("intelligence_events", {"select": "*", "task_id": f"eq.{task_id}", "order": "created_at.asc"}, limit)

    async def count(self, table: str, filters: Dict[str, str]) -> int:
        response = await self._request("GET", table, params={"select": "id", **filters, "limit": "1"}, prefer="count=exact", range_header="0-0")
        content_range = response.headers.get("content-range", "")
        try:
            return int(content_range.rsplit("/", 1)[1])
        except (IndexError, ValueError):
            return 0

    async def list_agents(self, workspace_id: str) -> List[Dict[str, Any]]:
        return await self._select("agents", {"select": "*", "workspace_id": f"eq.{workspace_id}", "order": "is_builtin.desc,name.asc"}, 200)

    async def ensure_builtin_agents(self, workspace_id: str) -> List[Dict[str, Any]]:
        return await self.list_agents(workspace_id)

    async def get_agent(self, agent_id: UUID) -> Dict[str, Any]:
        return self._one(await self._select("agents", {"select": "*", "id": f"eq.{agent_id}"}, 1), "Agent not found.")

    async def create_agent(self, workspace_id: str, values: Dict[str, Any]) -> Dict[str, Any]:
        row = {"workspace_id": workspace_id, "name": values["name"], "description": values.get("description", ""), "role": values["role"], "system_prompt": values["system_prompt"], "model_name": values.get("model", "gemini-3.5-flash-lite"), "temperature": values.get("temperature", 0.2), "max_output_tokens": values.get("max_output_tokens", 1200), "tool_permissions": values.get("allowed_tools", []), "config": {}, "is_active": values.get("is_active", True), "is_builtin": False, "icon": values.get("icon", "Bot")}
        return self._one(await self._insert("agents", row), "Agent was not created.")

    async def update_agent(self, agent_id: UUID, values: Dict[str, Any]) -> Dict[str, Any]:
        mapping = {"model": "model_name", "allowed_tools": "tool_permissions"}
        row = {mapping.get(key, key): value for key, value in values.items()}
        row["updated_at"] = datetime.now(timezone.utc).isoformat()
        return self._one(await self._patch("agents", {"id": f"eq.{agent_id}"}, row), "Agent not found.")

    async def delete_agent(self, agent_id: UUID) -> None:
        response = await self._request("DELETE", "agents", params={"id": f"eq.{agent_id}"}, prefer="return=representation")
        self._one(self._json(response), "Agent not found.")

    async def create_execution(self, values: Dict[str, Any]) -> Dict[str, Any]:
        params = {"actor_user_id": self.user.id, "target_agent": values["agent_id"], "target_workspace": values["workspace_id"], "target_conversation": values.get("conversation_id"), "target_task": values.get("task_id"), "input_text": values["input"], "context_text": values.get("context"), "model_name": values.get("model")}
        response = await self._request("POST", "rpc/start_agent_execution", payload=params, prefer="return=representation", service_role=True)
        return self._one(self._json(response), "Execution was not recorded.")

    async def update_execution(self, execution_id: UUID, values: Dict[str, Any]) -> Dict[str, Any]:
        params = {"actor_user_id": self.user.id, "target_execution": str(execution_id), "next_status": values["status"], "output_text": values.get("output"), "failure_message": values.get("error_message"), "model_name": values.get("model"), "input_token_count": values.get("input_tokens"), "output_token_count": values.get("output_tokens"), "latency_milliseconds": values.get("latency_ms"), "start_time": values.get("started_at"), "finish_time": values.get("completed_at")}
        response = await self._request("POST", "rpc/advance_agent_execution", payload=params, prefer="return=representation", service_role=True)
        return self._one(self._json(response), "Execution not found.")

    async def get_execution(self, execution_id: UUID) -> Dict[str, Any]:
        return self._one(await self._select("agent_executions", {"select": "*", "id": f"eq.{execution_id}"}, 1), "Execution not found.")

    async def list_executions(self, workspace_id: str, agent_id: Optional[UUID] = None, limit: int = 100) -> List[Dict[str, Any]]:
        params = {"select": "*", "workspace_id": f"eq.{workspace_id}", "order": "created_at.desc"}
        if agent_id: params["agent_id"] = f"eq.{agent_id}"
        return await self._select("agent_executions", params, limit)

    async def list_running_executions(self, workspace_id: str, limit: int = 500) -> List[Dict[str, Any]]:
        return await self._select("agent_executions", {"select": "id,agent_id,status", "workspace_id": f"eq.{workspace_id}", "status": "in.(queued,running)"}, limit)

    async def append_agent_exchange(self, conversation_id: UUID, agent_id: UUID, user_content: str, agent_content: str, model: str) -> None:
        await self._request("POST", "rpc/append_agent_exchange", payload={"target_conversation": str(conversation_id), "target_agent": str(agent_id), "actor_user_id": self.user.id, "user_content": user_content, "agent_content": agent_content, "model_name": model}, prefer="return=representation", service_role=True)

    async def list_workflows(self, workspace_id: str, limit: int = 200) -> List[Dict[str, Any]]:
        return await self._select("workflows", {"select": "*", "workspace_id": f"eq.{workspace_id}", "order": "updated_at.desc"}, limit)

    async def get_workflow(self, workflow_id: UUID) -> Dict[str, Any]:
        return self._one(await self._select("workflows", {"select": "*", "id": f"eq.{workflow_id}"}, 1), "Workflow not found.")

    async def create_workflow(self, workspace_id: str, values: Dict[str, Any]) -> Dict[str, Any]:
        return self._one(await self._insert("workflows", {"workspace_id": workspace_id, "user_id": self.user.id, **values}), "Workflow was not created.")

    async def update_workflow(self, workflow_id: UUID, values: Dict[str, Any]) -> Dict[str, Any]:
        values = {**values, "updated_at": datetime.now(timezone.utc).isoformat()}
        return self._one(await self._patch("workflows", {"id": f"eq.{workflow_id}", "user_id": f"eq.{self.user.id}"}, values, user_owned=True), "Workflow not found or not owned by this user.")

    async def delete_workflow(self, workflow_id: UUID) -> None:
        response = await self._request("DELETE", "workflows", params={"id": f"eq.{workflow_id}", "user_id": f"eq.{self.user.id}"}, prefer="return=representation")
        self._one(self._json(response), "Workflow not found or not owned by this user.")

    async def create_workflow_run(self, values: Dict[str, Any]) -> Dict[str, Any]:
        return self._one(await self._insert("workflow_runs", values), "Workflow run was not created.")

    async def update_workflow_run(self, run_id: UUID, values: Dict[str, Any]) -> Dict[str, Any]:
        return self._one(await self._patch("workflow_runs", {"id": f"eq.{run_id}", "user_id": f"eq.{self.user.id}"}, values, user_owned=True), "Workflow run not found.")

    async def get_workflow_run(self, run_id: UUID) -> Dict[str, Any]:
        return self._one(await self._select("workflow_runs", {"select": "*", "id": f"eq.{run_id}"}, 1), "Workflow run not found.")

    async def list_workflow_runs(self, workflow_id: UUID, limit: int = 100) -> List[Dict[str, Any]]:
        return await self._select("workflow_runs", {"select": "*", "workflow_id": f"eq.{workflow_id}", "order": "created_at.desc"}, limit)

    async def list_workspace_workflow_runs(self, workspace_id: str, limit: int = 20) -> List[Dict[str, Any]]:
        return await self._select("workflow_runs", {"select": "*", "workspace_id": f"eq.{workspace_id}", "order": "created_at.desc"}, limit)

    async def create_workflow_step(self, values: Dict[str, Any]) -> Dict[str, Any]:
        return self._one(await self._insert("workflow_run_steps", values), "Workflow step was not recorded.")

    async def update_workflow_step(self, step_id: UUID, values: Dict[str, Any]) -> Dict[str, Any]:
        return self._one(await self._patch("workflow_run_steps", {"id": f"eq.{step_id}"}, values), "Workflow step not found.")

    async def list_workflow_steps(self, run_id: UUID) -> List[Dict[str, Any]]:
        return await self._select("workflow_run_steps", {"select": "*", "workflow_run_id": f"eq.{run_id}", "order": "created_at.asc"}, 500)

    @staticmethod
    def _without_embedding(row: Dict[str, Any]) -> Dict[str, Any]:
        return {key: value for key, value in row.items() if key != "embedding"}

    async def list_memory_items(self, workspace_id: str, memory_type: Optional[str] = None, project_id: Optional[UUID] = None, limit: int = 200) -> List[Dict[str, Any]]:
        params = {"select": "id,workspace_id,user_id,project_id,memory_type,title,content,source_type,source_id,source_label,importance,confidence,is_approved,metadata,last_accessed_at,created_at,updated_at", "workspace_id": f"eq.{workspace_id}", "user_id": f"eq.{self.user.id}", "order": "updated_at.desc"}
        if memory_type: params["memory_type"] = f"eq.{memory_type}"
        if project_id: params["project_id"] = f"eq.{project_id}"
        return await self._select("memory_items", params, limit)

    async def get_memory_item(self, memory_id: UUID) -> Dict[str, Any]:
        row = self._one(await self._select("memory_items", {"select": "id,workspace_id,user_id,project_id,memory_type,title,content,source_type,source_id,source_label,importance,confidence,is_approved,metadata,last_accessed_at,created_at,updated_at", "id": f"eq.{memory_id}", "user_id": f"eq.{self.user.id}"}, 1), "Memory not found.")
        await self._patch("memory_items", {"id": f"eq.{memory_id}"}, {"last_accessed_at": datetime.now(timezone.utc).isoformat()}, user_owned=True)
        return row

    async def create_memory_item(self, values: Dict[str, Any]) -> Dict[str, Any]:
        values = dict(values)
        embedding = values.get("embedding")
        if isinstance(embedding, list): values["embedding"] = "[" + ",".join(str(float(item)) for item in embedding) + "]"
        return self._without_embedding(self._one(await self._insert("memory_items", values), "Memory was not created."))

    async def update_memory_item(self, memory_id: UUID, values: Dict[str, Any]) -> Dict[str, Any]:
        values = {**values, "updated_at": datetime.now(timezone.utc).isoformat()}
        embedding = values.get("embedding")
        if isinstance(embedding, list): values["embedding"] = "[" + ",".join(str(float(item)) for item in embedding) + "]"
        return self._without_embedding(self._one(await self._patch("memory_items", {"id": f"eq.{memory_id}"}, values, user_owned=True), "Memory not found."))

    async def delete_memory_item(self, memory_id: UUID) -> None:
        response = await self._request("DELETE", "memory_items", params={"id": f"eq.{memory_id}", "user_id": f"eq.{self.user.id}"}, prefer="return=representation")
        self._one(self._json(response), "Memory not found.")

    async def search_memory_items(self, workspace_id: str, embedding: List[float], limit: int = 8, memory_type: Optional[str] = None, project_id: Optional[UUID] = None, include_unapproved: bool = False) -> List[Dict[str, Any]]:
        vector = "[" + ",".join(str(float(item)) for item in embedding) + "]"
        params: Dict[str, Any] = {"p_workspace_id": workspace_id, "p_query": vector, "p_match_count": min(max(limit, 1), 30), "p_memory_type": memory_type, "p_project_id": str(project_id) if project_id else None, "p_include_unapproved": include_unapproved}
        response = await self._request("POST", "rpc/search_memory_items", payload=params)
        return self._rows(self._json(response))

    async def analytics_snapshot(self, workspace_id: str, start: datetime, end: datetime,
                                 execution_type: Optional[str] = None, agent_id: Optional[UUID] = None,
                                 model: Optional[str] = None, include_history: bool = False) -> Dict[str, Any]:
        """Aggregate authorized workspace metrics in PostgreSQL under the user JWT."""
        response = await self._request("POST", "rpc/analytics_snapshot", payload={
            "p_workspace_id": workspace_id,
            "p_start": start.isoformat(),
            "p_end": end.isoformat(),
            "p_execution_type": execution_type,
            "p_agent_id": str(agent_id) if agent_id else None,
            "p_model": model,
            "p_include_history": include_history,
        })
        payload = self._json(response)
        return payload if isinstance(payload, dict) else {}

    async def create_document(self, values: Dict[str, Any]) -> Dict[str, Any]:
        return self._one(await self._insert("documents", values), "Document metadata could not be saved.")

    async def list_documents(self, workspace_id: str, limit: int = 200) -> List[Dict[str, Any]]:
        return await self._select("documents", {"select": "id,workspace_id,uploaded_by,filename,mime_type,file_size,processing_status,error_message,metadata,created_at,updated_at", "workspace_id": f"eq.{workspace_id}", "order": "created_at.desc"}, limit)

    async def get_document(self, document_id: UUID) -> Dict[str, Any]:
        return self._one(await self._select("documents", {"select": "*", "id": f"eq.{document_id}"}, 1), "Document not found.")

    async def update_document(self, document_id: UUID, values: Dict[str, Any]) -> Dict[str, Any]:
        values = {**values, "updated_at": datetime.now(timezone.utc).isoformat()}
        return self._one(await self._patch("documents", {"id": f"eq.{document_id}", "uploaded_by": f"eq.{self.user.id}"}, values), "Document not found or not owned by this user.")

    async def delete_document_row(self, document_id: UUID) -> None:
        response = await self._request("DELETE", "documents", params={"id": f"eq.{document_id}", "uploaded_by": f"eq.{self.user.id}"}, prefer="return=representation")
        self._one(self._json(response), "Document not found or not owned by this user.")

    async def create_document_chunks(self, rows: Sequence[Dict[str, Any]]) -> List[Dict[str, Any]]:
        payload = []
        for row in rows:
            item = dict(row)
            if isinstance(item.get("embedding"), list): item["embedding"] = "[" + ",".join(str(float(value)) for value in item["embedding"]) + "]"
            payload.append(item)
        return self._rows(self._json(await self._request("POST", "document_chunks", payload=payload, prefer="return=representation"))) if payload else []

    async def delete_document_chunks(self, document_id: UUID) -> None:
        await self._request("DELETE", "document_chunks", params={"document_id": f"eq.{document_id}"}, prefer="return=representation")

    async def list_document_chunks(self, document_id: UUID, limit: int = 500) -> List[Dict[str, Any]]:
        return await self._select("document_chunks", {"select": "id,document_id,chunk_index,content,token_count,page_number,section_title,metadata", "document_id": f"eq.{document_id}", "order": "chunk_index.asc"}, limit)

    async def search_document_chunks(self, workspace_id: str, embedding: List[float], limit: int = 8, threshold: float = 0.35, document_id: Optional[UUID] = None) -> List[Dict[str, Any]]:
        vector = "[" + ",".join(str(float(item)) for item in embedding) + "]"
        response = await self._request("POST", "rpc/search_document_chunks", payload={"p_workspace_id": workspace_id, "p_query": vector, "p_match_count": min(max(limit, 1), 30), "p_threshold": threshold, "p_document_id": str(document_id) if document_id else None})
        return self._rows(self._json(response))

    def _storage_object_url(self, storage_path: str) -> str:
        path = "/".join(quote(part, safe="") for part in storage_path.split("/"))
        return f"{self.settings.supabase_url.rstrip('/')}/storage/v1/object/workspace-documents/{path}"

    def _storage_headers(self) -> Dict[str, str]:
        return {key: value for key, value in self.headers.items() if key.lower() != "content-type"}

    @staticmethod
    def _is_storage_not_found(response: httpx.Response) -> bool:
        if response.status_code == 404:
            return True
        if response.status_code == 400:
            try:
                body = response.json()
                return str(body.get("statusCode")) == "404" or body.get("code") == "NoSuchKey"
            except ValueError:
                return False
        return False

    async def upload_document_object(self, storage_path: str, content: bytes, mime_type: str) -> None:
        try:
            async with httpx.AsyncClient(timeout=60.0) as client:
                response = await client.post(self._storage_object_url(storage_path), content=content, headers={**self._storage_headers(), "Content-Type": mime_type, "x-upsert": "false"})
        except httpx.HTTPError as exc:
            raise HTTPException(status_code=503, detail={"code": "storage_unavailable", "message": "Private document storage could not be reached."}) from exc
        if response.status_code in (401, 403): raise HTTPException(status_code=403, detail={"code": "storage_access_denied", "message": "Workspace storage rejected this upload."})
        if response.is_error: raise HTTPException(status_code=502, detail={"code": "storage_upload_failed", "message": "The document could not be stored."})

    async def download_document_object(self, storage_path: str) -> bytes:
        try:
            async with httpx.AsyncClient(timeout=60.0) as client:
                response = await client.get(self._storage_object_url(storage_path), headers=self._storage_headers())
        except httpx.HTTPError as exc:
            raise HTTPException(status_code=503, detail={"code": "storage_unavailable", "message": "Private document storage could not be reached."}) from exc
        if response.status_code in (401, 403): raise HTTPException(status_code=403, detail={"code": "storage_access_denied", "message": "Workspace storage denied this document."})
        if self._is_storage_not_found(response): raise HTTPException(status_code=404, detail={"code": "document_object_missing", "message": "The stored document file is missing."})
        if response.is_error: raise HTTPException(status_code=502, detail={"code": "storage_download_failed", "message": "The document could not be read from storage."})
        return response.content

    async def delete_document_object(self, storage_path: str) -> None:
        try:
            async with httpx.AsyncClient(timeout=30.0) as client:
                response = await client.delete(self._storage_object_url(storage_path), headers=self._storage_headers())
        except httpx.HTTPError as exc:
            raise HTTPException(status_code=503, detail={"code": "storage_unavailable", "message": "Private document storage could not be reached."}) from exc
        if response.status_code in (401, 403): raise HTTPException(status_code=403, detail={"code": "storage_access_denied", "message": "You cannot delete this stored document."})
        if response.is_error and not self._is_storage_not_found(response): raise HTTPException(status_code=502, detail={"code": "storage_delete_failed", "message": "The file could not be removed; the document record was retained so cleanup can be retried."})
