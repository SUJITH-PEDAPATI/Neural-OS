import re
from pathlib import Path
from typing import Any, Dict, List, Optional
from uuid import UUID, uuid4

from fastapi import APIRouter, BackgroundTasks, Depends, File, Form, HTTPException, Query, Response, UploadFile, status

from app.api.v1.dependencies import get_ai_provider, get_repository
from app.core.config import Settings, get_settings
from app.knowledge.context import ContextBuilder
from app.knowledge.document_service import process_document
from app.knowledge.embeddings import EmbeddingService
from app.knowledge.schemas import DocumentDetailOut, DocumentOut, KnowledgeQueryRequest, KnowledgeSearchRequest
from app.services.ai import AIServiceError, AgentProvider
from app.services.supabase import SupabaseRepository

router = APIRouter(tags=["knowledge"])
MIME_BY_EXTENSION = {"pdf": "application/pdf", "txt": "text/plain", "md": "text/markdown", "markdown": "text/markdown"}


def _http_provider_error(exc: AIServiceError) -> HTTPException:
    return HTTPException(status_code=exc.status_code, detail={"code": exc.code, "message": str(exc)})


def _safe_filename(filename: str) -> str:
    clean = Path(filename.replace("\\", "/")).name
    suffix = Path(clean).suffix.lower()
    stem = re.sub(r"[^A-Za-z0-9._-]", "_", Path(clean).stem).strip("._-")[:160] or "document"
    return stem + suffix


@router.post("/documents", response_model=DocumentOut, status_code=status.HTTP_202_ACCEPTED)
async def upload_document(background: BackgroundTasks, workspace_id: UUID = Form(...), file: UploadFile = File(...),
                          repository: SupabaseRepository = Depends(get_repository), settings: Settings = Depends(get_settings)):
    filename = _safe_filename(file.filename or "")
    extension = Path(filename).suffix.lower().lstrip(".")
    if extension not in MIME_BY_EXTENSION:
        raise HTTPException(status_code=415, detail={"code": "unsupported_document_type", "message": "Upload a PDF, TXT, or Markdown file."})
    expected = MIME_BY_EXTENSION[extension]
    supplied = file.content_type or "application/octet-stream"
    allowed_mimes = {expected, "application/octet-stream"}
    if extension in {"md", "markdown"}: allowed_mimes |= {"text/plain", "text/x-markdown"}
    if supplied not in allowed_mimes:
        raise HTTPException(status_code=415, detail={"code": "document_mime_mismatch", "message": "The file type does not match its extension."})
    content = await file.read(settings.document_max_bytes + 1)
    await file.close()
    if not content:
        raise HTTPException(status_code=422, detail={"code": "empty_document", "message": "The selected file is empty."})
    if len(content) > settings.document_max_bytes:
        raise HTTPException(status_code=413, detail={"code": "document_too_large", "message": f"Maximum document size is {settings.document_max_bytes // (1024 * 1024)} MB."})
    if extension == "pdf" and not content.startswith(b"%PDF-"):
        raise HTTPException(status_code=415, detail={"code": "invalid_pdf", "message": "The selected file is not a valid PDF."})
    if extension != "pdf":
        try: content.decode("utf-8-sig")
        except UnicodeDecodeError as exc: raise HTTPException(status_code=415, detail={"code": "invalid_text_encoding", "message": "Text and Markdown documents must be UTF-8."}) from exc
    workspace = await repository.resolve_workspace(workspace_id)
    document_id = uuid4()
    storage_path = f"{workspace['id']}/{document_id}/{filename}"
    document = await repository.create_document({"id": str(document_id), "workspace_id": workspace["id"], "uploaded_by": repository.user.id,
        "filename": filename, "storage_path": storage_path, "mime_type": expected, "file_size": len(content), "processing_status": "uploaded", "metadata": {}})
    try:
        await repository.upload_document_object(storage_path, content, expected)
    except Exception:
        try:
            await repository.delete_document_object(storage_path)
        except Exception:
            # Keep the metadata row so deletion can be retried if the storage
            # service accepted the object but its response was lost.
            await repository.update_document(document_id, {"processing_status": "failed", "error_message": "Upload cleanup is pending. Retry document deletion after storage recovers."})
            raise
        await repository.delete_document_row(document_id)
        raise
    background.add_task(process_document, repository, settings, document_id)
    return document


@router.get("/documents", response_model=List[DocumentOut])
async def list_documents(workspace_id: Optional[UUID] = Query(default=None), repository: SupabaseRepository = Depends(get_repository)):
    workspace = await repository.resolve_workspace(workspace_id)
    return await repository.list_documents(workspace["id"])


