from typing import Any, Dict, List, Protocol

import httpx

from app.core.config import GEMINI_AGENT_MODELS, Settings


class AIServiceError(Exception):
    """A safe, user-facing model provider failure."""

    def __init__(self, message: str, status_code: int = 502, code: str = "ai_provider_error"):
        super().__init__(message)
        self.status_code = status_code
        self.code = code


class ChatProvider(Protocol):
    async def generate(self, history: List[Dict[str, str]], current_message: str) -> str:
        ...


class AgentProvider(Protocol):
    async def generate_agent(
        self, system_prompt: str, model: str, temperature: float, max_output_tokens: int,
        history: List[Dict[str, str]], current_message: str,
    ) -> Dict[str, Any]:
        ...


class GeminiChatProvider:
    def __init__(self, settings: Settings):
        self.settings = settings

    async def generate(self, history: List[Dict[str, str]], current_message: str) -> str:
        result = await self.generate_agent(
            system_prompt="You are NEURALOS, a helpful assistant in a private workspace. Be clear, honest, and concise. Do not claim to have used tools unless they were actually run.",
            model=self.settings.gemini_model,
            temperature=0.2,
            max_output_tokens=1200,
            history=history,
            current_message=current_message,
        )
        return result["content"]

    async def generate_agent(
        self,
        system_prompt: str,
        model: str,
        temperature: float,
        max_output_tokens: int,
        history: List[Dict[str, str]],
        current_message: str,
    ) -> Dict[str, Any]:
        if not self.settings.gemini_api_key:
            raise AIServiceError(
                "Add GEMINI_API_KEY to the API environment to enable AI replies.",
                status_code=503,
                code="gemini_not_configured",
            )

        # Older database rows may still contain OpenAI model IDs if the Gemini
        # data migration has not been applied. Always route those agents through
        # the configured Gemini model.
        model = model if model in GEMINI_AGENT_MODELS else self.settings.gemini_model

        messages: List[Dict[str, str]] = [{"role": "system", "content": system_prompt[:20000]}]
        for item in history[-20:]:
            role = item.get("role")
            content = item.get("content", "")
            if role == "agent":
                role = "assistant"
            if role in ("user", "assistant") and isinstance(content, str):
                messages.append({"role": role, "content": content[:12000]})
        messages.append({"role": "user", "content": current_message[:12000]})

        try:
            contents = []
            for item in messages[1:]:
                contents.append({"role": "model" if item["role"] == "assistant" else "user", "parts": [{"text": item["content"]}]})
            async with httpx.AsyncClient(timeout=self.settings.gemini_timeout_seconds) as client:
                response = await client.post(
                    f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent",
                    headers={"x-goog-api-key": self.settings.gemini_api_key},
                    json={"systemInstruction": {"parts": [{"text": system_prompt[:20000]}]}, "contents": contents,
                          # Gemini 3 removed the legacy temperature sampling setting.
                          "generationConfig": {"maxOutputTokens": max_output_tokens}},
                )
        except httpx.TimeoutException as exc:
            raise AIServiceError("The AI provider timed out. Your message was not saved; please try again.", code="ai_timeout") from exc
        except httpx.HTTPError as exc:
            raise AIServiceError("The AI provider could not be reached. Your message was not saved; please try again.", code="ai_unavailable") from exc

        if response.is_error:
            # Provider response details can include request metadata. Keep the API output generic.
            if response.status_code == 404:
                raise AIServiceError(
                    f"Gemini could not find or access model '{model}'. Set GEMINI_MODEL to a model enabled for this Gemini API project.",
                    status_code=503,
                    code="gemini_model_unavailable",
                )
            if response.status_code == 429:
                raise AIServiceError("The AI provider rate limit was reached. Wait briefly and try again.", status_code=429, code="ai_rate_limited")
            if response.status_code in (401, 403):
                raise AIServiceError("The AI provider rejected its server-side credentials. Check the API configuration.", status_code=503, code="ai_credentials_rejected")
            raise AIServiceError("The AI provider could not complete the request. Please try again.", code="ai_provider_error")
        try:
            payload = response.json()
            content = "".join(part["text"] for part in payload["candidates"][0]["content"]["parts"] if isinstance(part.get("text"), str))
        except (ValueError, KeyError, IndexError, TypeError) as exc:
            raise AIServiceError("The AI provider returned an unreadable response. Your message was not saved; please try again.", code="ai_invalid_response") from exc
        if not isinstance(content, str) or not content.strip():
            raise AIServiceError("The AI provider returned an empty response. Your message was not saved; please try again.", code="ai_empty_response")
        usage = payload.get("usageMetadata") if isinstance(payload, dict) else None
        return {
            "content": content.strip(),
            "input_tokens": usage.get("promptTokenCount") if isinstance(usage, dict) else None,
            "output_tokens": usage.get("candidatesTokenCount") if isinstance(usage, dict) else None,
            "model": payload.get("modelVersion", model),
        }
