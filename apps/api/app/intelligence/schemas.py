from typing import Any, Dict, List, Literal, Optional
from uuid import UUID

from pydantic import BaseModel, Field, StringConstraints, field_validator
from typing_extensions import Annotated


SubtaskKey = Annotated[str, StringConstraints(pattern=r"^[A-Za-z0-9_-]{1,80}$")]


class IntentResult(BaseModel):
    task_type: Literal["research", "analysis", "writing", "coding", "planning", "general"]
    complexity: Literal["simple", "complex"]
    is_complex: bool
    rationale: str = Field(default="", max_length=500)


class SubtaskSpec(BaseModel):
    subtask_id: SubtaskKey
    description: str = Field(min_length=1, max_length=4000)
    assigned_agent_id: UUID
    input_requirements: str = Field(default="", max_length=1200)
    expected_output: str = Field(default="", max_length=1200)
    dependencies: List[SubtaskKey] = Field(default_factory=list, max_length=8)
    priority: int = Field(default=3, ge=1, le=5)
    completion_criteria: List[str] = Field(default_factory=list, max_length=8)


class ExecutionPlan(BaseModel):
    subtasks: List[SubtaskSpec] = Field(min_length=1, max_length=12)


class EvaluationResult(BaseModel):
    score: float = Field(ge=0, le=1)
    passed: bool
    issues: List[str] = Field(default_factory=list, max_length=8)
    feedback: List[str] = Field(default_factory=list, max_length=8)
    missing_requirements: List[str] = Field(default_factory=list, max_length=8)
    failed_subtask_ids: List[SubtaskKey] = Field(default_factory=list, max_length=8)


class IntelligenceExecuteRequest(BaseModel):
    objective: str = Field(min_length=1, max_length=20000)
    workspace_id: Optional[UUID] = None
    conversation_id: Optional[UUID] = None
    priority: Literal["low", "normal", "high"] = "normal"

    @field_validator("objective")
    @classmethod
    def clean_objective(cls, value: str) -> str:
        cleaned = value.strip()
        if not cleaned: raise ValueError("Task objective cannot be blank")
        return cleaned


class StructuredAgentMessage(BaseModel):
    task_id: UUID
    sender_agent_id: Optional[UUID] = None
    receiver_agent_id: Optional[UUID] = None
    message_type: Literal["task_assignment", "task_started", "progress_update", "task_completed", "task_failed", "clarification", "review_feedback", "delegation_result"]
    content: str = Field(max_length=8000)
    structured_payload: Dict[str, Any] = Field(default_factory=dict)
    correlation_id: str = Field(min_length=1, max_length=80)
