import asyncio
from uuid import uuid4

import pytest

from app.core.config import Settings
from app.intelligence.dispatcher import AgentDispatcher
from app.intelligence.planning import Planner, validate_plan
from app.intelligence.schemas import ExecutionPlan
from app.intelligence.orchestrator import IntelligenceOrchestrator


def settings(**overrides):
    return Settings(_env_file=None, **overrides)


def test_simple_planner_selects_relevant_agent_and_plan_validation_rejects_cycle():
    agent_id = uuid4()
    agents = [{"id": str(agent_id), "name": "Researcher", "role": "Research", "is_active": True}]
    plan = Planner(None, settings()).simple_plan("research", agents, "Find context")
    assert plan.subtasks[0].assigned_agent_id == agent_id
    assert len(plan.subtasks) == 1

    invalid = ExecutionPlan(subtasks=[
        {"subtask_id": "first", "description": "First", "assigned_agent_id": agent_id, "dependencies": ["second"]},
        {"subtask_id": "second", "description": "Second", "assigned_agent_id": agent_id, "dependencies": ["first"]},
    ])
    with pytest.raises(ValueError, match="cycle"):
        validate_plan(invalid, agents, settings(), False)


def test_plan_validation_rejects_inaccessible_agent():
    plan = ExecutionPlan(subtasks=[{"subtask_id": "one", "description": "Do it", "assigned_agent_id": uuid4()}])
    with pytest.raises(ValueError, match="inactive or inaccessible"):
        validate_plan(plan, [], settings(), False)


def test_dispatcher_runs_independent_subtasks_with_bounded_concurrency_and_waits_for_dependencies(monkeypatch):
    task_id = uuid4()
    agent_a, agent_b = str(uuid4()), str(uuid4())
    specs = [
        {"subtask_id": "a", "description": "A", "assigned_agent_id": agent_a, "dependencies": [], "priority": 1},
        {"subtask_id": "b", "description": "B", "assigned_agent_id": agent_b, "dependencies": [], "priority": 1},
        {"subtask_id": "c", "description": "C", "assigned_agent_id": agent_a, "dependencies": ["a"], "priority": 2},
    ]
    class Repository:
        rows = {key: {"id": str(uuid4()), "subtask_key": key, "attempt_number": 0} for key in ("a", "b", "c")}
        updates = []
        async def list_intelligence_subtasks(self, _task): return list(self.rows.values())
        async def update_intelligence_subtask(self, row_id, values):
            self.updates.append((row_id, values))
            return values
    class Events:
        async def publish(self, *_args, **_kwargs): pass
        async def message(self, *_args, **_kwargs): pass

    active = 0
    maximum = 0
    completed = set()
    starts = []
    class Executor:
        def __init__(self, *_args): pass
        async def execute(self, agent, _user, text, *_args, context=None, **_kwargs):
            nonlocal active, maximum
            key = text.lower()
            if key == "c": assert "a" in completed
            starts.append(key); active += 1; maximum = max(maximum, active)
            await asyncio.sleep(0.01)
            active -= 1; completed.add(key)
            return {"id": str(uuid4()), "output": f"done {key}", "model": agent["model_name"], "input_tokens": 4, "output_tokens": 5}
    monkeypatch.setattr("app.intelligence.dispatcher.AgentExecutor", Executor)
    repo = Repository()
    task = {"id": str(task_id), "created_by": str(uuid4()), "objective": "Do work"}
    agent_map = {agent_a: {"id": agent_a, "name": "A", "workspace_id": str(uuid4()), "model": "model-a", "is_active": True}, agent_b: {"id": agent_b, "name": "B", "workspace_id": str(uuid4()), "model": "model-b", "is_active": True}}
    dispatcher = AgentDispatcher(repo, None, settings(intelligence_max_concurrency=2, intelligence_max_agent_retries=0), task, asyncio.Event(), Events())
    async def execute():
        return await dispatcher.dispatch([__import__("app.intelligence.schemas", fromlist=["SubtaskSpec"]).SubtaskSpec.model_validate(spec) for spec in specs], agent_map, {}, {"input": 0, "output": 0, "total": 0})
    results = asyncio.run(execute())
    assert set(starts[:2]) == {"a", "b"}
    assert maximum == 2
    assert starts[2] == "c"
    assert all(result["status"] == "completed" for result in results.values())


