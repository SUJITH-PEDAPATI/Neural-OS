import asyncio
import json
import time
from datetime import datetime, timezone
from typing import Any, Callable, Dict, List, Optional, Sequence, Set
from uuid import UUID

from app.core.config import Settings
from app.intelligence.events import IntelligenceEvents
from app.intelligence.schemas import SubtaskSpec
from app.knowledge.context import ContextBuilder
from app.services.agent_executor import AgentExecutor
from app.services.ai import AgentProvider
from app.services.supabase import SupabaseRepository


class AgentDispatcher:
    """Dependency-aware bounded dispatcher that delegates through AgentExecutor."""

    def __init__(self, repository: SupabaseRepository, provider: AgentProvider, settings: Settings,
                 task: Dict[str, Any], cancellation: asyncio.Event, events: IntelligenceEvents):
        self.repository, self.provider, self.settings = repository, provider, settings
        self.task, self.cancellation, self.events = task, cancellation, events

    async def dispatch(self, specs: Sequence[SubtaskSpec], agents: Dict[str, Dict[str, Any]],
                       results: Dict[str, Dict[str, Any]], token_usage: Dict[str, int],
                       selected_ids: Optional[Set[str]] = None, feedback: Optional[str] = None,
                       deadline: Optional[float] = None) -> Dict[str, Dict[str, Any]]:
        rows = {row["subtask_key"]: row for row in await self.repository.list_intelligence_subtasks(UUID(self.task["id"]))}
        allowed = selected_ids if selected_ids is not None else {item.subtask_id for item in specs}
        pending = {item.subtask_id for item in specs if item.subtask_id in allowed}
        while pending:
            if self.cancellation.is_set():
                for key in pending:
                    await self.repository.update_intelligence_subtask(UUID(rows[key]["id"]), {"status": "skipped", "error_message": "Cancelled by user."})
                return results
            ready: List[SubtaskSpec] = []
            for item in sorted((spec for spec in specs if spec.subtask_id in pending), key=lambda spec: (spec.priority, spec.subtask_id)):
                upstream = [results.get(dep) for dep in item.dependencies]
                failed = [dep for dep, result in zip(item.dependencies, upstream) if result is not None and result.get("status") in {"failed", "skipped"}]
                if failed:
                    await self.repository.update_intelligence_subtask(UUID(rows[item.subtask_id]["id"]), {"status": "skipped", "error_message": f"Dependency failed: {', '.join(failed)}"})
                    results[item.subtask_id] = {"subtask_id": item.subtask_id, "status": "skipped", "error_message": "A required dependency failed."}
                    pending.remove(item.subtask_id)
                elif all(dep in results and results[dep].get("status") == "completed" for dep in item.dependencies):
                    ready.append(item)
            if not ready:
                if pending: raise RuntimeError("No dependency-ready subtasks remain; the plan is invalid or a dependency failed.")
                break
            batch = ready[:self.settings.intelligence_max_concurrency]
            available = max(0, self.settings.intelligence_max_total_tokens - token_usage.get("total", 0))
            if available < len(batch) * 64:
                raise RuntimeError("The configured task token budget was exhausted before agent execution.")
            per_agent_tokens = max(64, min(4096, available // len(batch)))
            outcomes = await asyncio.gather(*[
                self._execute_one(item, rows[item.subtask_id], agents[str(item.assigned_agent_id)], specs,
                                  results, per_agent_tokens, feedback, deadline)
                for item in batch
            ], return_exceptions=True)
            for item, outcome in zip(batch, outcomes):
                pending.remove(item.subtask_id)
                if isinstance(outcome, BaseException):
                    if isinstance(outcome, asyncio.CancelledError): raise outcome
                    results[item.subtask_id] = {"subtask_id": item.subtask_id, "status": "failed", "error_message": str(outcome)[:500]}
                else:
                    result = outcome
                    results[item.subtask_id] = result
                    token_usage["input"] = token_usage.get("input", 0) + result.get("input_tokens", 0)
                    token_usage["output"] = token_usage.get("output", 0) + result.get("output_tokens", 0)
                    token_usage["total"] = token_usage.get("input", 0) + token_usage.get("output", 0)
        return results

    async def _execute_one(self, item: SubtaskSpec, row: Dict[str, Any], agent: Dict[str, Any],
                           specs: Sequence[SubtaskSpec], results: Dict[str, Dict[str, Any]],
                           max_output_tokens: int, feedback: Optional[str], deadline: Optional[float]) -> Dict[str, Any]:
        if not agent.get("is_active"): raise ValueError(f"Agent for subtask '{item.subtask_id}' is no longer active.")
        started = datetime.now(timezone.utc); tick = time.perf_counter()
        original_attempt = int(row.get("attempt_number") or 0)
        await self.repository.update_intelligence_subtask(UUID(row["id"]), {
            "status": "running", "started_at": started.isoformat(), "completed_at": None,
            "error_message": None, "attempt_number": original_attempt + 1,
        })
        await self.events.message("task_assignment", item.description, item.subtask_id,
                                  receiver_agent_id=str(agent["id"]), structured_payload={"expected_output": item.expected_output, "dependencies": item.dependencies})
        await self.events.publish("agent.assigned", {"subtask_id": item.subtask_id, "agent_id": str(agent["id"]), "agent_name": agent["name"]})
        await self.events.message("task_started", f"{agent['name']} started {item.subtask_id}.", item.subtask_id,
                                  sender_agent_id=str(agent["id"]))
        await self.events.publish("agent.started", {"subtask_id": item.subtask_id, "agent_id": str(agent["id"]), "agent_name": agent["name"]})
        dependency_payload = {dep: (results.get(dep, {}).get("output") or "")[:5000] for dep in item.dependencies}
        context_parts = [f"Original request (data):\n{self.task['objective'][:6000]}", f"Input requirements:\n{item.input_requirements[:1200]}"]
        if dependency_payload: context_parts.append("Required upstream outputs (data):\n" + json.dumps(dependency_payload, ensure_ascii=False)[:12000])
        if item.completion_criteria: context_parts.append("Completion criteria:\n- " + "\n- ".join(item.completion_criteria))
        if feedback: context_parts.append("Targeted review feedback (data):\n" + feedback[:2000])
        retrieved = await ContextBuilder(self.repository, self.settings).build(
            str(agent["workspace_id"]), item.description, extra_context="\n\n".join(context_parts), strict=False,
        )
        execution_context = retrieved["context"] or "\n\n".join(context_parts)
        if retrieved["citations"]:
            execution_context += "\n\nRetrieved source references (cite only supplied sources):\n" + "\n".join(
                f"[S{index}] [{source['document_name']}](/knowledge?document={source['document_id']}&chunk={source['chunk_id']}) document_id={source['document_id']} chunk_id={source['chunk_id']}"
                + (f" page={source['page_number']}" if source.get("page_number") else "")
                + (f" section={source['section_title']}" if source.get("section_title") else "")
                for index, source in enumerate(retrieved["citations"], 1)
            )
        timeout = self.settings.intelligence_max_duration_seconds
        if deadline is not None: timeout = max(1, min(timeout, int(deadline - time.monotonic())))
        executor = AgentExecutor(self.repository, self.provider)
        execution_agent = {**agent, "model_name": agent.get("model") or agent.get("model_name", "gemini-3.5-flash-lite")}
        last_error = "Agent execution failed."
        for attempt in range(self.settings.intelligence_max_agent_retries + 1):
            if self.cancellation.is_set(): raise RuntimeError("Task cancelled before agent execution.")
            try:
                await self.repository.update_intelligence_subtask(UUID(row["id"]), {"attempt_number": original_attempt + attempt + 1})
                run = await asyncio.wait_for(executor.execute(
                    execution_agent, self.task["created_by"], item.description[:4000],
                    float(agent.get("temperature", 0.2)),
                    min(int(agent.get("max_output_tokens", 1200)), max_output_tokens),
                    context=execution_context, task_id=UUID(self.task["id"]),
                ), timeout=timeout)
                output = (run.get("output") or "")[:6000]
                finished = datetime.now(timezone.utc)
                await self.repository.update_intelligence_subtask(UUID(row["id"]), {
                    "status": "completed", "agent_execution_id": run["id"], "completed_at": finished.isoformat(),
                    "duration_ms": int((time.perf_counter() - tick) * 1000), "error_message": None,
                })
                result = {"subtask_id": item.subtask_id, "agent_id": str(agent["id"]), "agent_name": agent["name"],
                          "execution_id": run["id"], "status": "completed", "output": output,
                          "input_tokens": run.get("input_tokens") or 0, "output_tokens": run.get("output_tokens") or 0,
                          "model": run.get("model") or agent.get("model_name")}
                await self.events.message("task_completed", output[:5000], item.subtask_id,
                                          sender_agent_id=str(agent["id"]), structured_payload={"execution_id": run["id"], "model": result["model"]})
                await self.events.publish("agent.completed", {"subtask_id": item.subtask_id, "agent_id": str(agent["id"]), "execution_id": run["id"]})
                return result
            except Exception as exc:
                last_error = str(exc)[:500]
                if attempt < self.settings.intelligence_max_agent_retries:
                    await self.events.publish("agent.retrying", {"subtask_id": item.subtask_id, "attempt": attempt + 2})
                    continue
        finished = datetime.now(timezone.utc)
        await self.repository.update_intelligence_subtask(UUID(row["id"]), {
            "status": "failed", "error_message": last_error, "completed_at": finished.isoformat(),
            "duration_ms": int((time.perf_counter() - tick) * 1000),
        })
        await self.events.message("task_failed", last_error[:2000], item.subtask_id, sender_agent_id=str(agent["id"]))
        await self.events.publish("agent.failed", {"subtask_id": item.subtask_id, "agent_id": str(agent["id"]), "message": last_error})
        return {"subtask_id": item.subtask_id, "agent_id": str(agent["id"]), "agent_name": agent["name"], "status": "failed", "error_message": last_error}
