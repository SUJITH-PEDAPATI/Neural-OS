import asyncio
from datetime import datetime, timedelta, timezone
from uuid import UUID

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.api.v1.dependencies import get_repository
from app.api.v1.routes.analytics import _cell, router

WORKSPACE = "11111111-1111-4111-8111-111111111111"


class FakeRepository:
    def __init__(self):
        self.request = None

    async def resolve_workspace(self, workspace_id):
        return {"id": str(workspace_id or UUID(WORKSPACE)), "name": "Test workspace"}

    async def analytics_snapshot(self, *args):
        self.request = args
        return {"workspace_id": str(args[0]), "start": args[1].isoformat(), "end": args[2].isoformat(), "overview": {"total_executions": 0}, "history": [{"id": "exec-1", "type": "chat", "status": "completed", "request": "=DANGER"}]}


def client_for(repo):
    app = FastAPI()
    app.include_router(router, prefix="/api/v1")
    app.dependency_overrides[get_repository] = lambda: repo
    return TestClient(app)


def test_analytics_applies_workspace_and_date_filters():
    repo = FakeRepository()
    start = datetime.now(timezone.utc) - timedelta(days=7)
    end = datetime.now(timezone.utc)
    with client_for(repo) as client:
        response = client.get("/api/v1/analytics/overview", params={"workspace_id": WORKSPACE, "start": start.isoformat(), "end": end.isoformat(), "execution_type": "chat"})
    assert response.status_code == 200
    assert repo.request[0] == WORKSPACE
    assert repo.request[3] == "chat"
    assert repo.request[1].tzinfo == timezone.utc


def test_analytics_rejects_invalid_range_and_unknown_section():
    with client_for(FakeRepository()) as client:
        bad_range = client.get("/api/v1/analytics/overview", params={"start": "2026-12-04T00:00:00Z", "end": "2026-12-03T00:00:00Z"})
        unknown = client.get("/api/v1/analytics/not-a-section")
    assert bad_range.status_code == 422
    assert unknown.status_code == 404


def test_csv_cells_are_safe_from_spreadsheet_formulas():
    assert _cell("=HYPERLINK('https://example.test')").startswith("'=")
    assert _cell("ordinary text") == "ordinary text"


def test_csv_export_honors_workspace_scope_and_omits_prompt_content():
    repo = FakeRepository()
    with client_for(repo) as client:
        response = client.get("/api/v1/analytics/export/csv", params={"workspace_id": WORKSPACE, "dataset": "executions"})
    assert response.status_code == 200
    assert response.headers["content-type"].startswith("text/csv")
    assert "exec-1" in response.text
    assert "=DANGER" not in response.text
