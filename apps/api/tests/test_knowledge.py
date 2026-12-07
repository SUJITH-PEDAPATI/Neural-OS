import asyncio
import io
from datetime import datetime, timezone
from types import SimpleNamespace
from uuid import UUID, uuid4

import pytest
from fastapi.testclient import TestClient

from app.api.v1.dependencies import get_ai_provider, get_repository
from app.api.v1.routes import knowledge as knowledge_routes, memory as memory_routes
from app.core.auth import AuthenticatedUser
from app.core.config import Settings, get_settings
from app.knowledge import context as context_module
from app.knowledge import documents as documents_module
from app.knowledge import document_service
from app.knowledge import embeddings as embeddings_module
from app.knowledge import memory_extractor as extractor_module
from app.knowledge.context import ContextBuilder
from app.knowledge.document_service import process_document
from app.knowledge.documents import chunk_sections, extract_sections
from app.knowledge.embeddings import EmbeddingService
from app.knowledge.memory_extractor import MemoryExtractor
from app.main import app
from app.services.ai import AIServiceError

WORKSPACE = str(uuid4())
USER = str(uuid4())
NOW = datetime.now(timezone.utc).isoformat()


def cfg(**values):
    return Settings(_env_file=None, **values)


def test_text_and_markdown_extraction_preserve_headings_and_chunk_provenance():
    sections = extract_sections(b"# Overview\n\nFirst paragraph.\n\n## Decisions\n\nUse FastAPI.", "brief.md", "text/markdown")
    assert [section.section_title for section in sections] == ["Overview", "Decisions"]
    chunks = chunk_sections(sections, max_tokens=100, overlap_tokens=10)
    assert [item.chunk_index for item in chunks] == list(range(len(chunks)))
    assert chunks[0].section_title == "Overview"
    assert "Use FastAPI" in chunks[-1].content
    assert extract_sections(b"Readable text", "brief.txt", "text/plain")[0].text == "Readable text"
    with pytest.raises(ValueError, match="UTF-8"):
        extract_sections(b"\xff", "brief.txt", "text/plain")


def test_pdf_extraction_captures_page_numbers_and_rejects_corrupt_or_empty_documents(monkeypatch):
    class Page:
        def __init__(self, text): self.text = text
        def extract_text(self): return self.text
    class Reader:
        def __init__(self, _stream): self.pages = [Page("First page text"), Page("")]
    monkeypatch.setattr(documents_module, "PdfReader", Reader)
    sections = extract_sections(b"%PDF-1.7", "manual.pdf", "application/pdf")
    assert len(sections) == 1 and sections[0].page_number == 1
    class BrokenReader:
        def __init__(self, _stream): raise RuntimeError("bad file")
    monkeypatch.setattr(documents_module, "PdfReader", BrokenReader)
    with pytest.raises(ValueError, match="damaged or encrypted"):
        extract_sections(b"%PDF-invalid", "broken.pdf", "application/pdf")


def test_chunking_bounds_length_and_preserves_section_and_page():
    sections = [documents_module.ExtractedSection("paragraph " * 2800, page_number=4, section_title="Long section")]
    chunks = chunk_sections(sections, max_tokens=120, overlap_tokens=20)
    assert len(chunks) > 1
    assert all(len(chunk.content) <= 120 * 4 for chunk in chunks)
    assert all(chunk.page_number == 4 and chunk.section_title == "Long section" for chunk in chunks)
    assert all(chunk.token_count == documents_module.estimate_tokens(chunk.content) for chunk in chunks)