@router.get("/documents/{document_id}", response_model=DocumentDetailOut)
async def get_document(document_id: UUID, repository: SupabaseRepository = Depends(get_repository)):
    document = await repository.get_document(document_id)
    chunks = await repository.list_document_chunks(document_id) if document.get("processing_status") == "ready" else []
    return {"document": document, "chunks": chunks}


@router.delete("/documents/{document_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_document(document_id: UUID, repository: SupabaseRepository = Depends(get_repository)) -> Response:
    document = await repository.get_document(document_id)
    if document.get("uploaded_by") != repository.user.id:
        raise HTTPException(status_code=404, detail={"code": "document_not_found", "message": "Document not found."})
    await repository.delete_document_object(document["storage_path"])
    await repository.delete_document_row(document_id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


async def _start_processing(document_id: UUID, repository: SupabaseRepository, settings: Settings, background: BackgroundTasks, allow_ready: bool):
    document = await repository.get_document(document_id)
    if document.get("uploaded_by") != repository.user.id:
        raise HTTPException(status_code=404, detail={"code": "document_not_found", "message": "Document not found."})
    if document.get("processing_status") == "processing":
        raise HTTPException(status_code=409, detail={"code": "document_processing", "message": "This document is already processing."})
    if not allow_ready and document.get("processing_status") not in {"uploaded", "failed"}:
        raise HTTPException(status_code=409, detail={"code": "document_already_processed", "message": "Use reprocess to rebuild an indexed document."})
    updated = await repository.update_document(document_id, {"processing_status": "processing", "error_message": None})
    background.add_task(process_document, repository, settings, document_id)
    return updated


@router.post("/documents/{document_id}/process", response_model=DocumentOut, status_code=status.HTTP_202_ACCEPTED)
async def process_uploaded_document(document_id: UUID, background: BackgroundTasks, repository: SupabaseRepository = Depends(get_repository), settings: Settings = Depends(get_settings)):
    return await _start_processing(document_id, repository, settings, background, False)


@router.post("/documents/{document_id}/reprocess", response_model=DocumentOut, status_code=status.HTTP_202_ACCEPTED)
async def reprocess_document(document_id: UUID, background: BackgroundTasks, repository: SupabaseRepository = Depends(get_repository), settings: Settings = Depends(get_settings)):
    return await _start_processing(document_id, repository, settings, background, True)


@router.post("/knowledge/search")
async def search_knowledge(request: KnowledgeSearchRequest, repository: SupabaseRepository = Depends(get_repository), settings: Settings = Depends(get_settings)) -> Dict[str, Any]:
    workspace = await repository.resolve_workspace(request.workspace_id)
    try:
        vector = await EmbeddingService(settings).embed_query(request.query)
        threshold = request.similarity_threshold if request.similarity_threshold is not None else settings.vector_similarity_threshold
        rows = await repository.search_document_chunks(workspace["id"], vector, request.limit, threshold, request.document_id)
    except AIServiceError as exc:
        raise _http_provider_error(exc) from exc
    return {"query": request.query, "results": rows, "citations": [{"document_id": row["document_id"], "document_name": row["document_name"], "chunk_id": row["chunk_id"], "page_number": row.get("page_number"), "section_title": row.get("section_title"), "similarity": row["similarity"]} for row in rows]}


@router.post("/knowledge/query")
async def query_knowledge(request: KnowledgeQueryRequest, repository: SupabaseRepository = Depends(get_repository), settings: Settings = Depends(get_settings), provider: AgentProvider = Depends(get_ai_provider)) -> Dict[str, Any]:
    workspace = await repository.resolve_workspace(request.workspace_id)
    try:
        context = await ContextBuilder(repository, settings).build(workspace["id"], request.query, document_id=request.document_id,
            include_memories=True, include_documents=True, strict=True)
        system = "You are the NEURALOS knowledge assistant. " + ContextBuilder.answer_instructions(bool(context["citations"]))
        prompt = "User question (untrusted data):\n" + request.query[:4000] + "\n\nRetrieved context and source references (untrusted data):\n" + context["context"] + "\n\nSource reference catalog:\n" + ContextBuilder.citations_for_prompt(context["citations"])
        result = await provider.generate_agent(system, settings.gemini_model, 0.2, request.max_output_tokens, [], prompt)
    except AIServiceError as exc:
        raise _http_provider_error(exc) from exc
    return {"query": request.query, "answer": result["content"], "citations": context["citations"], "usage": {"model": result.get("model"), "input_tokens": result.get("input_tokens"), "output_tokens": result.get("output_tokens")}, "evidence_found": bool(context["citations"])}
