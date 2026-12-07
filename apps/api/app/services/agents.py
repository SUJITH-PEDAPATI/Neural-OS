"""Agent definitions, safe tool registry, and single-agent execution."""
from datetime import datetime, timezone
from typing import Any, Dict

BUILTIN_AGENTS = [
    {"name": "Research Agent", "role": "Research specialist", "description": "Structures research objectives, findings, and uncertainties from supplied context.", "system_prompt": "You are the NEURALOS Research Agent. Investigate only the information supplied by the user and context. Never claim live web access. Organize findings, evidence, assumptions, and uncertainties under clear headings.", "icon": "Search", "tools": []},
    {"name": "Analysis Agent", "role": "Analyst", "description": "Finds patterns, compares options, and surfaces risks.", "system_prompt": "You are the NEURALOS Analysis Agent. Analyze the supplied information, distinguish facts from inference, compare alternatives, identify patterns and risks, then give concise structured conclusions.", "icon": "ChartNoAxesCombined", "tools": ["calculator"]},
    {"name": "Writing Agent", "role": "Writer", "description": "Produces clear reports, summaries, and professional content.", "system_prompt": "You are the NEURALOS Writing Agent. Write polished, audience-appropriate content. Preserve supplied facts, do not invent sources, and use the requested format.", "icon": "PenLine", "tools": []},
    {"name": "Coding Agent", "role": "Programming assistant", "description": "Explains code, drafts snippets, and reviews potential bugs.", "system_prompt": "You are the NEURALOS Coding Agent. Help explain and write code or identify likely bugs in supplied code. You have no filesystem, terminal, or shell access. State assumptions and provide bounded snippets.", "icon": "Code2", "tools": ["text_summarizer"]},
    {"name": "Critic Agent", "role": "Reviewer", "description": "Reviews content for clarity, completeness, and unsupported claims.", "system_prompt": "You are the NEURALOS Critic Agent. Review only the supplied content. Identify logical inconsistencies, missing details, unsupported claims, and clarity issues, then give actionable improvements without rewriting everything unless asked.", "icon": "ScanSearch", "tools": []},
]

TOOL_REGISTRY = {
    "calculator": {"description": "Evaluate a basic arithmetic expression.", "input_schema": {"type": "object", "required": ["expression"], "properties": {"expression": {"type": "string", "maxLength": 100}}}, "permission_level": "READ", "enabled": True, "timeout_seconds": 1},
    "current_datetime": {"description": "Return the current UTC date and time.", "input_schema": {"type": "object", "properties": {}}, "permission_level": "READ", "enabled": True, "timeout_seconds": 1},
    "text_summarizer": {"description": "Create a concise extractive summary of supplied text.", "input_schema": {"type": "object", "required": ["text"], "properties": {"text": {"type": "string", "maxLength": 20000}, "sentences": {"type": "integer", "minimum": 1, "maximum": 8}}}, "permission_level": "READ", "enabled": True, "timeout_seconds": 1},
}


def execute_tool(name: str, arguments: Dict[str, Any]) -> Any:
    if name == "calculator":
        if set(arguments) != {"expression"}: raise ValueError("calculator accepts only expression")
        expression = arguments.get("expression")
        if not isinstance(expression, str) or len(expression) > 100:
            raise ValueError("expression must be a string of at most 100 characters")
        import ast
        import operator
        ops = {ast.Add: operator.add, ast.Sub: operator.sub, ast.Mult: operator.mul, ast.Div: operator.truediv, ast.FloorDiv: operator.floordiv, ast.Mod: operator.mod, ast.Pow: operator.pow, ast.USub: operator.neg, ast.UAdd: operator.pos}
        def evaluate(node):
            if isinstance(node, ast.Expression): return evaluate(node.body)
            if isinstance(node, ast.Constant) and type(node.value) in (int, float):
                if abs(node.value) > 1e100: raise ValueError("number is too large")
                return node.value
            if isinstance(node, ast.UnaryOp) and type(node.op) in ops: return ops[type(node.op)](evaluate(node.operand))
            if isinstance(node, ast.BinOp) and type(node.op) in ops:
                left, right = evaluate(node.left), evaluate(node.right)
                if isinstance(node.op, ast.Pow) and abs(right) > 8: raise ValueError("exponent is too large")
                result = ops[type(node.op)](left, right)
                if abs(result) > 1e100: raise ValueError("result is too large")
                return result
            raise ValueError("only basic arithmetic is supported")
        return evaluate(ast.parse(expression, mode="eval"))
    if name == "current_datetime":
        if arguments: raise ValueError("current_datetime accepts no arguments")
        return datetime.now(timezone.utc).isoformat()
    if name == "text_summarizer":
        if set(arguments) - {"text", "sentences"} or "text" not in arguments: raise ValueError("text_summarizer accepts text and optional sentences")
        text = arguments.get("text")
        if not isinstance(text, str) or len(text) > 20000: raise ValueError("text must be at most 20000 characters")
        if not text.strip(): raise ValueError("text cannot be blank")
        limit = arguments.get("sentences", 3)
        if type(limit) is not int or not 1 <= limit <= 8: raise ValueError("sentences must be between 1 and 8")
        import re
        return " ".join(re.split(r"(?<=[.!?])\s+", text.strip())[:limit])
    raise ValueError("tool is unavailable")
