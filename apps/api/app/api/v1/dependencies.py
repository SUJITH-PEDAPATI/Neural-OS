from fastapi import Depends, HTTPException

from app.core.auth import AuthenticatedUser, get_current_user
from app.core.config import Settings, get_settings
from app.services.ai import GeminiChatProvider
from app.services.supabase import SupabaseRepository


def get_repository(
    user: AuthenticatedUser = Depends(get_current_user),
    settings: Settings = Depends(get_settings),
) -> SupabaseRepository:
    if not settings.supabase_url or not settings.supabase_anon_key:
        raise HTTPException(status_code=503, detail={"code": "supabase_not_configured", "message": "Configure SUPABASE_URL and SUPABASE_ANON_KEY on the API server."})
    return SupabaseRepository(settings, user)


def get_ai_provider(settings: Settings = Depends(get_settings)) -> GeminiChatProvider:
    return GeminiChatProvider(settings)