def test_embedding_adapter_batches_and_checks_vector_dimensions(monkeypatch):
    calls = []
    class FakeClient:
        def __init__(self, **_kwargs): pass
        async def __aenter__(self): return self
        async def __aexit__(self, *_args): pass
        async def post(self, _url, headers, json):
            calls.append(json)
            rows = [{"values": [float(index + 1)] * 1536} for index in range(len(json["requests"]))]
            return SimpleNamespace(status_code=200, is_error=False, json=lambda: {"embeddings": rows})
    monkeypatch.setattr(embeddings_module.httpx, "AsyncClient", FakeClient)
    service = EmbeddingService(cfg(gemini_api_key="server-only", embedding_batch_size=2))
    vectors = asyncio.run(service.embed(["one", "two", "three"]))
    assert [len(batch["requests"]) for batch in calls] == [2, 1]
    assert calls[0]["requests"][0]["model"] == "models/gemini-embedding-001" and calls[0]["requests"][0]["outputDimensionality"] == 1536
    assert calls[0]["requests"][0]["taskType"] == "RETRIEVAL_DOCUMENT"
    assert len(vectors) == 3 and len(vectors[0]) == 1536 and vectors[0][0] == pytest.approx(1 / (1536 ** 0.5))


def test_context_builder_returns_bounded_provenance_and_deduplicates(monkeypatch):
    class FakeEmbeddings:
        def __init__(self, _settings): pass
        async def embed_query(self, _query): return [0.0]
    class Repo:
        async def search_memory_items(self, *_args, **_kwargs): return [{"id": "m", "memory_type": "project", "title": "Architecture", "content": "Uses FastAPI", "similarity": .9}]
        async def search_document_chunks(self, *_args, **_kwargs): return [{"chunk_id": "c1", "document_id": "d1", "document_name": "spec.md", "content": "Uses FastAPI", "page_number": None, "section_title": "API", "similarity": .91}]
    monkeypatch.setattr(context_module, "EmbeddingService", FakeEmbeddings)
    result = asyncio.run(ContextBuilder(Repo(), cfg(context_token_budget=500)).build(WORKSPACE, "What is our API?", extra_context="Use supplied request."))
    assert "Architecture" in result["context"] and "[S1] [spec.md](/knowledge?document=d1&chunk=c1)" in result["context"]
    assert len(result["citations"]) == 1 and result["citations"][0]["chunk_id"] == "c1"
    assert result["token_estimate"] <= 500


def test_memory_extraction_persists_review_pending_candidates_and_skips_duplicates(monkeypatch):
    class FakeEmbeddings:
        def __init__(self, _settings): pass
        async def embed(self, values): return [[float(index)] * 1536 for index, _ in enumerate(values)]
    class Provider:
        async def generate_agent(self, *_args):
            return {"content": '{"memories":['
                '{"memory_type":"project","title":"Duplicate","content":"Repeated", "importance":0.8,"confidence":0.8},'
                '{"memory_type":"procedural","title":"Run app","content":"Use uvicorn", "importance":0.8,"confidence":0.9}]}', "model": "fake"}
    class Repo:
        user = SimpleNamespace(id=USER)
        created = []
        async def search_memory_items(self, _workspace, vector, *_args, **_kwargs): return [{"similarity": .99}] if vector[0] == 0 else []
        async def create_memory_item(self, row): self.created.append(row); return {"id": "new", **row}
    monkeypatch.setattr(extractor_module, "EmbeddingService", FakeEmbeddings)
    repo = Repo()
    rows = asyncio.run(MemoryExtractor(repo, Provider(), cfg()).extract(WORKSPACE, "conversation", uuid4(), "Some durable decisions", "Planning chat"))
    assert len(rows) == 1 and rows[0]["memory_type"] == "procedural"
    assert rows[0]["is_approved"] is False and rows[0]["source_type"] == "conversation"


