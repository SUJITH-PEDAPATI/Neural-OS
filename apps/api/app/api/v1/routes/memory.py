from typing import Any, Dict, List, Optional
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query, status

from app.api.v1.dependencies import get_ai_provider, get_repository
from app.core.auth import AuthenticatedUser, get_current_user
from app.core.config import Settings, get_settings
from app.knowledge.embeddings import EmbeddingService
from app.knowledge.memory_extractor import MemoryExtractor
from app.knowledge.schemas import MemoryCreate, MemoryExtractRequest, MemoryOut, MemorySearchRequest, MemoryUpdate
from app.services.ai import AIServiceError, AgentProvider
from app.services.supabase import SupabaseRepository

router = APIRouter(prefix="/memory", tags=["memory"])


def _provider_error(exc: AIServiceError) -> HTTPException:
    return HTTPException(status_code=exc.status_code, detail={"code": exc.code, "message": str(exc)})


@router.post("", response_model=MemoryOut, status_code=status.HTTP_201_CREATED)
async def create_memory(request: MemoryCreate, repository: SupabaseRepository = Depends(get_repository), settings: Settings = Depends(get_settings)):
    workspace = await repository.resolve_workspace(request.workspace_id)
    try:
        vector = await EmbeddingService(settings).embed_query(f"{request.title}\n{request.content}")
    except AIServiceError as exc:
        raise _provider_error(exc) from exc
    duplicates = await repository.search_memory_items(workspace["id"], vector, 5, request.memory_type, request.project_id, include_unapproved=True)
    if any(row.get("similarity", 0) >= 0.97 for row in duplicates):
        raise HTTPException(status_code=409, detail={"code": "duplicate_memory", "message": "A very similar memory already exists. Edit that memory or revise this one."})
    row = await repository.create_memory_item({
        "workspace_id": workspace["id"], "user_id": repository.user.id,
        "project_id": str(request.project_id) if request.project_id else None,
        "memory_type": request.memory_type, "title": request.title, "content": request.content,
        "embedding": vector, "embedding_model": settings.gemini_embedding_model,
        "source_type": "user", "source_label": "Created by you", "importance": request.importance,
        "confidence": 1, "is_approved": True, "metadata": {"review_status": "approved"},
    })
    return row


@router.get("", response_model=List[MemoryOut])
async def list_memories(workspace_id: Optional[UUID] = Query(default=None), memory_type: Optional[str] = Query(default=None),
                        project_id: Optional[UUID] = Query(default=None), q: Optional[str] = Query(default=None, max_length=300),
                        repository: SupabaseRepository = Depends(get_repository)):
    if memory_type and memory_type not in {"episodic", "semantic", "procedural", "project"}:
        raise HTTPException(status_code=422, detail="Unknown memory category.")
    workspace = await repository.resolve_workspace(workspace_id)
    rows = await repository.list_memory_items(workspace["id"], memory_type, project_id, 500)
    needle = (q or "").strip().casefold()
    return [row for row in rows if not needle or needle in row["title"].casefold() or needle in row["content"].casefold()]


@router.get("/{memory_id}", response_model=MemoryOut)
async def get_memory(memory_id: UUID, repository: SupabaseRepository = Depends(get_repository)):
    return await repository.get_memory_item(memory_id)


@router.patch("/{memory_id}", response_model=MemoryOut)
async def update_memory(memory_id: UUID, request: MemoryUpdate, repository: SupabaseRepository = Depends(get_repository), settings: Settings = Depends(get_settings)):
    existing = await repository.get_memory_item(memory_id)
    values = request.model_dump(exclude_unset=True)
    changed_content = "title" in values or "content" in values
    if changed_content:
        title = values.get("title", existing["title"])
        content = values.get("content", existing["content"])
        try:
            values["embedding"] = await EmbeddingService(settings).embed_query(f"{title}\n{content}")
        except AIServiceError as exc:
            raise _provider_error(exc) from exc
        values["embedding_model"] = settings.gemini_embedding_model
    if values.get("is_approved"):
        values["metadata"] = {**(existing.get("metadata") or {}), "review_status": "approved"}
    elif values.get("is_approved") is False:
        values["metadata"] = {**(existing.get("metadata") or {}), "review_status": "rejected"}
    return await repository.update_memory_item(memory_id, values)


@router.delete("/{memory_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_memory(memory_id: UUID, repository: SupabaseRepository = Depends(get_repository)):
    await repository.get_memory_item(memory_id)
    await repository.delete_memory_item(memory_id)


@router.post("/search")
async def search_memories(request: MemorySearchRequest, repository: SupabaseRepository = Depends(get_repository), settings: Settings = Depends(get_settings)) -> Dict[str, Any]:
    workspace = await repository.resolve_workspace(request.workspace_id)
    try:
        vector = await EmbeddingService(settings).embed_query(request.query)
    except AIServiceError as exc:
        raise _provider_error(exc) from exc
    rows = await repository.search_memory_items(workspace["id"], vector, request.limit, request.memory_type, request.project_id)
    return {"query": request.query, "results": rows}


@router.post("/extract")
async def extract_memories(request: MemoryExtractRequest, repository: SupabaseRepository = Depends(get_repository),
                           provider: AgentProvider = Depends(get_ai_provider), settings: Settings = Depends(get_settings),
                           user: AuthenticatedUser = Depends(get_current_user)) -> Dict[str, Any]:
    workspace = await repository.resolve_workspace(request.workspace_id)
    if request.source_type == "conversation":
        source = await repository.get_conversation(request.source_id, owner_only=True)
        if source["workspace_id"] != workspace["id"]:
            raise HTTPException(status_code=404, detail={"code": "source_not_found", "message": "Conversation is unavailable."})
        messages = await repository.recent_messages(request.source_id, 40)
        source_text = "\n".join(f"{item['role']}: {item['content']}" for item in messages)
        label = "Conversation"
    else:
        source = await repository.get_task(request.source_id)
        if source.get("created_by") != user.id or source.get("workspace_id") != workspace["id"] or source.get("status") != "completed":
            raise HTTPException(status_code=404, detail={"code": "source_not_found", "message": "Completed task is unavailable."})
        source_text = f"Objective: {source['objective']}\nFinal result: {(source.get('result') or {}).get('final_response', '')}"
        label = "Completed task"
    try:
        rows = await MemoryExtractor(repository, provider, settings).extract(workspace["id"], request.source_type, request.source_id, source_text, label, request.project_id)
    except AIServiceError as exc:
        raise _provider_error(exc) from exc
    except ValueError as exc:
        raise HTTPException(status_code=502, detail={"code": "memory_extraction_failed", "message": str(exc)}) from exc
    return {"created": len(rows), "review_required": True, "memories": rows}
