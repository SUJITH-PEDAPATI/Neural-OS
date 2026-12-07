from datetime import datetime, timezone
from uuid import UUID, uuid4

import pytest
from fastapi.testclient import TestClient

from app.api.v1.dependencies import get_ai_provider, get_repository
from app.core.auth import AuthenticatedUser, get_current_user
from app.core.config import Settings, get_settings
from app.main import app
from app.services.ai import AIServiceError, GeminiChatProvider

USER_ID = UUID("b4f91cda-cfca-4c90-9d45-e8dbca112011")
WORKSPACE_ID = UUID("90ef9c8c-8322-4c84-8b86-d5325c54f123")
NOW = datetime.now(timezone.utc)


class FakeRepository:
    def __init__(self):
        self.user = AuthenticatedUser(id=str(USER_ID), email="user@example.test", access_token="test-token")
        self.conversations = {}
        self.messages = {}
        self.tasks = {}
        self.workspace = {"id": str(WORKSPACE_ID), "name": "Test Space", "role": "owner"}
        self.other_user_conversation = UUID("d3c1e409-c815-4ccd-b489-469e49d2c70a")

    async def list_workspaces(self):
        return [self.workspace]

    async def resolve_workspace(self, workspace_id=None):
        if workspace_id and str(workspace_id) != self.workspace["id"]:
            from fastapi import HTTPException
            raise HTTPException(status_code=404, detail={"code": "workspace_not_found", "message": "Unavailable"})
        return self.workspace

    def _conversation(self, conversation_id, owner_only=False):
        row = self.conversations.get(str(conversation_id))
        if not row or (owner_only and row["user_id"] != str(USER_ID)):
            from fastapi import HTTPException
            raise HTTPException(status_code=404, detail={"code": "not_found", "message": "Not found"})
        return row

    async def create_conversation(self, workspace_id, title):
        row = {"id": str(uuid4()), "workspace_id": workspace_id, "user_id": str(USER_ID), "title": title, "status": "active", "metadata": {}, "created_at": NOW, "updated_at": NOW}
        self.conversations[row["id"]] = row
        self.messages[row["id"]] = []
        return row

    async def list_conversations(self, workspace_id, limit=100):
        return [row for row in self.conversations.values() if row["workspace_id"] == workspace_id][:limit]

    async def get_conversation(self, conversation_id, owner_only=False):
        return self._conversation(conversation_id, owner_only)

    async def update_conversation(self, conversation_id, title):
        row = self._conversation(conversation_id, owner_only=True)
        row["title"] = title
        return row

    async def delete_conversation(self, conversation_id):
        row = self._conversation(conversation_id, owner_only=True)
        self.conversations.pop(row["id"])
        self.messages.pop(row["id"], None)

    async def recent_messages(self, conversation_id, limit=20):
        return [{"role": row["role"], "content": row["content"]} for row in self.messages.get(str(conversation_id), [])[-limit:]]

    async def list_messages(self, conversation_id, limit=100, offset=0):
        return self.messages.get(str(conversation_id), [])[offset:offset + limit]

    async def create_messages(self, conversation_id, user_content, assistant_content, model):
        rows = []
        for role, content, metadata in (("user", user_content, {}), ("assistant", assistant_content, {"model": model})):
            rows.append({"id": str(uuid4()), "conversation_id": str(conversation_id), "role": role, "content": content, "metadata": metadata, "created_at": NOW})
        self.messages[str(conversation_id)].extend(rows)
        return rows

    async def touch_conversation(self, conversation_id, first_message=None):
        row = self._conversation(conversation_id, owner_only=True)
        row["updated_at"] = NOW
        if first_message and row["title"] == "New conversation":
            row["title"] = first_message.splitlines()[0][:80]

    async def create_task(self, workspace_id, conversation_id, objective, priority):
        row = {"id": str(uuid4()), "workspace_id": workspace_id, "conversation_id": str(conversation_id) if conversation_id else None, "created_by": str(USER_ID), "objective": objective, "plan": {}, "status": "queued", "priority": priority, "result": None, "error_message": None, "started_at": None, "completed_at": None, "created_at": NOW, "updated_at": NOW}
        self.tasks[row["id"]] = row
        return row

    async def list_tasks(self, workspace_id, limit=100):
        return [task for task in self.tasks.values() if task["workspace_id"] == workspace_id][:limit]

    async def get_task(self, task_id):
        from fastapi import HTTPException
        if str(task_id) not in self.tasks:
            raise HTTPException(status_code=404, detail={"code": "not_found", "message": "Not found"})
        return self.tasks[str(task_id)]

    async def count(self, table, filters):
        if table == "conversations":
            return len(self.conversations)
        if table == "agents":
            return 0
        if "status" in filters and filters["status"] == "eq.completed":
            return sum(row["status"] == "completed" for row in self.tasks.values())
        return sum(row["status"] in ("queued", "planning", "running", "waiting_approval") for row in self.tasks.values())


