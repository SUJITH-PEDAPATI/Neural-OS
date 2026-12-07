from datetime import datetime
import json
from typing import Any, Dict, List, Literal, Optional
from uuid import UUID

from pydantic import BaseModel, Field, constr, field_validator, model_validator

class WorkspaceOut(BaseModel):
    id: UUID
    name: str
    role: str


class ConversationCreate(BaseModel):
    title: constr(min_length=1, max_length=120) = "New conversation"
    workspace_id: Optional[UUID] = None

    @field_validator("title")
    @classmethod
    def clean_title(cls, value: str) -> str:
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("Title cannot be blank")
        return cleaned


class ConversationUpdate(BaseModel):
    title: constr(min_length=1, max_length=120)

    @field_validator("title")
    @classmethod
    def clean_title(cls, value: str) -> str:
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("Title cannot be blank")
        return cleaned


class ConversationOut(BaseModel):
    id: UUID
    workspace_id: UUID
    user_id: UUID
    title: str
    status: str
    metadata: Dict[str, Any] = Field(default_factory=dict)
    created_at: datetime
    updated_at: datetime


class MessageCreate(BaseModel):
    content: constr(min_length=1, max_length=20000)

    @field_validator("content")
    @classmethod
    def clean_content(cls, value: str) -> str:
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("Message content cannot be blank")
        return cleaned


class MessageOut(BaseModel):
    id: UUID
    conversation_id: UUID
    role: str
    content: str
    agent_id: Optional[UUID] = None
    metadata: Dict[str, Any] = Field(default_factory=dict)
    created_at: datetime


class MessagePairOut(BaseModel):
    user_message: MessageOut
    assistant_message: MessageOut


class TaskCreate(BaseModel):
    objective: constr(min_length=1, max_length=20000)
    conversation_id: Optional[UUID] = None
    workspace_id: Optional[UUID] = None
    priority: str = "normal"

    @field_validator("objective")
    @classmethod
    def clean_objective(cls, value: str) -> str:
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("Task objective cannot be blank")
        return cleaned


class TaskOut(BaseModel):
    id: UUID
    workspace_id: UUID
    conversation_id: Optional[UUID] = None
    created_by: UUID
    objective: str
    plan: Dict[str, Any] = Field(default_factory=dict)
    status: str
    priority: str
    result: Optional[Dict[str, Any]] = None
    error_message: Optional[str] = None
    started_at: Optional[datetime] = None
    completed_at: Optional[datetime] = None
    created_at: datetime
    updated_at: datetime


class DashboardOut(BaseModel):
    workspace_id: UUID
    conversation_count: int
    active_task_count: int
    completed_task_count: int
    available_agent_count: int
    recent_conversations: List[ConversationOut]
    recent_tasks: List[TaskOut]
    token_usage: Optional[int] = None


class AgentCreate(BaseModel):
    workspace_id: Optional[UUID] = None
    name: constr(min_length=1, max_length=80)
    description: constr(max_length=500) = ""
    role: constr(min_length=1, max_length=120)
    system_prompt: constr(min_length=1, max_length=20000)
    model: constr(min_length=1, max_length=100) = "gemini-3.5-flash-lite"
    temperature: float = Field(default=0.2, ge=0, le=2)
    max_output_tokens: int = Field(default=1200, ge=64, le=8192)
    allowed_tools: List[str] = Field(default_factory=list, max_length=10)
    is_active: bool = True
    icon: constr(max_length=40) = "Bot"

    @field_validator("name", "role", "system_prompt")
    @classmethod
    def clean_required(cls, value: str) -> str:
        if not value.strip(): raise ValueError("This field cannot be blank")
        return value.strip()

    @field_validator("allowed_tools")
    @classmethod
    def unique_tools(cls, value: List[str]) -> List[str]:
        if len(set(value)) != len(value): raise ValueError("Tool permissions cannot contain duplicates")
        return value


