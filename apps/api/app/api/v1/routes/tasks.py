from typing import List, Optional
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query, status

from app.api.v1.dependencies import get_repository
from app.api.v1.schemas import TaskCreate, TaskOut
from app.services.supabase import SupabaseRepository

router = APIRouter(prefix="/tasks", tags=["tasks"])
VALID_PRIORITIES = {"low", "normal", "high"}


@router.post("", response_model=TaskOut, status_code=status.HTTP_201_CREATED)
async def create_task(request: TaskCreate, repository: SupabaseRepository = Depends(get_repository)) -> TaskOut:
    if request.priority not in VALID_PRIORITIES:
        raise HTTPException(status_code=422, detail={"code": "invalid_priority", "message": "Priority must be low, normal, or high."})
    conversation = None
    if request.conversation_id:
        conversation = await repository.get_conversation(request.conversation_id)
    workspace = await repository.resolve_workspace(request.workspace_id or (UUID(conversation["workspace_id"]) if conversation else None))
    if conversation and conversation["workspace_id"] != workspace["id"]:
        raise HTTPException(status_code=422, detail={"code": "workspace_mismatch", "message": "The task and conversation must belong to the same workspace."})
    return await repository.create_task(workspace["id"], request.conversation_id, request.objective.strip(), request.priority)


@router.get("", response_model=List[TaskOut])
async def list_tasks(
    workspace_id: Optional[UUID] = Query(default=None),
    limit: int = Query(default=100, ge=1, le=500),
    repository: SupabaseRepository = Depends(get_repository),
) -> List[TaskOut]:
    workspace = await repository.resolve_workspace(workspace_id)
    return await repository.list_tasks(workspace["id"], limit=limit)


@router.get("/{task_id}", response_model=TaskOut)
async def get_task(task_id: UUID, repository: SupabaseRepository = Depends(get_repository)) -> TaskOut:
    return await repository.get_task(task_id)