def test_document_processing_persists_chunks_and_never_marks_failed_content_ready(monkeypatch):
    class FakeEmbeddings:
        def __init__(self, _settings): pass
        async def embed(self, values): return [[0.1] * 1536 for _ in values]
    class Repo:
        document = {"id": str(uuid4()), "workspace_id": WORKSPACE, "filename": "notes.txt", "mime_type": "text/plain", "storage_path": "private", "metadata": {}}
        status = "uploaded"; chunks = []; deleted = False
        async def get_document(self, _doc): return self.document
        async def update_document(self, _doc, values):
            self.status = values["processing_status"]; self.document.update(values); return self.document
        async def download_document_object(self, _path): return b"A useful project decision."
        async def delete_document_chunks(self, _doc): self.deleted = True
        async def create_document_chunks(self, rows): self.chunks = list(rows); return self.chunks
    monkeypatch.setattr(document_service, "EmbeddingService", FakeEmbeddings)
    repo = Repo()
    asyncio.run(process_document(repo, cfg(), UUID(repo.document["id"])))
    assert repo.status == "ready" and repo.deleted and len(repo.chunks) == 1
    assert len(repo.chunks[0]["embedding"]) == 1536

    class BrokenRepo(Repo):
        async def download_document_object(self, _path): return b"\xff"
    failed = BrokenRepo()
    asyncio.run(process_document(failed, cfg(), UUID(failed.document["id"])))
    assert failed.status == "failed" and "UTF-8" in failed.document["error_message"]


class ApiRepo:
    def __init__(self):
        self.user = AuthenticatedUser(USER, "member@example.test", "fake-jwt")
        self.memories = {}
        self.documents = {}
        self.workspace = {"id": WORKSPACE, "name": "Private workspace", "role": "owner"}
        self.upload_path = None
    async def resolve_workspace(self, workspace_id=None):
        if workspace_id and str(workspace_id) != WORKSPACE:
            from fastapi import HTTPException
            raise HTTPException(404, "Unavailable workspace")
        return self.workspace
    async def search_memory_items(self, *_args, **_kwargs): return []
    async def create_memory_item(self, values):
        row = {"id": str(uuid4()), "created_at": NOW, "updated_at": NOW, "last_accessed_at": None, "metadata": {}, **values}
        self.memories[row["id"]] = row; return row
    async def list_memory_items(self, workspace_id, memory_type=None, project_id=None, limit=200):
        return [row for row in self.memories.values() if row["workspace_id"] == workspace_id and (not memory_type or row["memory_type"] == memory_type)][:limit]
    async def get_memory_item(self, item_id):
        from fastapi import HTTPException
        if str(item_id) not in self.memories: raise HTTPException(404, "Not found")
        return self.memories[str(item_id)]
    async def update_memory_item(self, item_id, values): self.memories[str(item_id)].update(values); return self.memories[str(item_id)]
    async def delete_memory_item(self, item_id): self.memories.pop(str(item_id))
    async def create_document(self, values):
        row = {"created_at": NOW, "updated_at": NOW, **values}; self.documents[row["id"]] = row; self.upload_path = row["storage_path"]; return row
    async def upload_document_object(self, _path, _content, _mime): pass
    async def delete_document_row(self, document_id): self.documents.pop(str(document_id))
    async def search_document_chunks(self, _workspace, _vector, _limit, _threshold, _document_id=None):
        return [{"chunk_id": "chunk-1", "document_id": "doc-1", "document_name": "guide.md", "content": "Use workspace RLS.", "page_number": 2, "section_title": "Security", "similarity": .88, "chunk_index": 0}]