class AgentUpdate(BaseModel):
    name: Optional[constr(min_length=1, max_length=80)] = None
    description: Optional[constr(max_length=500)] = None
    role: Optional[constr(min_length=1, max_length=120)] = None
    system_prompt: Optional[constr(min_length=1, max_length=20000)] = None
    model: Optional[constr(min_length=1, max_length=100)] = None
    temperature: Optional[float] = Field(default=None, ge=0, le=2)
    max_output_tokens: Optional[int] = Field(default=None, ge=64, le=8192)
    allowed_tools: Optional[List[str]] = Field(default=None, max_length=10)
    is_active: Optional[bool] = None
    icon: Optional[constr(max_length=40)] = None

    @field_validator("allowed_tools")
    @classmethod
    def unique_updated_tools(cls, value: Optional[List[str]]) -> Optional[List[str]]:
        if value is not None and len(set(value)) != len(value):
            raise ValueError("Tool permissions cannot contain duplicates")
        return value


class AgentOut(BaseModel):
    id: UUID
    workspace_id: UUID
    name: str
    description: Optional[str] = ""
    role: str
    system_prompt: str
    model: str
    temperature: float
    max_output_tokens: int
    allowed_tools: List[str]
    is_active: bool
    is_builtin: bool
    icon: str
    executions_count: int = 0
    last_executed_at: Optional[datetime] = None
    created_at: datetime
    updated_at: datetime


class AgentExecute(BaseModel):
    input: constr(min_length=1, max_length=20000)
    conversation_id: Optional[UUID] = None
    task_id: Optional[UUID] = None
    context: Optional[constr(max_length=20000)] = None
    configuration: Optional[Dict[str, Any]] = None

    @field_validator("input")
    @classmethod
    def clean_input(cls, value: str) -> str:
        if not value.strip(): raise ValueError("Input cannot be blank")
        return value.strip()


class ExecutionOut(BaseModel):
    id: UUID
    agent_id: Optional[UUID] = None
    agent_name: str = "Deleted agent"
    workspace_id: UUID
    user_id: UUID
    conversation_id: Optional[UUID] = None
    task_id: Optional[UUID] = None
    input: str
    context: Optional[str] = None
    output: Optional[str] = None
    status: str
    error_message: Optional[str] = None
    model: Optional[str] = None
    input_tokens: Optional[int] = None
    output_tokens: Optional[int] = None
    latency_ms: Optional[int] = None
    started_at: Optional[datetime] = None
    completed_at: Optional[datetime] = None
    created_at: datetime


class AgentOverviewOut(BaseModel):
    workspace_id: UUID
    total_agents: int
    active_agents: int
    inactive_agents: int
    executing_agents: int
    successful_executions: int
    failed_executions: int
    recent_activity: List[ExecutionOut]


class EngineExecutionCreate(BaseModel):
    workspace_id: UUID
    execution_type: Literal["chat", "agent", "intelligence", "workflow", "tool"]
    objective: Optional[constr(min_length=1, max_length=12000)] = None
    input: Optional[constr(min_length=1, max_length=20000)] = None
    agent_id: Optional[UUID] = None
    workflow_id: Optional[UUID] = None
    conversation_id: Optional[UUID] = None
    task_id: Optional[UUID] = None
    input_data: Dict[str, Any] = Field(default_factory=dict)
    tool_id: Optional[constr(min_length=1, max_length=80)] = None
    tool_input: Dict[str, Any] = Field(default_factory=dict)
    idempotency_key: Optional[constr(min_length=1, max_length=128)] = None
    timeout_seconds: Optional[int] = Field(default=None, ge=1, le=3600)
    max_retries: int = Field(default=0, ge=0, le=5)

    @model_validator(mode="after")
    def validate_target(self):
        required = {"agent": self.agent_id, "workflow": self.workflow_id, "tool": self.tool_id}
        if self.execution_type in required and not required[self.execution_type]:
            raise ValueError(f"{self.execution_type} executions require a matching target.")
        if self.execution_type in {"chat", "intelligence"} and not (self.objective and self.objective.strip()):
            raise ValueError(f"{self.execution_type} executions require an objective.")
        if self.execution_type == "agent" and not (self.input and self.input.strip()):
            raise ValueError("agent executions require input.")
        if self.execution_type == "intelligence" and self.task_id is not None:
            raise ValueError("Intelligence executions create their own tracked task.")
        if len(json.dumps(self.input_data, default=str)) > 32000 or len(json.dumps(self.tool_input, default=str)) > 32000:
            raise ValueError("Execution inputs must not exceed 32 KB.")
        return self


