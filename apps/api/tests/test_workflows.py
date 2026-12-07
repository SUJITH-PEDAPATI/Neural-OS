import asyncio
from datetime import datetime, timezone
from uuid import uuid4

import pytest

from app.services.workflows import WorkflowExecutor, evaluate_condition, resolve_mapping, validate_graph, validate_start_input
from app.services.ai import AIServiceError
from fastapi.testclient import TestClient
from app.main import app
from app.api.v1.dependencies import get_ai_provider, get_repository
from app.core.auth import AuthenticatedUser, get_current_user

NOW = datetime.now(timezone.utc).isoformat()
WORKSPACE = "90ef9c8c-8322-4c84-8b86-d5325c54f123"


def graph():
    return {"nodes": [
        {"id":"s","type":"start","position":{"x":0,"y":0},"label":"Start","config":{}},
        {"id":"a","type":"agent","position":{"x":1,"y":0},"label":"Agent","config":{"agent_id":"agent-1","input_mapping":"{{input}}","output_variable":"result","timeout_seconds":60,"retries":0}},
        {"id":"c","type":"condition","position":{"x":2,"y":0},"label":"Condition","config":{"input_variable":"result","operator":"contains","comparison_value":"Agent result"}},
        {"id":"e1","type":"end","position":{"x":3,"y":-1},"label":"True end","config":{"output_mapping":"{{result}}"}},
        {"id":"e2","type":"end","position":{"x":3,"y":1},"label":"False end","config":{"output_mapping":"{{input}}"}},
    ], "edges": [
        {"id":"1","source":"s","target":"a"},{"id":"2","source":"a","target":"c"},
        {"id":"3","source":"c","target":"e1","sourceHandle":"true"},{"id":"4","source":"c","target":"e2","sourceHandle":"false"},
    ]}


def test_graph_validates_agent_and_condition_paths():
    assert validate_graph(graph(), {"agent-1"}) == []
    assert validate_graph(graph(), set())[0]["node_id"] == "a"


@pytest.mark.parametrize("mutation,needle", [
    (lambda g: g["nodes"].pop(0), "exactly one start"),
    (lambda g: [g["nodes"].pop() for _ in range(2)], "at least one end"),
    (lambda g: g["edges"].append({"id":"bad","source":"missing","target":"s"}), "missing node"),
    (lambda g: g["edges"].append({"id":"cycle","source":"e1","target":"s"}), "cycle"),
    (lambda g: g["nodes"].append({"id":"orphan","type":"agent","position":{"x":0,"y":0},"config":{"agent_id":"agent-1","output_variable":"other"}}), "unreachable"),
])
def test_graph_rejects_invalid_structures(mutation, needle):
    value = graph(); mutation(value)
    assert any(needle in error["message"] for error in validate_graph(value, {"agent-1"}))


def test_safe_mapping_and_deterministic_conditions():
    assert resolve_mapping("Hello {{input}} / {{result}}", {"input":"world","result":{"ok":True}}) == 'Hello world / {"ok": true}'
    with pytest.raises(ValueError): resolve_mapping("{{missing}}", {})
    assert evaluate_condition("42", "greater_than", 10)
    assert evaluate_condition("robotics", "contains", "bot")
    assert evaluate_condition("", "is_empty")
    assert not evaluate_condition("x", "is_empty")


def test_variable_order_and_start_schema_are_validated():
    value={"nodes":[
        {"id":"s","type":"start","position":{"x":0,"y":0},"config":{"input_schema":{"required":["topic"],"properties":{"topic":{"type":"string"}}}}},
        {"id":"a","type":"agent","position":{"x":1,"y":0},"config":{"agent_id":"agent-1","input_mapping":"{{later}}","output_variable":"first"}},
        {"id":"b","type":"agent","position":{"x":2,"y":0},"config":{"agent_id":"agent-1","input_mapping":"{{input}}","output_variable":"later"}},
        {"id":"e","type":"end","position":{"x":3,"y":0},"config":{"output_mapping":"{{later}}"}},
    ],"edges":[{"id":"1","source":"s","target":"a"},{"id":"2","source":"a","target":"b"},{"id":"3","source":"b","target":"e"}]}
    assert any("not available before" in item["message"] for item in validate_graph(value,{"agent-1"}))
    assert any("Required input 'topic'" in item["message"] for item in validate_start_input(value,{}))
    assert any("must be of type string" in item["message"] for item in validate_start_input(value,{"topic":42}))


