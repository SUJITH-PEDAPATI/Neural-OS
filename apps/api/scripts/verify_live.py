"""Live connectivity, migration, RLS isolation, Storage/pgvector, Gemini, and WebSocket verifier.

Run from repository root:
  apps/api/.venv/Scripts/python.exe apps/api/scripts/verify_live.py
  apps/api/.venv/Scripts/python.exe apps/api/scripts/verify_live.py --run-rls-e2e
"""

from __future__ import annotations

import argparse
import asyncio
import sys
from pathlib import Path
from typing import Dict, List, Optional
from uuid import uuid4

import httpx
from fastapi.testclient import TestClient

API_ROOT = Path(__file__).resolve().parents[1]
if str(API_ROOT) not in sys.path:
    sys.path.insert(0, str(API_ROOT))

from app.core.config import Settings, get_settings  # noqa: E402
from app.main import app  # noqa: E402

REQUIRED_TABLES = [
    "profiles",
    "workspaces",
    "workspace_members",
    "agents",
    "agent_executions",
    "conversations",
    "messages",
    "tasks",
    "workflows",
    "workflow_runs",
    "workflow_run_steps",
    "intelligence_subtasks",
    "intelligence_messages",
    "intelligence_events",
    "memory_items",
    "documents",
    "document_chunks",
    "executions",
    "execution_events",
    "execution_approvals",
]


def _admin_headers(settings: Settings) -> Dict[str, str]:
    key = settings.supabase_service_role_key
    headers = {"apikey": key, "Content-Type": "application/json"}
    if not key.startswith("sb_secret_"):
        headers["Authorization"] = f"Bearer {key}"
    return headers


def _print_result(name: str, status: str, detail: str) -> None:
    print(f"[{status}] {name}: {detail}")


async def check_supabase_auth(settings: Settings) -> bool:
    if not settings.supabase_url or not settings.supabase_anon_key:
        _print_result("Supabase Auth", "BLOCKED", "SUPABASE_URL or publishable/anon key is not set.")
        return False
    try:
        async with httpx.AsyncClient(timeout=10.0) as client:
            resp = await client.get(
                f"{settings.supabase_url.rstrip('/')}/auth/v1/settings",
                headers={"apikey": settings.supabase_anon_key},
            )
    except httpx.HTTPError as exc:
        _print_result("Supabase Auth", "FAIL", f"Network error: {type(exc).__name__}")
        return False
    if resp.status_code in (401, 403):
        _print_result("Supabase Auth", "BLOCKED", f"HTTP {resp.status_code} Invalid API key (key does not match project URL).")
        return False
    if resp.is_error:
        _print_result("Supabase Auth", "FAIL", f"Unexpected HTTP {resp.status_code}.")
        return False
    _print_result("Supabase Auth", "PASS", "Auth settings endpoint accepted the configured public key.")
    return True


async def check_supabase_schema(settings: Settings) -> bool:
    if not settings.supabase_url or not settings.supabase_service_role_key:
        _print_result("Supabase Schema", "BLOCKED", "SUPABASE_SERVICE_ROLE_KEY / SUPABASE_SECRET_KEY is not set.")
        return False
    headers = _admin_headers(settings)
    missing: List[str] = []
    try:
        async with httpx.AsyncClient(timeout=10.0) as client:
            for table in REQUIRED_TABLES:
                resp = await client.get(
                    f"{settings.supabase_url.rstrip('/')}/rest/v1/{table}?select=*&limit=0",
                    headers=headers,
                )
                if resp.status_code in (401, 403):
                    _print_result("Supabase Schema", "BLOCKED", f"HTTP {resp.status_code} Invalid or unauthorized secret/service-role API key.")
                    return False
                if resp.status_code == 404:
                    missing.append(table)
            bucket_resp = await client.get(
                f"{settings.supabase_url.rstrip('/')}/storage/v1/bucket/workspace-documents",
                headers=headers,
            )
    except httpx.HTTPError as exc:
        _print_result("Supabase Schema", "FAIL", f"Network error: {type(exc).__name__}")
        return False

    if missing:
        _print_result("Supabase Schema", "FAIL", f"Missing tables (apply Day 1-8 migrations): {', '.join(missing)}")
        return False
    if bucket_resp.is_error:
        _print_result("Supabase Storage", "FAIL", f"Bucket 'workspace-documents' check returned HTTP {bucket_resp.status_code}.")
        return False
    _print_result("Supabase Schema", "PASS", f"All {len(REQUIRED_TABLES)} tables and storage bucket 'workspace-documents' exist.")
    return True


