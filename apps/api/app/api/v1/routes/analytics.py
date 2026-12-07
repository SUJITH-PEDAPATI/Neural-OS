"""Workspace analytics APIs; SQL aggregation remains behind authenticated RLS."""
import csv
import io
from datetime import datetime, timezone
from typing import Optional
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query
from fastapi.responses import StreamingResponse

from app.api.v1.dependencies import get_repository
from app.analytics.service import AnalyticsService
from app.services.supabase import SupabaseRepository

router = APIRouter(prefix="/analytics", tags=["analytics"])
SECTIONS = {"overview", "executions", "agents", "workflows", "models", "usage", "trends"}
EXPORT_FIELDS = {
    "executions": ["id", "type", "status", "created_at", "duration_ms", "retry_count"],
    "agents": ["name", "agent_id", "executions", "successful", "failed", "terminal_executions", "average_latency_ms", "input_tokens", "output_tokens", "metered_executions"],
    "models": ["model", "requests", "input_tokens", "output_tokens", "metered_requests", "average_latency_ms", "failed"],
    "usage": ["day", "input_tokens", "output_tokens"],
}
@router.get("/overview")
async def overview(
    workspace_id: Optional[UUID] = Query(None), start: Optional[datetime] = Query(None), end: Optional[datetime] = Query(None),
    execution_type: Optional[str] = Query(None), agent_id: Optional[UUID] = Query(None), model: Optional[str] = Query(None, max_length=120),
    repository: SupabaseRepository = Depends(get_repository),
):
    return await AnalyticsService(repository).snapshot(workspace_id, start, end, execution_type, agent_id, model)


@router.get("/{section}")
async def analytics_section(
    section: str, workspace_id: Optional[UUID] = Query(None), start: Optional[datetime] = Query(None), end: Optional[datetime] = Query(None),
    execution_type: Optional[str] = Query(None), agent_id: Optional[UUID] = Query(None), model: Optional[str] = Query(None, max_length=120),
    repository: SupabaseRepository = Depends(get_repository),
):
    if section not in SECTIONS:
        raise HTTPException(status_code=404, detail={"code": "analytics_section_not_found", "message": "Analytics section not found."})
    snapshot = await AnalyticsService(repository).snapshot(workspace_id, start, end, execution_type, agent_id, model)
    return {"workspace_id": snapshot.get("workspace_id"), "start": snapshot.get("start"), "end": snapshot.get("end"), section: snapshot.get(section)}


def _cell(value):
    if value is None:
        return ""
    text = str(value)
    return f"'{text}" if text.startswith(("=", "+", "-", "@")) else text


@router.get("/export")
@router.get("/export/csv")
async def export_csv(
    workspace_id: Optional[UUID] = Query(None), start: Optional[datetime] = Query(None), end: Optional[datetime] = Query(None),
    dataset: str = Query("executions", pattern="^(executions|agents|models|usage)$"),
    execution_type: Optional[str] = Query(None), agent_id: Optional[UUID] = Query(None), model: Optional[str] = Query(None, max_length=120),
    repository: SupabaseRepository = Depends(get_repository),
):
    snapshot = await AnalyticsService(repository).snapshot(workspace_id, start, end, execution_type, agent_id, model, include_history=dataset == "executions")
    if dataset == "executions":
        rows = snapshot.get("history", [])
    elif dataset == "agents":
        rows = snapshot.get("agents", [])
    elif dataset == "models":
        rows = snapshot.get("models", [])
    else:
        rows = snapshot.get("usage", {}).get("daily", [])
    output = io.StringIO(newline="")
    columns = EXPORT_FIELDS[dataset]
    writer = csv.DictWriter(output, fieldnames=columns, extrasaction="ignore")
    writer.writeheader()
    for row in rows:
        writer.writerow({key: _cell(row.get(key)) for key in columns})
    filename = f"neuralos-{dataset}-{datetime.now(timezone.utc).date().isoformat()}.csv"
    return StreamingResponse(iter([output.getvalue()]), media_type="text/csv; charset=utf-8", headers={"Content-Disposition": f'attachment; filename="{filename}"'})
