import asyncio
from datetime import datetime, timezone
from uuid import uuid4

import pytest
from fastapi import HTTPException
from fastapi.testclient import TestClient
from pydantic import ValidationError

from app.api.v1.dependencies import get_repository
from app.api.v1.schemas import EngineExecutionCreate
from app.core.auth import AuthenticatedUser, get_current_user
from app.main import app
from app.execution.approvals import ApprovalManager
from app.execution.dispatcher import run_execution
from app.execution.engine import ExecutionEngine, validate_transition


def test_execution_transition_matrix_blocks_terminal_restarts():
    validate_transition("queued", "validating")
    validate_transition("running", "timed_out")
    with pytest.raises(HTTPException) as error:
        validate_transition("completed", "running")
    assert error.value.status_code == 409


def test_engine_persists_creation_and_idempotency():
    class Repo:
        row = None
        events = []
        async def find_idempotent_execution(self, *_args): return self.row
        async def create_engine_execution(self, values): self.row = {"id": str(uuid4()), "created_at": "now", "updated_at": "now", **values}; return self.row
        async def create_engine_event(self, values): self.events.append(values); return values
    async def run():
        repo = Repo(); engine = ExecutionEngine(repo)
        first = await engine.create(workspace_id="w", user_id="u", execution_type="tool", request={"tool_id": "calculator"}, idempotency_key="once")
        second = await engine.create(workspace_id="w", user_id="u", execution_type="tool", request={"tool_id": "calculator"}, idempotency_key="once")
        assert first["id"] == second["id"]
        assert [row["event_type"] for row in repo.events] == ["execution.created", "execution.queued"]
    asyncio.run(run())


class LifecycleRepo:
    def __init__(self):
        self.row = {"id": str(uuid4()), "workspace_id": str(uuid4()), "user_id": str(uuid4()), "execution_type": "tool", "request": {}, "status": "queued", "timeout_seconds": 1}
        self.events = []
    async def transition_engine_execution(self, _id, next_status, changes):
        from app.execution.engine import validate_transition
        validate_transition(self.row["status"], next_status)
        self.row.update(changes, status=next_status)
        return dict(self.row)
    async def create_engine_event(self, row): self.events.append(row); return row
    async def get_engine_execution(self, _id): return dict(self.row)


def test_background_runner_persists_success_and_timeout(monkeypatch):
    repo = LifecycleRepo()
    async def successful(*_args): return {"result": "ok"}
    monkeypatch.setattr("app.execution.dispatcher._dispatch", successful)
    asyncio.run(run_execution(dict(repo.row), repo, None, None))
    assert repo.row["status"] == "completed" and repo.row["result"] == {"result": "ok"}

    repo = LifecycleRepo(); repo.row["timeout_seconds"] = .01
    async def slow(*_args): await asyncio.sleep(.03); return {"result": "late"}
    monkeypatch.setattr("app.execution.dispatcher._dispatch", slow)
    asyncio.run(run_execution(dict(repo.row), repo, None, None))
    assert repo.row["status"] == "timed_out" and repo.row["error_message"]
    assert any(event["event_type"] == "execution.timed_out" for event in repo.events)


def test_approval_waits_for_decision_before_resuming():
    class Repo(LifecycleRepo):
        def __init__(self): super().__init__(); self.row["status"] = "running"; self.approval_checks = 0; self.approval = {"id": str(uuid4()), "expires_at": "2099-01-01T00:00:00+00:00", "status": "pending"}
        async def create_approval(self, values): self.approval.update(values); return dict(self.approval)
        async def get_approval(self, _id):
            self.approval_checks += 1
            if self.approval_checks > 1: self.approval["status"] = "approved"
            return dict(self.approval)
    async def run():
        repo = Repo()
        row = await ApprovalManager(repo).request_and_wait(repo.row, action="tool:publish", description="Publish content", requested_by="tool", input_summary="summary", risk_level="high")
        assert row["status"] == "approved"
        assert repo.row["status"] == "running"
        assert any(event["event_type"] == "approval.required" for event in repo.events)
    asyncio.run(run())


def test_tool_request_schema_requires_a_registered_target():
    with pytest.raises(ValidationError):
        EngineExecutionCreate(workspace_id=uuid4(), execution_type="agent", input="do work")
    row = EngineExecutionCreate(workspace_id=uuid4(), execution_type="tool", tool_id="calculator", tool_input={"expression": "1+1"})
    assert row.execution_type == "tool"


def test_tool_dispatch_runs_only_the_bounded_registry_and_persists_events():
    class Repo:
        events = []
        async def create_engine_event(self, row): self.events.append(row); return row
    async def run():
        from app.execution.dispatcher import _dispatch
        repo = Repo()
        record = {"id": str(uuid4()), "execution_type": "tool", "workspace_id": str(uuid4()), "user_id": str(uuid4()), "request": {"tool_id": "calculator", "tool_input": {"expression": "6*7"}}}
        result = await _dispatch(record, repo, None, None)
        assert result["result"] == 42
        assert [event["event_type"] for event in repo.events] == ["tool.started", "tool.completed"]
        record["request"]["tool_id"] = "shell"
        with pytest.raises(HTTPException): await _dispatch(record, repo, None, None)
    asyncio.run(run())


def test_cancel_requires_execution_owner_and_websocket_rejects_bad_ticket():
    user = AuthenticatedUser(str(uuid4()), None, "jwt")
    class Repo:
        def __init__(self, owner): self.user = user; self.row = {"id": str(uuid4()), "workspace_id": str(uuid4()), "user_id": owner, "status": "running"}
        async def get_engine_execution(self, _id): return self.row
    repo = Repo(str(uuid4()))
    app.dependency_overrides[get_repository] = lambda: repo
    app.dependency_overrides[get_current_user] = lambda: user
    try:
        with TestClient(app) as client:
            response = client.post(f"/api/v1/executions/{repo.row['id']}/cancel", json={"reason": "stop"})
            assert response.status_code == 404
            try:
                with client.websocket_connect(f"/api/v1/ws/executions/{uuid4()}?ticket=invalid"):
                    pytest.fail("Invalid socket tickets must not connect.")
            except Exception as exc:
                assert "4401" in str(exc) or getattr(exc, "code", None) == 4401
    finally:
        app.dependency_overrides.clear()


def test_tool_execute_endpoint_gives_execution_wrapper_timeout_headroom():
    user = AuthenticatedUser(str(uuid4()), None, "jwt")
    workspace_id = str(uuid4())
    captured = {}

    class Repo:
        async def resolve_workspace(self, requested_id): return {"id": str(requested_id)}
        async def create_engine_execution(self, values):
            captured.update(values)
            return {"id": str(uuid4()), "created_at": "now", "updated_at": "now", **values}
        async def create_engine_event(self, values): return values
        async def transition_engine_execution(self, _id, next_status, changes): return {**captured, "status": next_status, **changes}
        async def get_engine_execution(self, _id): return {**captured, "id": str(_id), "status": "completed"}

    app.dependency_overrides[get_repository] = lambda: Repo()
    app.dependency_overrides[get_current_user] = lambda: user
    try:
        with TestClient(app) as client:
            response = client.post(f"/api/v1/tools/calculator/execute?workspace_id={workspace_id}", json={"expression": "6 * 7"})
            assert response.status_code == 202
            assert captured["timeout_seconds"] >= 30
    finally:
        app.dependency_overrides.clear()