async def check_gemini(settings: Settings) -> bool:
    if not settings.gemini_api_key:
        _print_result("Gemini API", "BLOCKED", "GEMINI_API_KEY is not set.")
        return False
    try:
        async with httpx.AsyncClient(timeout=15.0) as client:
            chat_resp = await client.post(
                f"https://generativelanguage.googleapis.com/v1beta/models/{settings.gemini_model}:generateContent",
                headers={"x-goog-api-key": settings.gemini_api_key},
                json={"contents": [{"role": "user", "parts": [{"text": "Reply with ok."}]}],
                      "generationConfig": {"maxOutputTokens": 5}},
            )
    except httpx.HTTPError as exc:
        _print_result("Gemini API", "FAIL", f"Network error: {type(exc).__name__}")
        return False

    if chat_resp.status_code == 429:
        code = (chat_resp.json().get("error") or {}).get("code", "rate_limited")
        _print_result("Gemini API", "BLOCKED", f"generateContent returned 429 ({code}).")
        return False
    if chat_resp.is_error:
        _print_result("Gemini API", "FAIL", f"generateContent returned HTTP {chat_resp.status_code}.")
        return False
    _print_result("Gemini API", "PASS", "Gemini generateContent responded 200 OK.")
    return True


async def _create_and_login_user(client: httpx.AsyncClient, settings: Settings, label: str) -> Dict[str, str]:
    email = f"neuralos-{label}-{uuid4().hex[:10]}@example.test"
    password = f"N3ural0s!{uuid4().hex[:12]}"
    base = settings.supabase_url.rstrip("/")
    create_resp = await client.post(
        f"{base}/auth/v1/admin/users",
        headers=_admin_headers(settings),
        json={"email": email, "password": password, "email_confirm": True},
    )
    create_resp.raise_for_status()
    user_id = create_resp.json()["id"]

    login_resp = await client.post(
        f"{base}/auth/v1/token?grant_type=password",
        headers={"apikey": settings.supabase_anon_key, "Content-Type": "application/json"},
        json={"email": email, "password": password},
    )
    login_resp.raise_for_status()
    token = login_resp.json()["access_token"]
    return {"id": user_id, "email": email, "token": token}


async def _cleanup_test_user(client: httpx.AsyncClient, settings: Settings, usr: Dict[str, str]) -> None:
    base = settings.supabase_url.rstrip("/")
    headers = _admin_headers(settings)
    uid = usr["id"]
    for table, col in [
        ("agent_executions", "user_id"),
        ("conversations", "user_id"),
        ("tasks", "created_by"),
        ("workspaces", "owner_id"),
    ]:
        await client.delete(f"{base}/rest/v1/{table}?{col}=eq.{uid}", headers=headers)
    await client.delete(f"{base}/auth/v1/admin/users/{uid}", headers=headers)


