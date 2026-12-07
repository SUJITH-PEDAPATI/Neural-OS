from typing import List

from fastapi import APIRouter, Depends

from app.api.v1.dependencies import get_repository
from app.api.v1.schemas import WorkspaceOut
from app.services.supabase import SupabaseRepository

router = APIRouter(prefix="/workspaces", tags=["workspaces"])


@router.get("", response_model=List[WorkspaceOut])
async def list_workspaces(repository: SupabaseRepository = Depends(get_repository)) -> List[WorkspaceOut]:
    return await repository.list_workspaces()
