"""Safe validation and bounded sequential execution for Workflow Studio."""
import asyncio
import re
import time
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional, Set
from uuid import UUID

from fastapi import HTTPException

from app.services.agent_executor import AgentExecutor
from app.services.ai import AgentProvider
from app.services.supabase import SupabaseRepository

NODE_TYPES = {"start", "agent", "condition", "end"}
VARIABLE = re.compile(r"\{\{\s*([A-Za-z_][A-Za-z0-9_]*)\s*\}\}")
OPERATORS = {"equals", "not_equals", "contains", "greater_than", "less_than", "is_empty", "is_not_empty"}


def _error(message: str, node_id: Optional[str] = None, edge_id: Optional[str] = None) -> Dict[str, Any]:
    result: Dict[str, Any] = {"message": message}
    if node_id: result["node_id"] = node_id
    if edge_id: result["edge_id"] = edge_id
    return result


def validate_graph(graph: Dict[str, Any], agent_ids: Optional[Set[str]] = None) -> List[Dict[str, Any]]:
    errors: List[Dict[str, Any]] = []
    nodes = graph.get("nodes") if isinstance(graph, dict) else None
    edges = graph.get("edges") if isinstance(graph, dict) else None
    if not isinstance(nodes, list) or not isinstance(edges, list): return [_error("Graph must contain nodes and edges arrays.")]
    by_id: Dict[str, Dict[str, Any]] = {}
    for node in nodes:
        if not isinstance(node, dict) or not isinstance(node.get("id"), str):
            errors.append(_error("Every node needs a string id.")); continue
        nid = node["id"]
        if nid in by_id: errors.append(_error("Node ids must be unique.", nid)); continue
        by_id[nid] = node
        if node.get("type") not in NODE_TYPES: errors.append(_error("Unsupported node type.", nid)); continue
        if not isinstance(node.get("position"), dict) or not all(isinstance(node["position"].get(k), (int, float)) for k in ("x", "y")):
            errors.append(_error("Node position must include numeric x and y values.", nid))
        if not isinstance(node.get("config", {}), dict): errors.append(_error("Node config must be an object.", nid))
        config = node.get("config") or {}
        if node["type"] == "agent":
            if not config.get("agent_id"): errors.append(_error("Select an agent.", nid))
            elif agent_ids is not None and str(config.get("agent_id")) not in agent_ids: errors.append(_error("Agent is unavailable in this workspace.", nid))
            if not isinstance(config.get("input_mapping", "{{input}}"), str): errors.append(_error("Agent input mapping must be text.", nid))
            if not isinstance(config.get("instructions_override", ""), str) or len(config.get("instructions_override", "")) > 20000: errors.append(_error("Instructions override must be text up to 20,000 characters.", nid))
            if not re.fullmatch(r"[A-Za-z_][A-Za-z0-9_]*", str(config.get("output_variable", "result"))): errors.append(_error("Output variable must be a valid identifier.", nid))
            retries = config.get("retries", 0)
            timeout = config.get("timeout_seconds", 60)
            if not isinstance(retries, int) or not 0 <= retries <= 2: errors.append(_error("Retries must be between 0 and 2.", nid))
            if not isinstance(timeout, int) or not 1 <= timeout <= 300: errors.append(_error("Timeout must be between 1 and 300 seconds.", nid))
        if node["type"] == "condition" and (config.get("operator") not in OPERATORS or not config.get("input_variable")):
            errors.append(_error("Condition requires an input variable and supported operator.", nid))
        if node["type"] == "start" and not isinstance(config.get("input_schema", {}), dict): errors.append(_error("Input schema must be an object.", nid))

    starts = [n for n in nodes if isinstance(n, dict) and n.get("type") == "start"]
    ends = [n for n in nodes if isinstance(n, dict) and n.get("type") == "end"]
    if len(starts) != 1: errors.append(_error("Executable workflows require exactly one start node."))
    if len(ends) < 1: errors.append(_error("Executable workflows require at least one end node."))
    adjacency: Dict[str, List[Dict[str, Any]]] = {key: [] for key in by_id}
    seen: Set[tuple] = set()
    for edge in edges:
        if not isinstance(edge, dict): errors.append(_error("Edges must be objects.")); continue
        eid = str(edge.get("id", "")); source = str(edge.get("source", "")); target = str(edge.get("target", "")); handle = edge.get("sourceHandle")
        if source not in by_id or target not in by_id:
            errors.append(_error("Edge references a missing node.", edge_id=eid or None)); continue
        key = (source, target, handle)
        if key in seen: errors.append(_error("Duplicate connection.", edge_id=eid or None)); continue
        seen.add(key); adjacency[source].append(edge)
        if source == target: errors.append(_error("Self connections are not allowed.", edge_id=eid or None))
    for nid, node in by_id.items():
        outgoing = adjacency[nid]
        if node.get("type") == "condition":
            handles = [edge.get("sourceHandle") for edge in outgoing]
            if len(outgoing) != 2 or set(handles) != {"true", "false"}: errors.append(_error("Condition needs one true and one false connection.", nid))
        elif node.get("type") != "end" and len(outgoing) != 1:
            errors.append(_error("Each non-condition node needs exactly one outgoing connection (end nodes need none).", nid))
        elif node.get("type") == "end" and outgoing:
            errors.append(_error("End nodes cannot have outgoing connections.", nid))
    if starts:
        colors: Dict[str, int] = {}; order: List[str] = []
        def visit(nid: str) -> None:
            if colors.get(nid) == 1: errors.append(_error("Workflow contains a cycle.", nid)); return
            if colors.get(nid) == 2: return
            colors[nid] = 1
            for edge in adjacency.get(nid, []): visit(str(edge["target"]))
            colors[nid] = 2; order.append(nid)
        visit(starts[0]["id"])
        reached = set(colors)
        for nid in by_id:
            if nid not in reached: errors.append(_error("Node is unreachable from the start node.", nid))
        can_end: Set[str] = set()
        for nid in order:
            if by_id[nid].get("type") == "end" or (adjacency[nid] and all(str(e["target"]) in can_end for e in adjacency[nid])): can_end.add(nid)
        for nid in reached:
            if nid not in can_end: errors.append(_error("At least one path from this node cannot reach an end node.", nid))
    for variable_error in validate_input_mapping(graph, {}):
        if variable_error not in errors: errors.append(variable_error)
    errors.extend(validate_variable_order(graph))
    return errors


