from typing import Any, Dict, List, Optional, TypedDict


class IntelligenceState(TypedDict, total=False):
    task_id: str
    conversation_id: Optional[str]
    workspace_id: str
    user_id: str
    original_request: str
    task_type: str
    complexity: str
    execution_plan: Dict[str, Any]
    subtasks: List[Dict[str, Any]]
    subtask_records: Dict[str, str]
    agent_assignments: List[Dict[str, Any]]
    agent_results: Dict[str, Dict[str, Any]]
    execution_status: str
    current_stage: str
    evaluation_result: Dict[str, Any]
    retry_count: int
    final_response: str
    errors: List[str]
    messages: List[Dict[str, Any]]
    metadata: Dict[str, Any]
    cancellation_requested: bool
