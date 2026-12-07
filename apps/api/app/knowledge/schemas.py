from typing import Any, Dict, List, Literal, Optional
from uuid import UUID

from pydantic import BaseModel, Field, field_validator


MemoryType = Literal["episodic", "semantic", "procedural", "project"]


class MemoryCreate(BaseModel):
    workspace_id: Optional[UUID] = None
    project_id: Optional[UUID] = None
    memory_type: MemoryType
    title: str = Field(min_length=1, max_length=180)
    content: str = Field(min_length=1, max_length=8000)
    importance: float = Field(default=0.5, ge=0, le=1)

    @field_validator("title", "content")
    @classmethod
    def clean_text(cls, value: str) -> str:
        value = value.strip()
        if not value:
            raise ValueError("This field cannot be blank.")
        return value


class MemoryUpdate(BaseModel):
    memory_type: Optional[MemoryType] = None
    project_id: Optional[UUID] = None
    title: Optional[str] = Field(default=None, min_length=1, max_length=180)
    content: Optional[str] = Field(default=None, min_length=1, max_length=8000)
    importance: Optional[float] = Field(default=None, ge=0, le=1)
    is_approved: Optional[bool] = None


class MemorySearchRequest(BaseModel):
    workspace_id: Optional[UUID] = None
    query: str = Field(min_length=1, max_length=2000)
    memory_type: Optional[MemoryType] = None
    project_id: Optional[UUID] = None
    limit: int = Field(default=8, ge=1, le=30)

    @field_validator("query")
    @classmethod
    def clean_query(cls, value: str) -> str:
        return value.strip()


class MemoryExtractRequest(BaseModel):
    workspace_id: Optional[UUID] = None
    source_type: Literal["conversation", "task"]
    source_id: UUID
    project_id: Optional[UUID] = None


class MemoryOut(BaseModel):
    id: UUID
    workspace_id: UUID
    user_id: UUID
    project_id: Optional[UUID] = None
    memory_type: MemoryType
    title: str
    content: str
    source_type: str
    source_id: Optional[UUID] = None
    source_label: Optional[str] = None
    importance: float
    confidence: float
    is_approved: bool
    metadata: Dict[str, Any] = Field(default_factory=dict)
    last_accessed_at: Optional[str] = None
    created_at: str
    updated_at: str


class DocumentOut(BaseModel):
    id: UUID
    workspace_id: UUID
    uploaded_by: UUID
    filename: str
    mime_type: str
    file_size: int
    processing_status: str
    error_message: Optional[str] = None
    metadata: Dict[str, Any] = Field(default_factory=dict)
    created_at: str
    updated_at: str


class DocumentChunkOut(BaseModel):
    id: UUID
    document_id: UUID
    chunk_index: int
    content: str
    token_count: int
    page_number: Optional[int] = None
    section_title: Optional[str] = None
    metadata: Dict[str, Any] = Field(default_factory=dict)


class DocumentDetailOut(BaseModel):
    document: DocumentOut
    chunks: List[DocumentChunkOut] = Field(default_factory=list)


class KnowledgeSearchRequest(BaseModel):
    workspace_id: Optional[UUID] = None
    query: str = Field(min_length=1, max_length=4000)
    document_id: Optional[UUID] = None
    limit: int = Field(default=8, ge=1, le=30)
    similarity_threshold: Optional[float] = Field(default=None, ge=0, le=1)


class KnowledgeQueryRequest(KnowledgeSearchRequest):
    max_output_tokens: int = Field(default=1400, ge=64, le=4096)