def resolve_mapping(template: str, variables: Dict[str, Any]) -> str:
    def replace(match: re.Match) -> str:
        key = match.group(1)
        if key not in variables: raise ValueError(f"Variable '{key}' is not available.")
        value = variables[key]
        return value if isinstance(value, str) else __import__("json").dumps(value, ensure_ascii=False)
    return VARIABLE.sub(replace, template)


def evaluate_condition(value: Any, operator: str, expected: Any = None) -> bool:
    if operator == "is_empty": return value is None or value == "" or value == [] or value == {}
    if operator == "is_not_empty": return not evaluate_condition(value, "is_empty")
    if operator == "equals": return value == expected
    if operator == "not_equals": return value != expected
    if operator == "contains": return expected in value if isinstance(value, (str, list, dict)) else False
    try:
        left, right = float(value), float(expected)
        if operator == "greater_than": return left > right
        if operator == "less_than": return left < right
    except (TypeError, ValueError): return False
    return False


class WorkflowExecutor:
    def __init__(self, repository: SupabaseRepository, provider: AgentProvider):
        self.repository, self.provider = repository, provider

    async def execute(self, workflow: Dict[str, Any], user_id: str, input_data: Dict[str, Any], existing_run: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
        graph = workflow["graph_data"]
        agents = {str(row["id"]): row for row in await self.repository.list_agents(workflow["workspace_id"])}
        errors = validate_graph(graph, {agent_id for agent_id, agent in agents.items() if agent.get("is_active")})
        errors.extend(validate_start_input(graph, input_data))
        if errors: raise HTTPException(status_code=422, detail={"code": "workflow_invalid", "message": "Workflow validation failed.", "errors": errors})
        errors = validate_input_mapping(graph, input_data)
        if errors: raise HTTPException(status_code=422, detail={"code": "workflow_invalid", "message": "Workflow validation failed.", "errors": errors})
        now = datetime.now(timezone.utc)
        run = existing_run or await self.repository.create_workflow_run({"workflow_id": workflow["id"], "workspace_id": workflow["workspace_id"], "user_id": user_id, "input_data": input_data, "status": "queued", "created_at": now.isoformat()})
        run = await self.repository.update_workflow_run(run["id"], {"status": "running", "started_at": now.isoformat(), "output_data": {"current_node": None, "variables": {"input": input_data}}})
        by_id = {node["id"]: node for node in graph["nodes"]}; edges = graph["edges"]
        start_node = next(node for node in graph["nodes"] if node["type"] == "start")
        default_input = (start_node.get("config") or {}).get("default_input", "")
        variables: Dict[str, Any] = {"input": input_data.get("input", default_input or input_data)}
        state = {"variables": variables, "current_node": None}
        current = next(node for node in graph["nodes"] if node["type"] == "start")
        tick = time.perf_counter(); final: Any = None; status = "completed"; failure = None; active_step = None
        try:
            for _ in range(min(100, len(by_id) + 1)):
                nid, kind = current["id"], current["type"]; state["current_node"] = nid
                await self.repository.update_workflow_run(run["id"], {"status": "running", "output_data": {"current_node": nid, "variables": dict(variables)}})
                node_input: Dict[str, Any] = {"variables": dict(variables)}; output: Any = {}
                started = datetime.now(timezone.utc); node_tick = time.perf_counter()
                step = await self.repository.create_workflow_step({"workflow_run_id": run["id"], "node_id": nid, "node_type": kind, "status": "running", "input_data": node_input, "started_at": started.isoformat(), "attempt_number": 1})
                active_step = step
                try:
                    config = current.get("config") or {}
                    if kind == "start":
                        if isinstance(variables["input"], dict): variables.update(variables["input"])
                        output = {"accepted": True}
                    elif kind == "agent":
                        text = resolve_mapping(config.get("input_mapping", "{{input}}"), variables)
                        agent = agents[str(config["agent_id"])]
                        if not agent.get("is_active"): raise ValueError("Selected agent is inactive.")
                        context = str(config.get("instructions_override") or "")[:4000] or None
                        retry_count = int(config.get("retries", 0))
                        for attempt in range(retry_count + 1):
                            if attempt:
                                step = await self.repository.create_workflow_step({"workflow_run_id": run["id"], "node_id": nid, "node_type": kind, "status": "running", "input_data": node_input, "started_at": datetime.now(timezone.utc).isoformat(), "attempt_number": attempt + 1})
                                active_step = step
                                node_tick = time.perf_counter()
                            try:
                                result = await asyncio.wait_for(AgentExecutor(self.repository, self.provider).execute(agent, user_id, text, float(agent.get("temperature", 0.2)), int(agent.get("max_output_tokens", 1200)), context=context, instructions_override=config.get("instructions_override")), timeout=int(config.get("timeout_seconds", 60)))
                                break
                            except Exception as exc:
                                await self.repository.update_workflow_step(step["id"], {"status": "failed", "error_message": str(exc)[:1000], "completed_at": datetime.now(timezone.utc).isoformat(), "duration_ms": int((time.perf_counter()-node_tick)*1000)})
                                if attempt >= retry_count: raise
                        output = result.get("output") or ""; variables[config.get("output_variable", "result")] = output
                    elif kind == "condition":
                        name = str(config["input_variable"]); value = variables.get(name)
                        if name not in variables: raise ValueError(f"Variable '{name}' is not available.")
                        branch = evaluate_condition(value, config["operator"], config.get("comparison_value")); output = {"value": value, "branch": "true" if branch else "false"}
                    else:
                        mapping = config.get("output_mapping", "{{input}}")
                        final = resolve_mapping(mapping, variables) if isinstance(mapping, str) else {key: resolve_mapping(str(val), variables) for key, val in mapping.items()}
                        output = {"output": final, "summary": config.get("summary", "")}
                        await self.repository.update_workflow_step(step["id"], {"status": "completed", "output_data": output, "completed_at": datetime.now(timezone.utc).isoformat(), "duration_ms": int((time.perf_counter()-node_tick)*1000)})
                        active_step = None
                        break
                    await self.repository.update_workflow_step(step["id"], {"status": "completed", "output_data": output, "completed_at": datetime.now(timezone.utc).isoformat(), "duration_ms": int((time.perf_counter()-node_tick)*1000)})
                    active_step = None
                except Exception as exc:
                    await self.repository.update_workflow_step(step["id"], {"status": "failed", "error_message": str(exc)[:1000], "completed_at": datetime.now(timezone.utc).isoformat(), "duration_ms": int((time.perf_counter()-node_tick)*1000)})
                    raise
                outgoing = [edge for edge in edges if edge["source"] == nid]
                if kind == "condition": outgoing = [edge for edge in outgoing if edge.get("sourceHandle") == output["branch"]]
                if not outgoing: raise ValueError(f"Node {nid} has no next connection.")
                current = by_id[outgoing[0]["target"]]
            else: raise ValueError("Execution exceeded the node limit.")
        except asyncio.CancelledError:
            status = "cancelled"; failure = "Workflow execution cancelled."
            if active_step:
                await self.repository.update_workflow_step(active_step["id"], {"status": "cancelled", "error_message": failure, "completed_at": datetime.now(timezone.utc).isoformat()})
            await self.repository.update_workflow_run(run["id"], {"status": status, "output_data": {"output": final, "variables": variables, "current_node": state["current_node"]}, "error_message": failure, "completed_at": datetime.now(timezone.utc).isoformat(), "duration_ms": int((time.perf_counter()-tick)*1000)})
            raise
        except Exception as exc:
            status = "failed"; failure = str(exc)[:1000]
        completed = datetime.now(timezone.utc)
        return await self.repository.update_workflow_run(run["id"], {"status": status, "output_data": {"output": final, "variables": variables, "current_node": state["current_node"]}, "error_message": failure, "completed_at": completed.isoformat(), "duration_ms": int((time.perf_counter()-tick)*1000)})


def validate_input_mapping(graph: Dict[str, Any], input_data: Dict[str, Any]) -> List[Dict[str, Any]]:
    names = {"input", *[str(k) for k in input_data]}
    names.update(str((n.get("config") or {}).get("output_variable", "result")) for n in graph.get("nodes", []) if n.get("type") == "agent")
    start = next((n for n in graph.get("nodes", []) if isinstance(n, dict) and n.get("type") == "start"), None)
    schema = ((start or {}).get("config") or {}).get("input_schema") or {}
    if isinstance(schema, dict) and isinstance(schema.get("properties"), dict): names.update(schema["properties"])
    errors = []
    for node in graph.get("nodes", []):
        config = node.get("config") or {}
        templates = [config.get("input_mapping", "{{input}}")] if node.get("type") == "agent" else ([config.get("output_mapping", "{{input}}") ] if node.get("type") == "end" else [])
        for template in templates:
            for ref in VARIABLE.findall(str(template)):
                if ref not in names: errors.append(_error(f"Variable '{ref}' is not defined by this graph.", node.get("id")))
    return errors


def validate_start_input(graph: Dict[str, Any], input_data: Dict[str, Any]) -> List[Dict[str, Any]]:
    start = next((node for node in graph.get("nodes", []) if isinstance(node, dict) and node.get("type") == "start"), None)
    if not start: return []
    schema = ((start.get("config") or {}).get("input_schema") or {})
    if not isinstance(schema, dict): return [_error("Start input schema must be an object.", str(start.get("id")))]
    errors: List[Dict[str, Any]] = []
    required = schema.get("required", [])
    properties = schema.get("properties", {})
    if not isinstance(required, list) or not isinstance(properties, dict): return [_error("Start input schema needs a properties object and required list.", str(start.get("id")))]
    for key in required:
        if key not in input_data: errors.append(_error(f"Required input '{key}' is missing.", str(start.get("id"))))
    type_checks = {"string": lambda v: isinstance(v, str), "number": lambda v: isinstance(v, (int, float)) and not isinstance(v, bool), "integer": lambda v: isinstance(v, int) and not isinstance(v, bool), "boolean": lambda v: isinstance(v, bool), "object": lambda v: isinstance(v, dict), "array": lambda v: isinstance(v, list)}
    for key, definition in properties.items():
        if key not in input_data or not isinstance(definition, dict) or not definition.get("type"): continue
        check = type_checks.get(definition["type"])
        if check is None: errors.append(_error(f"Input schema type for '{key}' is unsupported.", str(start.get("id"))))
        elif not check(input_data[key]): errors.append(_error(f"Input '{key}' must be of type {definition['type']}.", str(start.get("id"))))
    if schema.get("additionalProperties") is False:
        for key in set(input_data) - set(properties): errors.append(_error(f"Input '{key}' is not allowed by the schema.", str(start.get("id"))))
    return errors


def validate_variable_order(graph: Dict[str, Any]) -> List[Dict[str, Any]]:
    """Reject references to outputs that are only produced later in the DAG."""
    nodes = graph.get("nodes", [])
    by_id = {node["id"]: node for node in nodes if isinstance(node, dict) and isinstance(node.get("id"), str)}
    incoming: Dict[str, List[str]] = {nid: [] for nid in by_id}
    outgoing: Dict[str, List[str]] = {nid: [] for nid in by_id}
    for edge in graph.get("edges", []):
        if isinstance(edge, dict) and edge.get("source") in by_id and edge.get("target") in by_id:
            source, target = str(edge["source"]), str(edge["target"])
            incoming[target].append(source); outgoing[source].append(target)
    starts = [nid for nid, node in by_id.items() if node.get("type") == "start"]
    if len(starts) != 1: return []
    start = by_id[starts[0]]
    schema = (start.get("config") or {}).get("input_schema") or {}
    properties = schema.get("properties", {}) if isinstance(schema, dict) else {}
    initial = {"input", *[str(key) for key in properties]}
    available: Dict[str, Set[str]] = {starts[0]: initial}
    order = [starts[0]]
    processed: Set[str] = set()
    errors: List[Dict[str, Any]] = []
    while order:
        nid = order.pop(0)
        if nid in processed: continue
        processed.add(nid)
        current = set(available[nid]); node = by_id[nid]; config = node.get("config") or {}; kind = node.get("type")
        templates = []
        if kind == "agent": templates.append(str(config.get("input_mapping", "{{input}}")))
        if kind == "condition":
            ref = str(config.get("input_variable", ""))
            if ref and ref not in current: errors.append(_error(f"Variable '{ref}' is not available before this node.", nid))
        if kind == "end": templates.append(str(config.get("output_mapping", "{{input}}")))
        for template in templates:
            for ref in VARIABLE.findall(template):
                if ref not in current: errors.append(_error(f"Variable '{ref}' is not available before this node.", nid))
        if kind == "agent": current.add(str(config.get("output_variable", "result")))
        for target in outgoing[nid]:
            if target in available:
                available[target].intersection_update(current)
            else:
                available[target] = set(current)
            if all(parent in available for parent in incoming[target]) and target not in order and target not in processed and target != starts[0]: order.append(target)
    return errors
