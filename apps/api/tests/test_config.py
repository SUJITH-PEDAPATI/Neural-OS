import httpx
from fastapi.testclient import TestClient

from app.api.v1.routes import health as health_module
from app.core.config import Settings, get_settings
from app.main import app


def test_api_accepts_public_supabase_anon_key_as_fallback(monkeypatch):
    monkeypatch.delenv("SUPABASE_ANON_KEY", raising=False)
    monkeypatch.setenv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "public-key-for-test")
    settings = Settings(_env_file=None)
    assert settings.supabase_anon_key == "public-key-for-test"


def test_server_supabase_anon_key_takes_precedence(monkeypatch):
    monkeypatch.setenv("SUPABASE_ANON_KEY", "server-key-for-test")
    monkeypatch.setenv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "public-key-for-test")
    settings = Settings(_env_file=None)
    assert settings.supabase_anon_key == "server-key-for-test"


def test_current_supabase_key_names_are_supported(monkeypatch):
    monkeypatch.setenv("SUPABASE_PUBLISHABLE_KEY", "publishable-key-for-test")
    monkeypatch.setenv("SUPABASE_SECRET_KEY", "secret-key-for-test")
    settings = Settings(_env_file=None)
    assert settings.supabase_anon_key == "publishable-key-for-test"
    assert settings.supabase_service_role_key == "secret-key-for-test"


def test_empty_supabase_anon_key_falls_back_to_non_empty_alias(monkeypatch):
    monkeypatch.setenv("SUPABASE_ANON_KEY", "")
    monkeypatch.setenv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "public-fallback-key")
    settings = Settings(_env_file=None)
    assert settings.supabase_anon_key == "public-fallback-key"


def test_readiness_reports_invalid_api_key_and_ready_states(monkeypatch):
    class ReadyClient:
        def __init__(self, *args, **kwargs):
            pass

        async def __aenter__(self):
            return self

        async def __aexit__(self, *args):
            return None

        async def get(self, url, headers=None):
            req = httpx.Request("GET", url)
            if "invalid" in (headers or {}).get("apikey", ""):
                return httpx.Response(401, json={"message": "Invalid API key"}, request=req)
            return httpx.Response(200, json={}, request=req)

        async def post(self, url, headers=None, json=None):
            req = httpx.Request("POST", url)
            assert (headers or {}).get("x-goog-api-key") == "sk-test"
            return httpx.Response(200, json={"candidates": []}, request=req)

    monkeypatch.setattr(health_module.httpx, "AsyncClient", ReadyClient)
    try:
        app.dependency_overrides[get_settings] = lambda: Settings(
            _env_file=None,
            supabase_url="https://example.supabase.co",
            supabase_anon_key="invalid-pub",
            supabase_service_role_key="invalid-sec",
            gemini_api_key="sk-test",
        )
        client = TestClient(app)
        degraded = client.get("/api/v1/health/ready")
        assert degraded.status_code == 503
        assert degraded.json()["checks"] == {
            "supabase_auth": "invalid_api_key",
            "supabase_db": "invalid_api_key",
            "gemini": "configured",
        }

        app.dependency_overrides[get_settings] = lambda: Settings(
            _env_file=None,
            supabase_url="https://example.supabase.co",
            supabase_anon_key="sb_publishable_ok",
            supabase_service_role_key="sb_secret_ok",
            gemini_api_key="sk-test",
        )
        ready = client.get("/api/v1/health/ready?probe_gemini=true")
        assert ready.status_code == 200
        assert ready.json() == {
            "status": "ready",
            "service": "neuralos-api",
            "checks": {"supabase_auth": "ok", "supabase_db": "ok", "gemini": "ok"},
        }
    finally:
        app.dependency_overrides.clear()