async def run_rls_and_e2e_checks(settings: Settings, gemini_live: bool) -> bool:
    user_a: Optional[Dict[str, str]] = None
    user_b: Optional[Dict[str, str]] = None
    doc_id: Optional[str] = None
    async with httpx.AsyncClient(timeout=60.0) as sb_client:
        try:
            user_a = await _create_and_login_user(sb_client, settings, "usera")
            user_b = await _create_and_login_user(sb_client, settings, "userb")
            _print_result("Auth Login", "PASS", "Created and signed in two isolated test users via Supabase Auth.")

            transport = httpx.ASGITransport(app=app)
            async with httpx.AsyncClient(transport=transport, base_url="http://testserver", timeout=60.0) as api:
                headers_a = {"Authorization": f"Bearer {user_a['token']}"}
                headers_b = {"Authorization": f"Bearer {user_b['token']}"}

                # Reject missing and invalid tokens
                assert (await api.get("/api/v1/workspaces")).status_code == 401
                assert (await api.get("/api/v1/workspaces", headers={"Authorization": "Bearer invalid.jwt.token"})).status_code == 401

                ws_a = (await api.get("/api/v1/workspaces", headers=headers_a)).json()[0]["id"]
                ws_b = (await api.get("/api/v1/workspaces", headers=headers_b)).json()[0]["id"]
                assert ws_a != ws_b

                # Cross-workspace dashboard denial
                assert (await api.get(f"/api/v1/dashboard?workspace_id={ws_a}", headers=headers_b)).status_code in (403, 404)

                # 1. Conversations CRUD + atomic exchange RPC / Gemini
                conv = await api.post("/api/v1/conversations", headers=headers_a, json={"workspace_id": ws_a, "title": "Live Verify"})
                conv.raise_for_status()
                conv_id = conv.json()["id"]
                assert (await api.patch(f"/api/v1/conversations/{conv_id}", headers=headers_a, json={"title": "Live Verify Renamed"})).status_code == 200
                assert (await api.get(f"/api/v1/conversations/{conv_id}/messages", headers=headers_b)).status_code in (403, 404)

                if gemini_live:
                    msg = await api.post(f"/api/v1/conversations/{conv_id}/messages", headers=headers_a, json={"content": "Reply with READY."})
                    msg.raise_for_status()
                    assert len((await api.get(f"/api/v1/conversations/{conv_id}/messages", headers=headers_a)).json()) == 2
                else:
                    # Verify atomic append_conversation_exchange RPC directly via PostgREST service-role key
                    rpc_resp = await sb_client.post(
                        f"{settings.supabase_url.rstrip('/')}/rest/v1/rpc/append_conversation_exchange",
                        headers=_admin_headers(settings),
                        json={
                            "target_conversation": conv_id,
                            "actor_user_id": user_a["id"],
                            "actor_email": user_a["email"],
                            "user_content": "Live verify message",
                            "assistant_content": "Persisted assistant reply",
                            "model_name": "gemini-3.5-flash-lite",
                        },
                    )
                    rpc_resp.raise_for_status()
                    assert len((await api.get(f"/api/v1/conversations/{conv_id}/messages", headers=headers_a)).json()) == 2

                # 2. AgentOS CRUD + built-in seeding + cross-workspace isolation
                agents_a = (await api.get("/api/v1/agents", headers=headers_a, params={"workspace_id": ws_a})).json()
                assert len(agents_a) >= 5
                agent = await api.post(
                    "/api/v1/agents",
                    headers=headers_a,
                    json={"workspace_id": ws_a, "name": "Live Agent", "role": "Verifier", "system_prompt": "Reply concisely.", "allowed_tools": ["calculator"]},
                )
                agent.raise_for_status()
                agent_id = agent.json()["id"]
                assert (await api.get(f"/api/v1/agents/{agent_id}", headers=headers_b)).status_code in (403, 404)
                if gemini_live:
                    exec_resp = await api.post(f"/api/v1/agents/{agent_id}/execute", headers=headers_a, json={"input": "Say OK."})
                    exec_resp.raise_for_status()
                    assert exec_resp.json()["status"] == "completed"

                # 3. Workflow Studio CRUD + validation + isolation
                wf = await api.post("/api/v1/workflows", headers=headers_a, json={"workspace_id": ws_a, "name": "Live Workflow", "graph_data": {"nodes": [], "edges": []}})
                wf.raise_for_status()
                wf_id = wf.json()["id"]
                wf_graph = {
                    "nodes": [
                        {"id": "start-1", "type": "start", "position": {"x": 0, "y": 0}, "config": {}, "label": "Start"},
                        {"id": "agent-1", "type": "agent", "position": {"x": 200, "y": 0}, "config": {"agent_id": agent_id, "input_mapping": "{{input}}", "output_variable": "result"}, "label": "Run"},
                        {"id": "end-1", "type": "end", "position": {"x": 400, "y": 0}, "config": {"output_mapping": "{{result}}"}, "label": "End"},
                    ],
                    "edges": [
                        {"id": "e1", "source": "start-1", "target": "agent-1"},
                        {"id": "e2", "source": "agent-1", "target": "end-1"},
                    ],
                }
                assert (await api.patch(f"/api/v1/workflows/{wf_id}", headers=headers_a, json={"graph_data": wf_graph})).status_code == 200
                val_wf = await api.post(f"/api/v1/workflows/{wf_id}/validate", headers=headers_a)
                val_wf.raise_for_status()
                assert val_wf.json()["valid"] is True
                assert (await api.get(f"/api/v1/workflows/{wf_id}", headers=headers_b)).status_code in (403, 404)

                # 4. Memory CRUD + pgvector RPC + isolation
                mem_payload = {"workspace_id": ws_a, "memory_type": "project", "title": "Verification Fact", "content": "NEURALOS uses pgvector 1536-dimensional embeddings.", "importance": 0.9}
                if gemini_live:
                    mem = await api.post("/api/v1/memory", headers=headers_a, json=mem_payload)
                    mem.raise_for_status()
                    mem_id = mem.json()["id"]
                    mem_search = await api.post("/api/v1/memory/search", headers=headers_a, json={"workspace_id": ws_a, "query": "pgvector embeddings"})
                    mem_search.raise_for_status()
                    assert any(item["id"] == mem_id for item in mem_search.json()["results"])
                else:
                    # Confirm API returns clean 429/503 JSON rather than 500 when Gemini is unavailable or out of quota
                    mem_err = await api.post("/api/v1/memory", headers=headers_a, json=mem_payload)
                    assert mem_err.status_code in (429, 503), f"Expected 429/503, got {mem_err.status_code}: {mem_err.text}"
                    # Insert memory directly under User A's JWT to verify RLS and pgvector RPC end-to-end
                    vec = "[" + ",".join(["0.01"] * 1536) + "]"
                    ins_mem = await sb_client.post(
                        f"{settings.supabase_url.rstrip('/')}/rest/v1/memory_items",
                        headers={"apikey": settings.supabase_anon_key, "Authorization": f"Bearer {user_a['token']}", "Content-Type": "application/json", "Prefer": "return=representation"},
                        json={
                            "workspace_id": ws_a,
                            "user_id": user_a["id"],
                            "memory_type": "project",
                            "title": "Verification Fact",
                            "content": "NEURALOS uses pgvector 1536-dimensional embeddings.",
                            "embedding": vec,
                            "source_type": "user",
                            "importance": 0.9,
                            "confidence": 1,
                            "is_approved": True,
                        },
                    )
                    ins_mem.raise_for_status()
                    mem_id = ins_mem.json()[0]["id"]
                    rpc_mem = await sb_client.post(
                        f"{settings.supabase_url.rstrip('/')}/rest/v1/rpc/search_memory_items",
                        headers={"apikey": settings.supabase_anon_key, "Authorization": f"Bearer {user_a['token']}", "Content-Type": "application/json"},
                        json={"p_workspace_id": ws_a, "p_query": vec, "p_match_count": 5},
                    )
                    rpc_mem.raise_for_status()
                    assert any(item["id"] == mem_id for item in rpc_mem.json())
                assert (await api.get(f"/api/v1/memory/{mem_id}", headers=headers_a)).status_code == 200
                assert (await api.delete(f"/api/v1/memory/{mem_id}", headers=headers_b)).status_code in (403, 404)

                # 5. Knowledge Storage upload + download + pgvector + isolation + delete cleanup
                upload = await api.post(
                    "/api/v1/documents",
                    headers=headers_a,
                    data={"workspace_id": ws_a},
                    files={"file": ("verify-guide.txt", b"NEURALOS Alpha Protocol code word is ORBIT-42.", "text/plain")},
                )
                upload.raise_for_status()
                doc_id = upload.json()["id"]
                assert (await api.get(f"/api/v1/documents/{doc_id}", headers=headers_b)).status_code in (403, 404)

                # Check storage object directly under User A vs User B JWT
                storage_path = f"{ws_a}/{doc_id}/verify-guide.txt"
                dl_a = await sb_client.get(
                    f"{settings.supabase_url.rstrip('/')}/storage/v1/object/workspace-documents/{storage_path}",
                    headers={"apikey": settings.supabase_anon_key, "Authorization": f"Bearer {user_a['token']}"},
                )
                assert dl_a.status_code == 200 and b"ORBIT-42" in dl_a.content
                dl_b = await sb_client.get(
                    f"{settings.supabase_url.rstrip('/')}/storage/v1/object/workspace-documents/{storage_path}",
                    headers={"apikey": settings.supabase_anon_key, "Authorization": f"Bearer {user_b['token']}"},
                )
                assert dl_b.status_code in (400, 401, 403, 404)

                if gemini_live:
                    for _ in range(15):
                        detail = (await api.get(f"/api/v1/documents/{doc_id}", headers=headers_a)).json()
                        if detail["document"]["processing_status"] == "ready":
                            break
                        await asyncio.sleep(1.0)
                    rag = await api.post("/api/v1/knowledge/query", headers=headers_a, json={"workspace_id": ws_a, "query": "What is the NEURALOS Alpha Protocol code word?"})
                    rag.raise_for_status()
                    assert rag.json()["evidence_found"] is True

                assert (await api.delete(f"/api/v1/documents/{doc_id}", headers=headers_a)).status_code == 204
                doc_id = None

                # 6. Execution Engine + calculator tool + events + live WebSocket stream
                tool_exec = await api.post(
                    "/api/v1/tools/calculator/execute",
                    headers=headers_a,
                    params={"workspace_id": ws_a},
                    json={"expression": "6 * 7"},
                )
                tool_exec.raise_for_status()
                exec_id = tool_exec.json()["id"]
                for _ in range(15):
                    ex = (await api.get(f"/api/v1/executions/{exec_id}?source=engine", headers=headers_a)).json()
                    if ex["status"] in ("completed", "failed", "cancelled", "timed_out"):
                        break
                    await asyncio.sleep(0.5)
                assert ex["status"] == "completed", f"Tool execution ended with {ex['status']}: {ex.get('error_message')}"
                events = (await api.get(f"/api/v1/executions/{exec_id}/events", headers=headers_a)).json()
                assert len(events) >= 2
                assert (await api.get(f"/api/v1/executions/{exec_id}?source=engine", headers=headers_b)).status_code in (403, 404)

                ticket = (await api.post(f"/api/v1/executions/{exec_id}/websocket-ticket", headers=headers_a)).json()["ticket"]
                with TestClient(app) as ws_client:
                    with ws_client.websocket_connect(f"/api/v1/ws/executions/{exec_id}?ticket={ticket}&after=0") as ws:
                        frames = [ws.receive_json() for _ in range(len(events) + 1)]
                        assert any(frame.get("event_type") == "execution.snapshot" for frame in frames)

                # 7. Analytics snapshot RPC + CSV export + cross-workspace denial
                snap = await api.get(
                    f"/api/v1/analytics/overview?workspace_id={ws_a}&start=2026-01-01T00:00:00Z&end=2027-01-01T00:00:00Z",
                    headers=headers_a,
                )
                snap.raise_for_status()
                assert snap.json()["overview"]["total_executions"] >= 1
                csv_resp = await api.get(
                    f"/api/v1/analytics/export/csv?workspace_id={ws_a}&start=2026-01-01T00:00:00Z&end=2027-01-01T00:00:00Z&dataset=executions",
                    headers=headers_a,
                )
                csv_resp.raise_for_status()
                assert "text/csv" in csv_resp.headers.get("content-type", "")
                assert (
                    await api.get(
                        f"/api/v1/analytics/overview?workspace_id={ws_a}&start=2026-01-01T00:00:00Z&end=2027-01-01T00:00:00Z",
                        headers=headers_b,
                    )
                ).status_code in (403, 404)

            _print_result(
                "RLS & Persisted E2E",
                "PASS",
                "Live Supabase Auth, RLS isolation, Conversations, AgentOS, Workflows, Memory+pgvector, Storage, Execution+WebSocket, and Analytics passed.",
            )
            return True
        except Exception as exc:
            _print_result("RLS & Persisted E2E", "FAIL", f"{type(exc).__name__}: {exc}")
            return False
        finally:
            if doc_id and user_a:
                try:
                    transport = httpx.ASGITransport(app=app)
                    async with httpx.AsyncClient(transport=transport, base_url="http://testserver", timeout=20.0) as api:
                        await api.delete(f"/api/v1/documents/{doc_id}", headers={"Authorization": f"Bearer {user_a['token']}"})
                except Exception:
                    pass
            for usr in (user_a, user_b):
                if usr and usr.get("id"):
                    await _cleanup_test_user(sb_client, settings, usr)


async def main() -> int:
    parser = argparse.ArgumentParser(description="Verify NEURALOS live Supabase, Gemini, schema, and RLS.")
    parser.add_argument("--run-rls-e2e", action="store_true", help="Create two disposable users and run live RLS/API checks.")
    args = parser.parse_args()

    settings = get_settings()
    auth_ok = await check_supabase_auth(settings)
    schema_ok = await check_supabase_schema(settings) if auth_ok else False
    gemini_ok = await check_gemini(settings)

    e2e_ok = True
    if args.run_rls_e2e:
        if auth_ok and schema_ok:
            e2e_ok = await run_rls_and_e2e_checks(settings, gemini_ok)
        else:
            _print_result("RLS & Persisted E2E", "BLOCKED", "Skipped because Supabase auth/schema checks did not pass.")
            e2e_ok = False

    return 0 if (auth_ok and schema_ok and e2e_ok) else 1


if __name__ == "__main__":
    raise SystemExit(asyncio.run(main()))
