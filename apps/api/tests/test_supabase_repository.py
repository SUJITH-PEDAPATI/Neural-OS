import asyncio
from uuid import UUID

import httpx

from app.core.auth import AuthenticatedUser
from app.core.config import Settings
from app.services import supabase as supabase_module
from app.services.supabase import SupabaseRepository

USER_ID = "b4f91cda-cfca-4c90-9d45-e8dbca112011"
CONVERSATION_ID = UUID("5a4d1982-98f1-4dbe-9fd7-2c4d0866f1ee")


class AsyncClientStub:
    calls = []
    response_body = []

    def __init__(self, *args, **kwargs):
        pass

    async def __aenter__(self):
        return self

    async def __aexit__(self, *args):
        return None

    async def request(self, method, url, params=None, json=None, headers=None):
        self.calls.append({"method": method, "url": url, "params": params, "json": json, "headers": headers})
        request = httpx.Request(method, url)
        return httpx.Response(200, json=self.response_body, request=request)


def create_repository():
    settings = Settings(_env_file=None, supabase_url="https://neuralos.example", supabase_anon_key="anon-key", supabase_service_role_key="service-key")
    user = AuthenticatedUser(id=USER_ID, email="user@example.test", access_token="user-jwt")
    return SupabaseRepository(settings, user)


def test_workspace_reads_forward_user_jwt_and_filter_to_workspace(monkeypatch):
    AsyncClientStub.calls = []
    AsyncClientStub.response_body = []
    monkeypatch.setattr(supabase_module.httpx, "AsyncClient", AsyncClientStub)
    repository = create_repository()

    asyncio.run(repository.list_conversations("workspace-1"))

    call = AsyncClientStub.calls[-1]
    assert call["headers"]["Authorization"] == "Bearer user-jwt"
    assert call["headers"]["apikey"] == "anon-key"
    assert call["params"]["workspace_id"] == "eq.workspace-1"
    assert "user_id" not in call["params"]


def test_atomic_message_rpc_uses_server_key_and_verified_actor(monkeypatch):
    AsyncClientStub.calls = []
    AsyncClientStub.response_body = [
        {"id": str(CONVERSATION_ID), "conversation_id": str(CONVERSATION_ID), "role": "user", "content": "Question", "metadata": {}, "created_at": "2026-11-30T08:00:00Z"},
        {"id": str(CONVERSATION_ID), "conversation_id": str(CONVERSATION_ID), "role": "assistant", "content": "Answer", "metadata": {}, "created_at": "2026-11-30T08:00:01Z"},
    ]
    monkeypatch.setattr(supabase_module.httpx, "AsyncClient", AsyncClientStub)
    repository = create_repository()

    rows = asyncio.run(repository.create_messages(CONVERSATION_ID, "Question", "Answer", "gemini-3.5-flash-lite"))

    call = AsyncClientStub.calls[-1]
    assert call["url"].endswith("/rpc/append_conversation_exchange")
    assert call["headers"]["Authorization"] == "Bearer service-key"
    assert call["headers"]["apikey"] == "service-key"
    assert call["json"]["actor_user_id"] == USER_ID
    assert call["json"]["actor_email"] == "user@example.test"
    assert [row["role"] for row in rows] == ["user", "assistant"]


def test_modern_secret_key_is_sent_only_as_apikey(monkeypatch):
    AsyncClientStub.calls = []
    AsyncClientStub.response_body = [{"id": "execution-1"}]
    monkeypatch.setattr(supabase_module.httpx, "AsyncClient", AsyncClientStub)
    settings = Settings(_env_file=None, supabase_url="https://neuralos.example", supabase_anon_key="sb_publishable_test", supabase_service_role_key="sb_secret_test")
    user = AuthenticatedUser(id=USER_ID, email="user@example.test", access_token="user-jwt")
    repository = SupabaseRepository(settings, user)

    asyncio.run(repository.create_execution({"agent_id": "agent-1", "workspace_id": "workspace-1", "input": "Run task", "user_id": USER_ID}))

    call = AsyncClientStub.calls[-1]
    assert call["url"].endswith("/rpc/start_agent_execution")
    assert call["headers"]["apikey"] == "sb_secret_test"
    assert "Authorization" not in call["headers"]


def test_memory_and_document_queries_keep_user_jwt_and_scope_filters(monkeypatch):
    AsyncClientStub.calls = []
    AsyncClientStub.response_body = []
    monkeypatch.setattr(supabase_module.httpx, "AsyncClient", AsyncClientStub)
    repository = create_repository()

    asyncio.run(repository.list_memory_items("workspace-1", memory_type="project"))
    memory_call = AsyncClientStub.calls[-1]
    assert memory_call["params"]["workspace_id"] == "eq.workspace-1"
    assert memory_call["params"]["user_id"] == f"eq.{USER_ID}"
    assert memory_call["params"]["memory_type"] == "eq.project"
    assert memory_call["headers"]["Authorization"] == "Bearer user-jwt"

    asyncio.run(repository.search_document_chunks("workspace-1", [0.1, 0.2], 5, 0.4))
    vector_call = AsyncClientStub.calls[-1]
    assert vector_call["url"].endswith("/rpc/search_document_chunks")
    assert vector_call["headers"]["Authorization"] == "Bearer user-jwt"
    assert vector_call["json"]["p_workspace_id"] == "workspace-1"
    assert vector_call["json"]["p_threshold"] == 0.4


def test_storage_delete_omits_json_content_type_header(monkeypatch):
    calls = []

    class StorageClientStub:
        def __init__(self, *args, **kwargs):
            pass

        async def __aenter__(self):
            return self

        async def __aexit__(self, *args):
            return None

        async def delete(self, url, headers=None):
            calls.append({"url": url, "headers": headers or {}})
            return httpx.Response(200, json={"message": "Successfully deleted"}, request=httpx.Request("DELETE", url))

    monkeypatch.setattr(supabase_module.httpx, "AsyncClient", StorageClientStub)
    repository = create_repository()

    asyncio.run(repository.delete_document_object("workspace-1/doc-1/file.txt"))

    assert calls and "Content-Type" not in calls[-1]["headers"]
    assert calls[-1]["headers"]["Authorization"] == "Bearer user-jwt"