class FakeProvider:
    async def generate(self, history, current_message):
        return "A real provider adapter would supply this response."

    async def generate_agent(self, *args):
        return {"content": "A real provider adapter would supply this response.", "model": "gemini-3.5-flash-lite", "input_tokens": 9, "output_tokens": 8}


class BrokenProvider:
    async def generate(self, history, current_message):
        raise AIServiceError("The provider is unavailable.", code="ai_unavailable")

    async def generate_agent(self, *args):
        raise AIServiceError("The provider is unavailable.", code="ai_unavailable")


@pytest.fixture
def services():
    repository = FakeRepository()
    app.dependency_overrides[get_current_user] = lambda: AuthenticatedUser(id=str(USER_ID), email="user@example.test", access_token="test-token")
    app.dependency_overrides[get_repository] = lambda: repository
    app.dependency_overrides[get_ai_provider] = lambda: FakeProvider()
    app.dependency_overrides[get_settings] = lambda: Settings(gemini_model="gemini-3.5-flash-lite", supabase_service_role_key="test-service-key")
    with TestClient(app) as client:
        yield client, repository
    app.dependency_overrides.clear()


def test_conversation_message_round_trip_and_rename_delete(services):
    client, repository = services
    created = client.post("/api/v1/conversations", json={"workspace_id": str(WORKSPACE_ID)}).json()
    conversation_id = created["id"]
    assert client.get("/api/v1/conversations", params={"workspace_id": str(WORKSPACE_ID)}).json()[0]["id"] == conversation_id

    response = client.post(f"/api/v1/conversations/{conversation_id}/messages", json={"content": "Hello NEURALOS"})
    assert response.status_code == 201
    pair = response.json()
    assert pair["user_message"]["content"] == "Hello NEURALOS"
    assert pair["assistant_message"]["role"] == "assistant"
    assert len(client.get(f"/api/v1/conversations/{conversation_id}/messages").json()) == 2

    renamed = client.patch(f"/api/v1/conversations/{conversation_id}", json={"title": "Planning"})
    assert renamed.status_code == 200 and renamed.json()["title"] == "Planning"
    assert client.delete(f"/api/v1/conversations/{conversation_id}").status_code == 204
    assert repository.conversations == {}
    assert repository.messages == {}


def test_task_creation_and_detail_are_workspace_scoped(services):
    client, _ = services
    conversation = client.post("/api/v1/conversations", json={}).json()
    created = client.post("/api/v1/tasks", json={"objective": "Review the project plan", "conversation_id": conversation["id"]})
    assert created.status_code == 201
    task = created.json()
    assert task["status"] == "queued"
    assert task["conversation_id"] == conversation["id"]
    assert client.get(f"/api/v1/tasks/{task['id']}").json()["objective"] == "Review the project plan"
    assert client.get("/api/v1/dashboard", params={"workspace_id": str(WORKSPACE_ID)}).json()["active_task_count"] == 1


def test_unauthorized_and_foreign_conversation_are_rejected(services):
    client, _ = services
    app.dependency_overrides.pop(get_current_user, None)
    app.dependency_overrides.pop(get_repository, None)
    unauthorized = client.get("/api/v1/conversations")
    assert unauthorized.status_code == 401

    app.dependency_overrides[get_current_user] = lambda: AuthenticatedUser(id=str(USER_ID), email=None, access_token="test-token")
    app.dependency_overrides[get_repository] = lambda: services[1]
    foreign = client.get("/api/v1/conversations/d3c1e409-c815-4ccd-b489-469e49d2c70a")
    assert foreign.status_code == 404


def test_provider_failure_does_not_save_a_partial_exchange(services):
    client, repository = services
    conversation = client.post("/api/v1/conversations", json={}).json()
    app.dependency_overrides[get_ai_provider] = lambda: BrokenProvider()
    response = client.post(f"/api/v1/conversations/{conversation['id']}/messages", json={"content": "Hello"})
    assert response.status_code == 502
    assert repository.messages[conversation["id"]] == []


def test_missing_gemini_key_is_reported_without_saving_the_message(services):
    client, repository = services
    conversation = client.post("/api/v1/conversations", json={}).json()
    app.dependency_overrides[get_ai_provider] = lambda: GeminiChatProvider(Settings(gemini_api_key=""))
    response = client.post(f"/api/v1/conversations/{conversation['id']}/messages", json={"content": "Hello"})
    assert response.status_code == 503
    assert response.json()["detail"]["code"] == "gemini_not_configured"
    assert repository.messages[conversation["id"]] == []