def test_simple_intelligence_graph_executes_one_agent_and_persists_synthesis(monkeypatch):
    user_id, workspace_id, agent_id, task_id = (str(uuid4()) for _ in range(4))
    class Repository:
        task = {"id": task_id, "workspace_id": workspace_id, "created_by": user_id, "conversation_id": None, "objective": "Answer simply", "status": "queued", "plan": {}}
        subtasks = []
        async def get_task(self, _task_id): return self.task
        async def update_task(self, _task_id, values): self.task.update(values); return self.task
        async def list_agents(self, _workspace): return [{"id": agent_id, "workspace_id": workspace_id, "name": "General", "role": "Generalist", "model": "custom-model", "is_active": True, "system_prompt": "Answer clearly."}]
        async def create_intelligence_subtasks(self, rows):
            self.subtasks = [{"id": str(uuid4()), **row} for row in rows]; return self.subtasks
        async def list_intelligence_subtasks(self, _task): return self.subtasks
        async def update_intelligence_subtask(self, row_id, values):
            row = next(item for item in self.subtasks if item["id"] == str(row_id)); row.update(values); return row
        async def create_intelligence_event(self, row): return row
        async def create_intelligence_message(self, row): return row
    class Provider:
        async def generate_agent(self, *_args): return {"content": '{"task_type":"general","complexity":"simple","is_complex":false,"rationale":"One answer is enough."}', "model": "test", "input_tokens": 5, "output_tokens": 4}
    class Executor:
        def __init__(self, *_args): pass
        async def execute(self, agent, _user, _text, *_args, **_kwargs):
            assert agent["model_name"] == "custom-model"
            return {"id": str(uuid4()), "output": "A grounded direct answer.", "model": "custom-model", "input_tokens": 7, "output_tokens": 6}
    monkeypatch.setattr("app.intelligence.dispatcher.AgentExecutor", Executor)
    repository = Repository()
    task = repository.task
    asyncio.run(IntelligenceOrchestrator(repository, Provider(), settings()).run(task))
    assert repository.task["status"] == "completed", repository.task.get("error_message")
    assert repository.task["result"]["final_response"] == "A grounded direct answer."
    assert repository.task["plan"]["subtasks"][0]["subtask_id"] == "answer"
    assert repository.subtasks[0]["status"] == "completed"


def test_complex_graph_evaluates_reworks_only_flagged_subtask_then_synthesizes(monkeypatch):
    user_id, workspace_id, task_id = (str(uuid4()) for _ in range(3))
    agent_ids = [str(uuid4()), str(uuid4())]
    class Repository:
        task = {"id": task_id, "workspace_id": workspace_id, "created_by": user_id, "conversation_id": None, "objective": "Research and summarize", "status": "queued", "plan": {}}
        subtasks = []
        async def get_task(self, _task): return self.task
        async def update_task(self, _task, values): self.task.update(values); return self.task
        async def list_agents(self, _workspace): return [{"id": key, "workspace_id": workspace_id, "name": f"Specialist {i}", "role": "Specialist", "model": "model-x", "is_active": True, "system_prompt": "Do assigned task."} for i, key in enumerate(agent_ids)]
        async def create_intelligence_subtasks(self, rows):
            self.subtasks = [{"id": str(uuid4()), **row} for row in rows]; return self.subtasks
        async def list_intelligence_subtasks(self, _task): return self.subtasks
        async def update_intelligence_subtask(self, row_id, values):
            row = next(item for item in self.subtasks if item["id"] == str(row_id)); row.update(values); return row
        async def create_intelligence_event(self, row): return row
        async def create_intelligence_message(self, row): return row
    class Provider:
        eval_calls = 0
        async def generate_agent(self, system, *_args):
            if system.startswith("Classify"):
                content = '{"task_type":"research","complexity":"complex","is_complex":true,"rationale":"Two specialties add value."}'
            elif system.startswith("You are a bounded planning"):
                content = '{"subtasks":[' + ",".join([
                    '{"subtask_id":"a","description":"Research topic","assigned_agent_id":"' + agent_ids[0] + '","dependencies":[],"priority":1}',
                    '{"subtask_id":"b","description":"Analyze findings","assigned_agent_id":"' + agent_ids[1] + '","dependencies":[],"priority":1}',
                ]) + ']}'
            elif system.startswith("You are a quality evaluator"):
                self.eval_calls += 1
                content = '{"score":0.4,"passed":false,"issues":["Incomplete"],"feedback":["Add missing details"],"missing_requirements":[],"failed_subtask_ids":["a"]}' if self.eval_calls == 1 else '{"score":0.9,"passed":true,"issues":[],"feedback":[],"missing_requirements":[],"failed_subtask_ids":[]}'
            else:
                content = "Combined report based on specialist outputs."
            return {"content": content, "model": "test-model", "input_tokens": 6, "output_tokens": 5}
    class Executor:
        calls = []
        def __init__(self, *_args): pass
        async def execute(self, agent, _user, text, *_args, **_kwargs):
            self.calls.append(text)
            return {"id": str(uuid4()), "output": f"Output for {text}", "model": agent["model_name"], "input_tokens": 8, "output_tokens": 6}
    monkeypatch.setattr("app.intelligence.dispatcher.AgentExecutor", Executor)
    repository, provider = Repository(), Provider()
    asyncio.run(IntelligenceOrchestrator(repository, provider, settings()).run(repository.task))
    assert repository.task["status"] == "completed"
    assert repository.task["result"]["retry_count"] == 1
    assert provider.eval_calls == 2
    assert len(Executor.calls) == 3  # two initial assignments, one targeted rework
    assert repository.task["result"]["final_response"] == "Combined report based on specialist outputs."
