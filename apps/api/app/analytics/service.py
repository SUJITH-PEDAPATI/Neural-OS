"""Analytics query policy and metric definitions for workspace data."""
from datetime import datetime, timedelta, timezone
from typing import Optional
from uuid import UUID

from fastapi import HTTPException

from app.services.supabase import SupabaseRepository


class AnalyticsService:
    """Validate analytics filters and delegate heavy aggregation to PostgreSQL.

    Definitions: execution totals count lifecycle roots (retries have their own
    count); success/failure rates divide by terminal roots, including cancelled
    records in the denominator; agent runs and workflow runs are separate from
    lifecycle roots. Tokens sum provider-reported values only. Cost stays null
    until an authoritative pricing source is configured.
    """

    MAX_RANGE = timedelta(days=366)
    EXECUTION_TYPES = {"chat", "agent", "intelligence", "workflow", "tool"}

    def __init__(self, repository: SupabaseRepository):
        self.repository = repository

    async def snapshot(
        self,
        workspace_id: Optional[UUID],
        start: Optional[datetime],
        end: Optional[datetime],
        execution_type: Optional[str] = None,
        agent_id: Optional[UUID] = None,
        model: Optional[str] = None,
        include_history: bool = False,
    ):
        workspace = await self.repository.resolve_workspace(workspace_id)
        until = end or datetime.now(timezone.utc)
        since = start or until - timedelta(days=30)
        if since.tzinfo is None:
            since = since.replace(tzinfo=timezone.utc)
        if until.tzinfo is None:
            until = until.replace(tzinfo=timezone.utc)
        if since >= until or until - since > self.MAX_RANGE:
            raise HTTPException(status_code=422, detail={"code": "invalid_date_range", "message": "Choose an end date after the start date, within 366 days."})
        if execution_type and execution_type not in self.EXECUTION_TYPES:
            raise HTTPException(status_code=422, detail={"code": "invalid_execution_type", "message": "Unsupported execution type."})
        if model and len(model) > 120:
            raise HTTPException(status_code=422, detail={"code": "invalid_model", "message": "Model filter is too long."})
        return await self.repository.analytics_snapshot(workspace["id"], since, until, execution_type, agent_id, model, include_history)
