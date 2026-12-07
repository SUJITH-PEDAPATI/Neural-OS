from datetime import datetime, timezone
from uuid import UUID, uuid4

from fastapi import HTTPException

from app.api.v1.dependencies import get_ai_provider, get_repository
from app.core.auth import AuthenticatedUser, get_current_user
from app.core.config import Settings, get_settings
from app.main import app
from app.services.ai import AIServiceError
from app.services.agents import BUILTIN_AGENTS, TOOL_REGISTRY, execute_tool
from app.api.v1.schemas import AgentCreate, AgentUpdate
from fastapi.testclient import TestClient

USER = "b4f91cda-cfca-4c90-9d45-e8dbca112011"
WORKSPACE = str(UUID("90ef9c8c-8322-4c84-8b86-d5325c54f123"))
NOW = datetime.now(timezone.utc).isoformat()


class Repo:
    def __init__(self):
        self.user = AuthenticatedUser(USER, "user@example.test", "test")
        self.agents = {}
        self.runs = {}
        self.workspace = {"id": WORKSPACE, "name": "Test Space", "role": "owner"}
        for definition in BUILTIN_AGENTS:
            self._add({"workspace_id": WORKSPACE, "name": definition["name"], "description": definition["description"], "role": definition["role"], "system_prompt": definition["system_prompt"], "model_name": "gemini-3.5-flash-lite", "temperature": .2, "max_output_tokens": 1200, "tool_permissions": definition["tools"], "is_active": True, "is_builtin": True, "icon": definition["icon"]})

    def _add(self, values):
        row = {"id": str(uuid4()), "created_at": NOW, "updated_at": NOW, **values}
        self.agents[row["id"]] = row
        return row

    async def resolve_workspace(self, workspace_id=None):
        if workspace_id and str(workspace_id) != WORKSPACE: raise HTTPException(404, "workspace unavailable")
        return self.workspace

    async def ensure_builtin_agents(self, workspace_id): return await self.list_agents(workspace_id)
    async def list_agents(self, workspace_id): return list(self.agents.values())
    async def list_executions(self, workspace_id, agent_id=None, limit=100): return [r for r in self.runs.values() if r["workspace_id"] == workspace_id and (not agent_id or r["agent_id"] == str(agent_id))][:limit]
    async def list_running_executions(self, workspace_id, limit=500): return [r for r in self.runs.values() if r["workspace_id"] == workspace_id and r["status"] in ("queued", "running")][:limit]
    async def count(self, table, filters):
        if table == "agent_executions":
            values = [r for r in self.runs.values() if r["workspace_id"] == filters["workspace_id"].removeprefix("eq.") and r["status"] == filters["status"].removeprefix("eq.")]
            return len(values)
        return 0
    async def create_agent(self, workspace_id, values):
        mapped = {"model": "model_name", "allowed_tools": "tool_permissions"}
        values = {mapped.get(k, k): v for k, v in values.items()}
        return self._add({"workspace_id": workspace_id, "description": "", "model_name": "gemini-3.5-flash-lite", "temperature": .2, "max_output_tokens": 1200, "tool_permissions": [], "is_active": True, "is_builtin": False, "icon": "Bot", **values})
    async def get_agent(self, agent_id):
        if str(agent_id) not in self.agents or self.agents[str(agent_id)]["workspace_id"] != WORKSPACE: raise HTTPException(404, "Agent not found")
        return self.agents[str(agent_id)]
    async def update_agent(self, agent_id, values):
        row = self.agents[str(agent_id)]
        mapping = {"model": "model_name", "allowed_tools": "tool_permissions"}
        row.update({mapping.get(k, k): v for k, v in values.items()})
        return row
    async def delete_agent(self, agent_id): self.agents.pop(str(agent_id))
    async def create_execution(self, values):
        row = {"id": str(uuid4()), "created_at": NOW, **values}
        self.runs[row["id"]] = row
        return row
    async def update_execution(self, execution_id, values):
        self.runs[str(execution_id)].update(values)
        return self.runs[str(execution_id)]
    async def get_execution(self, execution_id):
        if str(execution_id) not in self.runs: raise HTTPException(404, "Execution not found")
        return self.runs[str(execution_id)]
    async def get_conversation(self, conversation_id): return {"workspace_id": WORKSPACE}
    async def get_task(self, task_id): return {"workspace_id": WORKSPACE}
    async def append_agent_exchange(self, *args): pass


class Provider:
    async def generate_agent(self, system_prompt, model, temperature, max_output_tokens, history, current_message):
        return {"content": "Agent result", "input_tokens": 9, "output_tokens": 4, "model": model}


class FailureProvider:
    async def generate_agent(self, *args): raise AIServiceError("Provider unavailable", 502, "ai_unavailable")


def services():
    repo = Repo()
    app.dependency_overrides[get_current_user] = lambda: repo.user
    app.dependency_overrides[get_repository] = lambda: repo
    app.dependency_overrides[get_ai_provider] = lambda: Provider()
    app.dependency_overrides[get_settings] = lambda: Settings(gemini_model="gemini-3.5-flash-lite", supabase_service_role_key="test-service-key")
    return TestClient(app), repo


