from typing import Any, Dict, List, Sequence

import httpx

from app.core.config import Settings
from app.services.ai import AIServiceError


class EmbeddingService:
    """Gemini embedding adapter; model and dimension match the SQL vector typmod."""

    def __init__(self, settings: Settings):
        self.settings = settings

    async def embed(self, inputs: Sequence[str], task_type: str = "RETRIEVAL_DOCUMENT") -> List[List[float]]:
        cleaned = [value.strip() for value in inputs if value.strip()]
        if not cleaned:
            return []
        output: List[List[float]] = []
        for start in range(0, len(cleaned), self.settings.embedding_batch_size):
            batch = cleaned[start:start + self.settings.embedding_batch_size]
            if not self.settings.gemini_api_key:
                raise AIServiceError("Add GEMINI_API_KEY to the API environment to enable semantic search.", 503, "gemini_not_configured")
            try:
                async with httpx.AsyncClient(timeout=self.settings.gemini_timeout_seconds) as client:
                    response = await client.post(
                        f"https://generativelanguage.googleapis.com/v1beta/models/{self.settings.gemini_embedding_model}:batchEmbedContents",
                        headers={"x-goog-api-key": self.settings.gemini_api_key},
                        json={"requests": [{
                            "model": f"models/{self.settings.gemini_embedding_model}",
                            "content": {"parts": [{"text": text}]},
                            "taskType": task_type,
                            "outputDimensionality": self.settings.gemini_embedding_dimensions,
                        } for text in batch]},
                    )
            except httpx.TimeoutException as exc:
                raise AIServiceError("The embedding provider timed out. Try again shortly.", 504, "embedding_timeout") from exc
            except httpx.HTTPError as exc:
                raise AIServiceError("The embedding provider could not be reached.", 503, "embedding_unavailable") from exc
            if response.status_code == 429:
                raise AIServiceError("The embedding provider rate limit was reached. Try again shortly.", 429, "embedding_rate_limited")
            if response.status_code in (401, 403):
                raise AIServiceError("The embedding provider rejected its server-side credentials.", 503, "embedding_credentials_rejected")
            if response.is_error:
                raise AIServiceError("The embedding provider could not complete this request.", 502, "embedding_provider_error")
            try:
                rows = response.json()["embeddings"]
                vectors = [row["values"] for row in rows]
            except (ValueError, KeyError, IndexError, TypeError) as exc:
                raise AIServiceError("The embedding provider returned an unreadable response.", 502, "embedding_invalid_response") from exc
            if len(vectors) != len(batch) or any(len(vector) != self.settings.gemini_embedding_dimensions for vector in vectors):
                raise AIServiceError("The embedding dimension did not match the configured vector index.", 502, "embedding_dimension_mismatch")
            # gemini-embedding-001 does not renormalize truncated vectors.
            vectors = [[value / norm for value in vector] if (norm := sum(component * component for component in vector) ** 0.5) else vector for vector in vectors]
            output.extend(vectors)
        return output

    async def embed_query(self, query: str) -> List[float]:
        rows = await self.embed([query], task_type="RETRIEVAL_QUERY")
        if not rows:
            raise ValueError("Search query cannot be empty.")
        return rows[0]