class FakeRepository:
    def __init__(self): self.steps = {}; self.runs = {}; self.workflows = {}; self.user=AuthenticatedUser("b4f91cda-cfca-4c90-9d45-e8dbca112011","user@example.test","test");self.workspace={"id":WORKSPACE,"name":"Test","role":"owner"};self.agent = {"id":"agent-1","workspace_id":WORKSPACE,"name":"Test","system_prompt":"test","model_name":"gemini-3.5-flash-lite","temperature":.2,"max_output_tokens":100,"is_active":True}
    async def resolve_workspace(self, workspace_id=None): return self.workspace
    async def list_agents(self, workspace): return [self.agent]
    async def create_workflow(self, workspace, values):
        row={"id":str(uuid4()),"workspace_id":workspace,"user_id":"b4f91cda-cfca-4c90-9d45-e8dbca112011","created_at":NOW,"updated_at":NOW,"version":1,**values};self.workflows[row["id"]]=row;return row
    async def list_workflows(self, workspace): return list(self.workflows.values())
    async def get_workflow(self, workflow_id): return self.workflows[str(workflow_id)]
    async def update_workflow(self, workflow_id, values): self.workflows[str(workflow_id)].update(values);return self.workflows[str(workflow_id)]
    async def delete_workflow(self, workflow_id): self.workflows.pop(str(workflow_id))
    async def create_workflow_run(self, values):
        row={"id":str(uuid4()),"created_at":NOW,**values};self.runs[row["id"]]=row;return row
    async def get_workflow_run(self, run_id): return self.runs[str(run_id)]
    async def list_workflow_runs(self, workflow_id, limit=100): return [row for row in self.runs.values() if row["workflow_id"]==str(workflow_id)][:limit]
    async def list_workflow_steps(self, run_id): return [row for row in self.steps.values() if row["workflow_run_id"]==str(run_id)]
    async def count(self, table, filters): return len([row for row in self.runs.values() if all(row.get(key)==value.removeprefix("eq.") for key,value in filters.items())])
    async def list_workspace_workflow_runs(self, workspace_id, limit=20): return list(self.runs.values())[:limit]
    async def update_workflow_run(self, run_id, values): self.runs[str(run_id)].update(values);return self.runs[str(run_id)]
    async def create_workflow_step(self, values):
        row={"id":str(uuid4()),"created_at":NOW,**values};self.steps[row["id"]]=row;return row
    async def update_workflow_step(self, step_id, values): self.steps[str(step_id)].update(values);return self.steps[str(step_id)]
    async def create_execution(self, values): return {"id":str(uuid4()),"created_at":NOW,**values}
    async def update_execution(self, run_id, values): return {"id":str(run_id),**values}
    async def recent_messages(self, *_args): return []


class FakeProvider:
    async def generate_agent(self, *args): return {"content":"Agent result","model":"gemini-3.5-flash-lite","input_tokens":5,"output_tokens":3}


class RecoveringProvider:
    def __init__(self): self.calls=0
    async def generate_agent(self, *args):
        self.calls+=1
        if self.calls==1: raise AIServiceError("Temporary provider issue",502,"provider_error")
        return {"content":"Agent result","model":"gemini-3.5-flash-lite"}


class FailureProvider:
    async def generate_agent(self, *args): raise AIServiceError("Provider unavailable",502,"provider_error")


