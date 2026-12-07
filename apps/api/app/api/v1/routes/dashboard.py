import asyncio
from typing import Optional
from uuid import UUID

from fastapi import APIRouter, Depends, Query

from app.api.v1.dependencies import get_repository
from app.api.v1.schemas import DashboardOut
from app.services.supabase import SupabaseRepository

router = APIRouter(prefix="/dashboard", tags=["dashboard"])


@router.get("", response_model=DashboardOut)
async def get_dashboard(
    workspace_id: Optional[UUID] = Query(default=None),
    repository: SupabaseRepository = Depends(get_repository),
) -> DashboardOut:
    workspace = await repository.resolve_workspace(workspace_id)
    workspace_key = workspace["id"]
    conversation_count, active_tasks, completed_tasks, available_agents, conversations, tasks = await asyncio.gather(
        repository.count("conversations", {"workspace_id": f"eq.{workspace_key}"}),
        repository.count("tasks", {"workspace_id": f"eq.{workspace_key}", "status": "in.(queued,planning,running,waiting_approval)"}),
        repository.count("tasks", {"workspace_id": f"eq.{workspace_key}", "status": "eq.completed"}),
        repository.count("agents", {"workspace_id": f"eq.{workspace_key}", "is_active": "eq.true"}),
        repository.list_conversations(workspace_key, limit=5),
        repository.list_tasks(workspace_key, limit=5),
    )
    return DashboardOut(
        workspace_id=workspace_key,
        conversation_count=conversation_count,
        active_task_count=active_tasks,
        completed_task_count=completed_tasks,
        available_agent_count=available_agents,
        recent_conversations=conversations,
        recent_tasks=tasks,
        token_usage=None,
    )