@pytest.fixture
def api_services(monkeypatch):
    repo = ApiRepo()
    app.dependency_overrides[get_repository] = lambda: repo
    app.dependency_overrides[get_settings] = lambda: cfg(gemini_api_key="test")
    async def no_process(*_args): pass
    monkeypatch.setattr(knowledge_routes, "process_document", no_process)
    class FakeEmbeddings:
        def __init__(self, _settings): pass
        async def embed_query(self, _query): return [0.1] * 1536
    monkeypatch.setattr(memory_routes, "EmbeddingService", FakeEmbeddings)
    monkeypatch.setattr(knowledge_routes, "EmbeddingService", FakeEmbeddings)
    class FakeContext:
        def __init__(self, *_args): pass
        async def build(self, *_args, **_kwargs): return {"context": "[S1] guide.md: Use workspace RLS.", "citations": [{"document_id": "doc-1", "document_name": "guide.md", "chunk_id": "chunk-1", "page_number": 2, "section_title": "Security", "similarity": .88}]}
        @staticmethod
        def answer_instructions(_has_documents): return "Cite supplied source tags."
        @staticmethod
        def citations_for_prompt(citations): return str(citations)
    monkeypatch.setattr(knowledge_routes, "ContextBuilder", FakeContext)
    class FakeProvider:
        async def generate_agent(self, *_args): return {"content": "Use [S1] for workspace security.", "model": "test-model", "input_tokens": 10, "output_tokens": 6}
    app.dependency_overrides[get_ai_provider] = lambda: FakeProvider()
    with TestClient(app) as client:
        yield client, repo
    app.dependency_overrides.clear()


def test_memory_api_create_edit_approve_search_and_delete(api_services):
    client, repo = api_services
    created = client.post("/api/v1/memory", json={"workspace_id": WORKSPACE, "memory_type": "semantic", "title": "Project stack", "content": "FastAPI backend", "importance": .9})
    assert created.status_code == 201
    item_id = created.json()["id"]
    assert client.get("/api/v1/memory", params={"workspace_id": WORKSPACE}).json()[0]["source_type"] == "user"
    updated = client.patch(f"/api/v1/memory/{item_id}", json={"is_approved": True})
    assert updated.status_code == 200 and updated.json()["is_approved"] is True
    assert client.post("/api/v1/memory/search", json={"workspace_id": WORKSPACE, "query": "stack"}).status_code == 200
    assert client.delete(f"/api/v1/memory/{item_id}").status_code == 204
    assert repo.memories == {}


def test_document_upload_is_private_and_rejects_mime_mismatch(api_services):
    client, repo = api_services
    rejected = client.post("/api/v1/documents", data={"workspace_id": WORKSPACE}, files={"file": ("notes.pdf", b"not a pdf", "text/plain")})
    assert rejected.status_code == 415
    uploaded = client.post("/api/v1/documents", data={"workspace_id": WORKSPACE}, files={"file": ("team notes.md", b"# Decisions\n\nUse RLS", "text/markdown")})
    assert uploaded.status_code == 202
    assert uploaded.json()["processing_status"] == "uploaded"
    assert "storage_path" not in uploaded.json()
    assert repo.upload_path.startswith(f"{WORKSPACE}/") and "team_notes.md" in repo.upload_path


def test_semantic_knowledge_search_and_rag_keep_citations(api_services):
    client, _repo = api_services
    search = client.post("/api/v1/knowledge/search", json={"workspace_id": WORKSPACE, "query": "How is access controlled?"})
    assert search.status_code == 200 and search.json()["citations"][0]["chunk_id"] == "chunk-1"
    answer = client.post("/api/v1/knowledge/query", json={"workspace_id": WORKSPACE, "query": "How is access controlled?"})
    assert answer.status_code == 200
    assert answer.json()["evidence_found"] is True
    assert answer.json()["citations"][0]["page_number"] == 2


def test_invalid_embedding_key_failure_is_safe(monkeypatch):
    class BadClient:
        def __init__(self, **_kwargs): pass
        async def __aenter__(self): return self
        async def __aexit__(self, *_args): pass
        async def post(self, *_args, **_kwargs): return SimpleNamespace(status_code=401, is_error=True)
    monkeypatch.setattr(embeddings_module.httpx, "AsyncClient", BadClient)
    with pytest.raises(AIServiceError) as exc:
        asyncio.run(EmbeddingService(cfg(gemini_api_key="bad-test-key")).embed(["query"]))
    assert exc.value.code == "embedding_credentials_rejected"