class EngineExecutionOut(BaseModel):
    id: UUID
    workspace_id: UUID
    user_id: UUID
    execution_type: str
    task_id: Optional[UUID] = None
    agent_execution_id: Optional[UUID] = None
    workflow_run_id: Optional[UUID] = None
    status: str
    request: Dict[str, Any] = Field(default_factory=dict)
    result: Optional[Dict[str, Any]] = None
    error_message: Optional[str] = None
    cancellation_reason: Optional[str] = None
    retry_count: int = 0
    max_retries: int = 0
    timeout_seconds: int = 600
    started_at: Optional[datetime] = None
    completed_at: Optional[datetime] = None
    duration_ms: Optional[int] = None
    created_at: datetime
    updated_at: datetime


class ExecutionCancel(BaseModel):
    reason: constr(min_length=1, max_length=500) = "Cancelled by user."


class ApprovalCreate(BaseModel):
    execution_id: UUID
    action: constr(min_length=1, max_length=100)
    description: constr(min_length=1, max_length=2000)
    requested_by: constr(min_length=1, max_length=120)
    input_summary: constr(max_length=2000) = ""
    risk_level: Literal["low", "medium", "high", "critical"] = "medium"
    expires_in_seconds: int = Field(default=86400, ge=60, le=604800)


class ApprovalDecision(BaseModel):
    reason: constr(max_length=1000) = ""


class WorkflowNode(BaseModel):
    id: constr(min_length=1, max_length=100)
    type: constr(min_length=1, max_length=30)
    position: Dict[str, float]
    config: Dict[str, Any] = Field(default_factory=dict)
    label: constr(max_length=120) = ""


class WorkflowEdge(BaseModel):
    id: constr(min_length=1, max_length=120)
    source: constr(min_length=1, max_length=100)
    target: constr(min_length=1, max_length=100)
    sourceHandle: Optional[str] = None
    targetHandle: Optional[str] = None


class WorkflowGraph(BaseModel):
    nodes: List[WorkflowNode] = Field(default_factory=list, max_length=100)
    edges: List[WorkflowEdge] = Field(default_factory=list, max_length=200)


class WorkflowCreate(BaseModel):
    workspace_id: Optional[UUID] = None
    name: constr(min_length=1, max_length=120)
    description: constr(max_length=1000) = ""
    graph_data: WorkflowGraph
    status: str = "draft"


class WorkflowUpdate(BaseModel):
    name: Optional[constr(min_length=1, max_length=120)] = None
    description: Optional[constr(max_length=1000)] = None
    graph_data: Optional[WorkflowGraph] = None
    status: Optional[str] = None


class WorkflowOut(BaseModel):
    id: UUID
    workspace_id: UUID
    user_id: UUID
    name: str
    description: str
    graph_data: Dict[str, Any]
    status: str
    version: int
    created_at: datetime
    updated_at: datetime
    execution_count: int = 0
    last_executed_at: Optional[datetime] = None


class WorkflowValidate(BaseModel):
    workspace_id: Optional[UUID] = None
    graph_data: WorkflowGraph


class WorkflowRunCreate(BaseModel):
    input_data: Dict[str, Any] = Field(default_factory=dict)


class WorkflowRunOut(BaseModel):
    id: UUID
    workflow_id: UUID
    workspace_id: UUID
    user_id: UUID
    status: str
    input_data: Dict[str, Any] = Field(default_factory=dict)
    output_data: Optional[Dict[str, Any]] = None
    error_message: Optional[str] = None
    started_at: Optional[datetime] = None
    completed_at: Optional[datetime] = None
    duration_ms: Optional[int] = None
    created_at: datetime


class WorkflowStepOut(BaseModel):
    id: UUID
    workflow_run_id: UUID
    node_id: str
    node_type: str
    status: str
    input_data: Dict[str, Any] = Field(default_factory=dict)
    output_data: Optional[Any] = None
    error_message: Optional[str] = None
    attempt_number: int
    started_at: Optional[datetime] = None
    completed_at: Optional[datetime] = None
    duration_ms: Optional[int] = None
