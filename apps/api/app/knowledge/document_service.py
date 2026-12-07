from typing import Any
from uuid import UUID

from app.core.config import Settings
from app.knowledge.documents import chunk_sections, extract_sections
from app.knowledge.embeddings import EmbeddingService
from app.services.supabase import SupabaseRepository


async def process_document(repository: SupabaseRepository, settings: Settings, document_id: UUID) -> None:
    document = await repository.get_document(document_id)
    await repository.update_document(document_id, {"processing_status": "processing", "error_message": None})
    try:
        data = await repository.download_document_object(document["storage_path"])
        sections = extract_sections(data, document["filename"], document["mime_type"])
        chunks = chunk_sections(sections, settings.document_chunk_tokens, settings.document_chunk_overlap_tokens)
        if not chunks:
            raise ValueError("No indexable text was extracted from the document.")
        vectors = await EmbeddingService(settings).embed([chunk.content for chunk in chunks])
        rows = [{
            "document_id": str(document_id), "workspace_id": document["workspace_id"],
            "chunk_index": chunk.chunk_index, "content": chunk.content, "embedding": vector,
            "embedding_model": settings.gemini_embedding_model, "token_count": chunk.token_count,
            "page_number": chunk.page_number, "section_title": chunk.section_title,
            "metadata": {"token_estimation": "utf8_characters_divided_by_4"},
        } for chunk, vector in zip(chunks, vectors)]
        await repository.delete_document_chunks(document_id)
        await repository.create_document_chunks(rows)
        await repository.update_document(document_id, {
            "processing_status": "ready", "error_message": None,
            "metadata": {**(document.get("metadata") or {}), "chunk_count": len(chunks), "page_count": max((chunk.page_number or 0 for chunk in chunks), default=0),
                         "embedding_model": settings.gemini_embedding_model, "embedding_dimensions": settings.gemini_embedding_dimensions},
        })
    except Exception as exc:
        message = str(exc)[:500] if isinstance(exc, ValueError) else "Document processing failed. Check the file and embedding provider configuration, then retry."
        try:
            await repository.update_document(document_id, {"processing_status": "failed", "error_message": message})
        except Exception:
            pass