def test_workflow_crud_validation_and_duplicate_routes():
    repository=FakeRepository()
    app.dependency_overrides[get_repository]=lambda:repository
    app.dependency_overrides[get_current_user]=lambda:repository.user
    app.dependency_overrides[get_ai_provider]=lambda:FakeProvider()
    client=TestClient(app)
    try:
        payload={"workspace_id":WORKSPACE,"name":"Research flow","description":"A test","graph_data":graph()}
        created=client.post("/api/v1/workflows",json=payload)
        assert created.status_code==201, created.text
        workflow=created.json();workflow_id=workflow["id"]
        assert client.get(f"/api/v1/workflows?workspace_id={WORKSPACE}").json()[0]["name"]=="Research flow"
        assert client.get(f"/api/v1/workflows/{workflow_id}").status_code==200
        changed=client.patch(f"/api/v1/workflows/{workflow_id}",json={"name":"Updated flow","graph_data":graph()})
        assert changed.status_code==200 and changed.json()["name"]=="Updated flow" and len(changed.json()["graph_data"]["nodes"])==5
        assert client.post(f"/api/v1/workflows/{workflow_id}/validate").json()=={"valid":True,"errors":[]}
        launched=client.post(f"/api/v1/workflows/{workflow_id}/runs",json={"input_data":{"input":"research"}})
        assert launched.status_code==202 and launched.json()["status"]=="queued"
        assert repository.runs[launched.json()["id"]]["status"]=="completed"
        assert client.get(f"/api/v1/workflow-runs/{launched.json()['id']}/steps").status_code==200
        duplicate=client.post(f"/api/v1/workflows/{workflow_id}/duplicate")
        assert duplicate.status_code==201 and duplicate.json()["status"]=="draft"
        invalid=client.post("/api/v1/workflows/validate",json={"workspace_id":WORKSPACE,"graph_data":{"nodes":[],"edges":[]}})
        assert not invalid.json()["valid"]
        assert client.delete(f"/api/v1/workflows/{workflow_id}").status_code==204
        assert client.delete(f"/api/v1/workflows/{duplicate.json()['id']}").status_code==204
    finally: app.dependency_overrides.clear()


def test_sequential_agent_condition_execution_is_persisted():
    repository=FakeRepository(); workflow={"id":str(uuid4()),"workspace_id":WORKSPACE,"graph_data":graph()}
    result=asyncio.run(WorkflowExecutor(repository,FakeProvider()).execute(workflow,repository.user.id,{"input":"research"}))
    assert result["status"] == "completed"
    assert result["output_data"]["output"] == "Agent result"
    assert repository.runs[result["id"]]["status"] == "completed"
    assert len(repository.steps) == 4
    assert [step["status"] for step in repository.steps.values()] == ["completed"]*4


def test_agent_node_retries_once_and_persists_each_attempt():
    repository=FakeRepository(); value=graph(); value["nodes"][1]["config"]["retries"]=1
    workflow={"id":str(uuid4()),"workspace_id":WORKSPACE,"graph_data":value}
    result=asyncio.run(WorkflowExecutor(repository,RecoveringProvider()).execute(workflow,repository.user.id,{"input":"research"}))
    attempts=[step for step in repository.steps.values() if step["node_id"]=="a"]
    assert result["status"]=="completed"
    assert [step["status"] for step in attempts]==["failed","completed"]
    assert [step["attempt_number"] for step in attempts]==[1,2]


def test_failed_agent_marks_workflow_and_step_failed():
    repository=FakeRepository();workflow={"id":str(uuid4()),"workspace_id":WORKSPACE,"graph_data":graph()}
    result=asyncio.run(WorkflowExecutor(repository,FailureProvider()).execute(workflow,repository.user.id,{"input":"research"}))
    assert result["status"]=="failed"
    assert repository.runs[result["id"]]["error_message"]=="Provider unavailable"
    failed=next(step for step in repository.steps.values() if step["status"]=="failed")
    assert failed["node_id"]=="a"
