import asyncio
from types import SimpleNamespace

from app.core.config import Settings
from app.services import ai as ai_module
from app.services.ai import GeminiChatProvider


def test_gemini_chat_adapter_sends_server_key_and_parses_response(monkeypatch):
    calls = []

    class FakeClient:
        def __init__(self, **_kwargs): pass
        async def __aenter__(self): return self
        async def __aexit__(self, *_args): pass
        async def post(self, url, headers, json):
            calls.append((url, headers, json))
            return SimpleNamespace(
                is_error=False,
                json=lambda: {
                    "candidates": [{"content": {"parts": [{"text": "Hello"}]}}],
                    "usageMetadata": {"promptTokenCount": 4, "candidatesTokenCount": 2},
                    "modelVersion": "gemini-3.5-flash-lite",
                },
            )

    monkeypatch.setattr(ai_module.httpx, "AsyncClient", FakeClient)
    provider = GeminiChatProvider(Settings(_env_file=None, gemini_api_key="server-only"))
    result = asyncio.run(provider.generate_agent("System rules", "gpt-4o-mini", 0.2, 100, [{"role": "user", "content": "Hi"}], "Again"))

    url, headers, body = calls[0]
    assert url.endswith("/models/gemini-3.5-flash-lite:generateContent")
    assert headers == {"x-goog-api-key": "server-only"}
    assert body["systemInstruction"]["parts"][0]["text"] == "System rules"
    assert body["generationConfig"] == {"maxOutputTokens": 100}
    assert body["contents"] == [
        {"role": "user", "parts": [{"text": "Hi"}]},
        {"role": "user", "parts": [{"text": "Again"}]},
    ]
    assert result == {"content": "Hello", "input_tokens": 4, "output_tokens": 2, "model": "gemini-3.5-flash-lite"}


def test_gemini_model_404_explains_project_model_configuration(monkeypatch):
    class FakeClient:
        def __init__(self, **_kwargs): pass
        async def __aenter__(self): return self
        async def __aexit__(self, *_args): pass
        async def post(self, *_args, **_kwargs):
            return SimpleNamespace(status_code=404, is_error=True)

    monkeypatch.setattr(ai_module.httpx, "AsyncClient", FakeClient)
    provider = GeminiChatProvider(Settings(_env_file=None, gemini_api_key="server-only"))
    try:
        asyncio.run(provider.generate_agent("System", "gemini-3.5-flash-lite", 0.2, 100, [], "Hello"))
    except Exception as exc:
        assert getattr(exc, "code", None) == "gemini_model_unavailable"
        assert "model 'gemini-3.5-flash-lite'" in str(exc)
    else:
        raise AssertionError("Expected a model availability error")
