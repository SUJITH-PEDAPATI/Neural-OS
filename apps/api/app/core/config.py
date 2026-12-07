from functools import lru_cache
import json
import os
from pathlib import Path
from typing import List

from pydantic import AliasChoices, Field, field_validator, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

_REPO_ROOT = Path(__file__).resolve().parents[4]
_ENV_FILES = (
    str(_REPO_ROOT / ".env"),
    str(_REPO_ROOT / ".env.local"),
    ".env",
    ".env.local",
)
DEFAULT_GEMINI_MODEL = "gemini-3.5-flash-lite"
GEMINI_AGENT_MODELS = frozenset({DEFAULT_GEMINI_MODEL, "gemini-3.8-flash"})


class Settings(BaseSettings):
    service_name: str = "neuralos-api"
    api_v1_prefix: str = "/api/v1"
    environment: str = "development"
    log_level: str = "INFO"
    api_cors_origins: List[str] = ["http://localhost:3000"]
    supabase_url: str = ""
    supabase_anon_key: str = Field(default="", validation_alias=AliasChoices("SUPABASE_ANON_KEY", "SUPABASE_PUBLISHABLE_KEY", "NEXT_PUBLIC_SUPABASE_ANON_KEY", "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY"))
    supabase_service_role_key: str = Field(default="", validation_alias=AliasChoices("SUPABASE_SERVICE_ROLE_KEY", "SUPABASE_SECRET_KEY"))
    gemini_api_key: str = ""
    gemini_model: str = DEFAULT_GEMINI_MODEL
    gemini_timeout_seconds: float = 30.0
    intelligence_max_subtasks: int = Field(default=8, ge=1, le=12)
    intelligence_max_agents: int = Field(default=4, ge=1, le=8)
    intelligence_max_concurrency: int = Field(default=3, ge=1, le=8)
    intelligence_max_plan_attempts: int = Field(default=2, ge=1, le=3)
    intelligence_max_rework_cycles: int = Field(default=1, ge=0, le=2)
    intelligence_max_duration_seconds: int = Field(default=600, ge=10, le=1800)
    intelligence_max_total_tokens: int = Field(default=24000, ge=1000, le=100000)
    intelligence_max_agent_retries: int = Field(default=1, ge=0, le=2)
    execution_max_concurrency: int = Field(default=8, ge=1, le=64)
    execution_default_timeout_seconds: int = Field(default=600, ge=10, le=3600)
    intelligence_acceptance_threshold: float = Field(default=0.72, ge=0, le=1)
    gemini_embedding_model: str = "gemini-embedding-001"
    gemini_embedding_dimensions: int = Field(default=1536, ge=1, le=3072)
    embedding_batch_size: int = Field(default=64, ge=1, le=128)
    document_max_bytes: int = Field(default=12 * 1024 * 1024, ge=1024, le=50 * 1024 * 1024)
    document_chunk_tokens: int = Field(default=800, ge=100, le=2000)
    document_chunk_overlap_tokens: int = Field(default=120, ge=0, le=500)
    memory_search_limit: int = Field(default=8, ge=1, le=30)
    document_search_limit: int = Field(default=8, ge=1, le=30)
    context_token_budget: int = Field(default=6000, ge=500, le=20000)
    vector_similarity_threshold: float = Field(default=0.35, ge=0, le=1)

    @model_validator(mode="after")
    def resolve_non_empty_supabase_fallbacks(self):
        if not self.supabase_url:
            for candidate in (os.getenv("SUPABASE_URL"), os.getenv("NEXT_PUBLIC_SUPABASE_URL")):
                if candidate and candidate.strip():
                    self.supabase_url = candidate.strip()
                    break
        if not self.supabase_anon_key:
            for candidate in (
                os.getenv("SUPABASE_ANON_KEY"),
                os.getenv("SUPABASE_PUBLISHABLE_KEY"),
                os.getenv("NEXT_PUBLIC_SUPABASE_ANON_KEY"),
                os.getenv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY"),
            ):
                if candidate and candidate.strip():
                    self.supabase_anon_key = candidate.strip()
                    break
        if not self.supabase_service_role_key:
            for candidate in (os.getenv("SUPABASE_SERVICE_ROLE_KEY"), os.getenv("SUPABASE_SECRET_KEY")):
                if candidate and candidate.strip():
                    self.supabase_service_role_key = candidate.strip()
                    break
        return self

    @model_validator(mode="after")
    def validate_embedding_and_chunk_settings(self):
        if self.gemini_embedding_model != "gemini-embedding-001" or self.gemini_embedding_dimensions != 1536:
            raise ValueError("Day 6 migration stores 1536-dimensional Gemini gemini-embedding-001 vectors; changing model or dimension requires a re-embedding migration.")
        if self.document_chunk_overlap_tokens >= self.document_chunk_tokens:
            raise ValueError("Document chunk overlap must be smaller than the chunk size.")
        return self

    @field_validator("api_cors_origins", mode="before")
    @classmethod
    def parse_origins(cls, value):
        if isinstance(value, str):
            try:
                parsed = json.loads(value)
                if isinstance(parsed, list):
                    return parsed
            except json.JSONDecodeError:
                pass
            return [origin.strip() for origin in value.split(",") if origin.strip()]
        return value

    model_config = SettingsConfigDict(env_file=_ENV_FILES, env_file_encoding="utf-8", populate_by_name=True, extra="ignore")


@lru_cache()
def get_settings() -> Settings:
    return Settings()
