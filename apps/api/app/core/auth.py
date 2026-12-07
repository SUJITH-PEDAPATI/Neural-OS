from dataclasses import dataclass
from typing import Optional

import httpx
from fastapi import Depends, HTTPException, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer

from app.core.config import Settings, get_settings

bearer_scheme = HTTPBearer(auto_error=False)


@dataclass(frozen=True)
class AuthenticatedUser:
    id: str
    email: Optional[str]
    access_token: str


async def get_current_user(
    credentials: Optional[HTTPAuthorizationCredentials] = Depends(bearer_scheme),
    settings: Settings = Depends(get_settings),
) -> AuthenticatedUser:
    if credentials is None or credentials.scheme.lower() != "bearer":
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail={"code": "authentication_required", "message": "Sign in to continue."}, headers={"WWW-Authenticate": "Bearer"})
    if not settings.supabase_url or not settings.supabase_anon_key:
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail={"code": "supabase_not_configured", "message": "Configure SUPABASE_URL and SUPABASE_ANON_KEY on the API server."})

    try:
        async with httpx.AsyncClient(timeout=10.0) as client:
            response = await client.get(
                f"{settings.supabase_url.rstrip('/')}/auth/v1/user",
                headers={"apikey": settings.supabase_anon_key, "Authorization": f"Bearer {credentials.credentials}"},
            )
    except httpx.HTTPError as exc:
        raise HTTPException(status_code=503, detail={"code": "auth_service_unavailable", "message": "Could not verify the Supabase session. Try again shortly."}) from exc

    if response.status_code in (401, 403):
        raise HTTPException(status_code=401, detail={"code": "invalid_session", "message": "Your session is invalid or expired. Sign in again."}, headers={"WWW-Authenticate": "Bearer"})
    if response.is_error:
        raise HTTPException(status_code=503, detail={"code": "auth_service_unavailable", "message": "Supabase could not verify the session."})
    payload = response.json()
    user_id = payload.get("id")
    if not user_id:
        raise HTTPException(status_code=401, detail={"code": "invalid_session", "message": "Supabase returned an invalid user session."})
    return AuthenticatedUser(id=user_id, email=payload.get("email"), access_token=credentials.credentials)
