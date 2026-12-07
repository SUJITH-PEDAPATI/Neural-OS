from typing import Dict

import httpx
from fastapi import APIRouter, Depends, Query
from fastapi.responses import JSONResponse
from pydantic import BaseModel

from app.core.config import Settings, get_settings

router = APIRouter()


class HealthResponse(BaseModel):
    status: str
    service: str


class ReadinessResponse(BaseModel):
    status: str
    service: str
    checks: Dict[str, str]


@router.get("/health", response_model=HealthResponse)
async def health_check() -> HealthResponse:
    return HealthResponse(status="healthy", service="neuralos-api")


async def _probe_supabase_auth(settings: Settings) -> str:
    if not settings.supabase_url or not settings.supabase_anon_key:
        return "unconfigured"
    try:
        async with httpx.AsyncClient(timeout=6.0) as client:
            response = await client.get(
                f"{settings.supabase_url.rstrip('/')}/auth/v1/settings",
                headers={"apikey": settings.supabase_anon_key},
            )
    except httpx.HTTPError:
        return "unreachable"
    if response.status_code in (401, 403):
        return "invalid_api_key"
    return "ok" if response.is_success else f"error_{response.status_code}"


async def _probe_supabase_admin(settings: Settings) -> str:
    key = settings.supabase_service_role_key
    if not settings.supabase_url or not key:
        return "unconfigured"
    headers = {"apikey": key}
    if not key.startswith("sb_secret_"):
        headers["Authorization"] = f"Bearer {key}"
    try:
        async with httpx.AsyncClient(timeout=6.0) as client:
            response = await client.get(
                f"{settings.supabase_url.rstrip('/')}/rest/v1/workspaces?select=id&limit=1",
                headers=headers,
            )
    except httpx.HTTPError:
        return "unreachable"
    if response.status_code in (401, 403):
        return "invalid_api_key"
    if response.status_code == 404:
        return "migration_missing"
    return "ok" if response.is_success else f"error_{response.status_code}"


async def _probe_gemini(settings: Settings, live_probe: bool) -> str:
    if not settings.gemini_api_key:
        return "unconfigured"
    if not live_probe:
        return "configured"
    try:
        async with httpx.AsyncClient(timeout=6.0) as client:
            response = await client.post(
                f"https://generativelanguage.googleapis.com/v1beta/models/{settings.gemini_model}:generateContent",
                headers={"x-goog-api-key": settings.gemini_api_key},
                json={"contents": [{"role": "user", "parts": [{"text": "Reply with ok."}]}],
                      "generationConfig": {"maxOutputTokens": 2}},
            )
    except httpx.HTTPError:
        return "unreachable"
    if response.status_code in (401, 403):
        return "invalid_api_key"
    return "ok" if response.is_success else f"error_{response.status_code}"


@router.get("/health/ready", response_model=ReadinessResponse)
async def readiness_check(
    probe_gemini: bool = Query(False),
    settings: Settings = Depends(get_settings),
):
    supabase_status = await _probe_supabase_auth(settings)
    admin_status = await _probe_supabase_admin(settings)
    gemini_status = await _probe_gemini(settings, probe_gemini)
    checks = {
        "supabase_auth": supabase_status,
        "supabase_db": admin_status,
        "gemini": gemini_status,
    }
    ready = supabase_status == "ok" and admin_status == "ok" and (gemini_status == "ok" if probe_gemini else gemini_status != "unconfigured")
    body = ReadinessResponse(status="ready" if ready else "degraded", service="neuralos-api", checks=checks)
    return JSONResponse(status_code=200 if ready else 503, content=body.model_dump())