def test_builtin_catalog_and_custom_agent_crud():
    client, repo = services()
    try:
        rows = client.get("/api/v1/agents", params={"workspace_id": WORKSPACE}).json()
        assert len(rows) == 5 and len({r["system_prompt"] for r in rows}) == 5
        legacy = next(iter(repo.agents.values()))
        legacy["model_name"] = "gpt-4o-mini"
        normalized = client.get(f"/api/v1/agents/{legacy['id']}")
        assert normalized.status_code == 200 and normalized.json()["model"] == "gemini-3.5-flash-lite"
        created = client.post("/api/v1/agents", json={"workspace_id": WORKSPACE, "name": "Test specialist", "role": "Tester", "system_prompt": "Do careful testing", "allowed_tools": ["calculator"]})
        assert created.status_code == 201
        agent = created.json()
        assert agent["is_builtin"] is False
        updated = client.patch(f"/api/v1/agents/{agent['id']}", json={"is_active": False})
        assert updated.status_code == 200 and not updated.json()["is_active"]
        assert client.delete(f"/api/v1/agents/{agent['id']}").status_code == 204
        assert agent["id"] not in repo.agents
    finally: app.dependency_overrides.clear()


def test_builtin_protection_and_permission_validation():
    client, repo = services()
    try:
        builtin = next(row for row in repo.agents.values() if row["is_builtin"])
        assert client.patch(f"/api/v1/agents/{builtin['id']}", json={"system_prompt": "Changed"}).status_code == 403
        assert client.delete(f"/api/v1/agents/{builtin['id']}").status_code == 403
        assert client.patch(f"/api/v1/agents/{builtin['id']}", json={"is_active": False}).status_code == 200
        bad = client.post("/api/v1/agents", json={"workspace_id": WORKSPACE, "name": "Bad", "role": "Role", "system_prompt": "Instructions", "allowed_tools": ["shell"]})
        assert bad.status_code == 422
        incompatible_model = client.post("/api/v1/agents", json={"workspace_id": WORKSPACE, "name": "Wrong model", "role": "Role", "system_prompt": "Instructions", "model": "gpt-4o"})
        assert incompatible_model.status_code == 422
        gemini_model = client.post("/api/v1/agents", json={"workspace_id": WORKSPACE, "name": "Gemini model", "role": "Role", "system_prompt": "Instructions", "model": "gemini-3.8-flash"})
        assert gemini_model.status_code == 201 and gemini_model.json()["model"] == "gemini-3.8-flash"
        assert client.patch(f"/api/v1/agents/{gemini_model.json()['id']}", json={"model": "gpt-4o"}).status_code == 422
    finally: app.dependency_overrides.clear()


def test_agent_execution_history_inactive_rejection_and_tool_permissions():
    client, repo = services()
    try:
        created = client.post("/api/v1/agents", json={"workspace_id": WORKSPACE, "name": "Runner", "role": "Runner", "system_prompt": "Be accurate", "allowed_tools": ["calculator"]}).json()
        run = client.post(f"/api/v1/agents/{created['id']}/execute", json={"input": "Calculate", "configuration": {"tool_calls": [{"name": "calculator", "arguments": {"expression": "8*7"}}]}})
        assert run.status_code == 201 and run.json()["output"] == "Agent result"
        assert run.json()["input_tokens"] == 9 and run.json()["latency_ms"] >= 0
        assert client.get(f"/api/v1/agents/{created['id']}/executions").json()[0]["id"] == run.json()["id"]
        denied = client.post(f"/api/v1/agents/{created['id']}/execute", json={"input": "Try", "configuration": {"tool_calls": [{"name": "current_datetime", "arguments": {}}]}})
        assert denied.status_code == 403
        client.patch(f"/api/v1/agents/{created['id']}", json={"is_active": False})
        assert client.post(f"/api/v1/agents/{created['id']}/execute", json={"input": "No"}).status_code == 409
        assert client.get("/api/v1/executions", params={"workspace_id": WORKSPACE}).json()[0]["id"] == run.json()["id"]
        overview = client.get("/api/v1/agents/overview", params={"workspace_id": WORKSPACE}).json()
        assert overview["successful_executions"] == 1 and overview["total_agents"] == 6
    finally: app.dependency_overrides.clear()


def test_provider_failure_is_saved_as_failed_and_safe_tools_are_bounded():
    client, repo = services()
    try:
        created = client.post("/api/v1/agents", json={"workspace_id": WORKSPACE, "name": "Runner", "role": "Runner", "system_prompt": "Be accurate"}).json()
        app.dependency_overrides[get_ai_provider] = lambda: FailureProvider()
        failed = client.post(f"/api/v1/agents/{created['id']}/execute", json={"input": "Run"})
        assert failed.status_code == 502
        assert next(iter(repo.runs.values()))["status"] == "failed"
        assert execute_tool("calculator", {"expression": "3*(4+2)"}) == 18
        try: execute_tool("calculator", {"expression": "__import__('os').system('whoami')"})
        except ValueError: pass
        else: raise AssertionError("unsafe expression was accepted")
    finally: app.dependency_overrides.clear()


def test_agent_workspace_isolation_and_unauthorized_access():
    client, repo = services()
    try:
        other_workspace = str(uuid4())
        assert client.get("/api/v1/agents", params={"workspace_id": other_workspace}).status_code == 404
        agent_id = next(iter(repo.agents))
        repo.agents[agent_id]["workspace_id"] = other_workspace
        assert client.get(f"/api/v1/agents/{agent_id}").status_code == 404
        app.dependency_overrides.pop(get_current_user, None)
        app.dependency_overrides.pop(get_repository, None)
        assert client.get("/api/v1/agents").status_code == 401
    finally: app.dependency_overrides.clear()
