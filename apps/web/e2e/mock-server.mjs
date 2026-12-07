import http from "node:http";
import { randomUUID } from "node:crypto";

const port = Number(process.env.E2E_MOCK_PORT || 4100);
const userId = "11111111-1111-4111-8111-111111111111";
const workspaceId = "22222222-2222-4222-8222-222222222222";
const now = () => new Date().toISOString();

function makeJwt(email) {
  const b64 = (obj) => Buffer.from(JSON.stringify(obj)).toString("base64url");
  const exp = Math.floor(Date.now() / 1000) + 3600;
  return `${b64({ alg: "HS256", typ: "JWT" })}.${b64({
    sub: userId,
    aud: "authenticated",
    role: "authenticated",
    email,
    exp,
  })}.e2e-signature`;
}

let unavailableAuthToken;

const state = {
  conversations: [],
  messages: {},
  tasks: [],
  agents: [
    {
      id: "33333333-3333-4333-8333-333333333333",
      workspace_id: workspaceId,
      name: "Research Agent",
      description: "Researches topics and summarizes findings.",
      role: "Researcher",
      system_prompt: "Research carefully.",
      model: "gemini-3.5-flash-lite",
      temperature: 0.2,
      max_output_tokens: 1200,
      allowed_tools: ["summarize"],
      is_active: true,
      is_builtin: true,
      icon: "Search",
      executions_count: 0,
      last_executed_at: null,
      created_at: now(),
      updated_at: now(),
    },
  ],
  workflows: [],
  memories: [],
  documents: [],
  executions: [],
};

function readBody(req) {
  return new Promise((resolve) => {
    const chunks = [];
    req.on("data", (chunk) => chunks.push(chunk));
    req.on("end", () => {
      const text = Buffer.concat(chunks).toString("utf8");
      try {
        resolve(text ? JSON.parse(text) : {});
      } catch {
        resolve({ raw: text });
      }
    });
  });
}

function json(res, status, data) {
  res.writeHead(status, {
    "Content-Type": "application/json",
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Headers": "*",
    "Access-Control-Allow-Methods": "GET,POST,PATCH,DELETE,OPTIONS",
  });
  res.end(status === 204 ? "" : JSON.stringify(data));
}

const server = http.createServer(async (req, res) => {
  if (req.method === "OPTIONS") return json(res, 204, {});
  const url = new URL(req.url || "/", `http://${req.headers.host}`);
  const path = url.pathname;

  // Supabase Auth mock
  if (path === "/auth/v1/token" && req.method === "POST") {
    const body = await readBody(req);
    const email = body.email || "e2e@neuralos.test";
    const token = makeJwt(email);
    if (email === "verification-offline@neuralos.test") unavailableAuthToken = token;
    return json(res, 200, {
      access_token: token,
      token_type: "bearer",
      expires_in: 3600,
      expires_at: Math.floor(Date.now() / 1000) + 3600,
      refresh_token: "e2e-refresh-token",
      user: {
        id: userId,
        aud: "authenticated",
        role: "authenticated",
        email,
        user_metadata: { display_name: "E2E Operator" },
      },
    });
  }
  if (path === "/auth/v1/user" && req.method === "GET") {
    const auth = req.headers.authorization || "";
    if (!auth.startsWith("Bearer ")) return json(res, 401, { message: "Unauthorized" });
    if (unavailableAuthToken && auth === `Bearer ${unavailableAuthToken}`) {
      return json(res, 503, { message: "Session verification unavailable" });
    }
    return json(res, 200, {
      id: userId,
      aud: "authenticated",
      role: "authenticated",
      email: "e2e@neuralos.test",
      user_metadata: { display_name: "E2E Operator" },
    });
  }
  if (path === "/auth/v1/logout" && req.method === "POST") {
    return json(res, 204, {});
  }

  // NEURALOS API mock
  if (path === "/api/v1/health") return json(res, 200, { status: "healthy", service: "neuralos-e2e-mock" });
  if (path === "/api/v1/workspaces") return json(res, 200, [{ id: workspaceId, name: "E2E Workspace", role: "owner" }]);
  if (path === "/api/v1/dashboard") {
    return json(res, 200, {
      workspace_id: workspaceId,
      conversation_count: state.conversations.length,
      active_task_count: state.tasks.filter((t) => t.status !== "completed").length,
      completed_task_count: state.tasks.filter((t) => t.status === "completed").length,
      available_agent_count: state.agents.length,
      token_usage: 0,
      recent_conversations: state.conversations.slice(0, 5),
      recent_tasks: state.tasks.slice(0, 5),
    });
  }
  if (path === "/api/v1/conversations" && req.method === "GET") return json(res, 200, state.conversations);
  if (path === "/api/v1/conversations" && req.method === "POST") {
    const body = await readBody(req);
    const conv = {
      id: randomUUID(),
      workspace_id: workspaceId,
      user_id: userId,
      title: body.title || "New conversation",
      status: "active",
      created_at: now(),
      updated_at: now(),
    };
    state.conversations.unshift(conv);
    state.messages[conv.id] = [];
    return json(res, 201, conv);
  }
  const msgMatch = path.match(/^\/api\/v1\/conversations\/([^/]+)\/messages$/);
  if (msgMatch && req.method === "GET") return json(res, 200, state.messages[msgMatch[1]] || []);
  if (msgMatch && req.method === "POST") {
    const body = await readBody(req);
    const cid = msgMatch[1];
    const userMsg = { id: randomUUID(), conversation_id: cid, role: "user", content: body.content, metadata: {}, created_at: now() };
    const assistantMsg = { id: randomUUID(), conversation_id: cid, role: "assistant", content: `Echo from E2E: ${body.content}`, metadata: { model: "gemini-3.5-flash-lite" }, created_at: now() };
    state.messages[cid] = [...(state.messages[cid] || []), userMsg, assistantMsg];
    const conv = state.conversations.find((c) => c.id === cid);
    if (conv && conv.title === "New conversation") conv.title = String(body.content).slice(0, 60);
    return json(res, 201, { user_message: userMsg, assistant_message: assistantMsg });
  }
  if (path === "/api/v1/tasks" && req.method === "GET") return json(res, 200, state.tasks);
  if (path === "/api/v1/tasks" && req.method === "POST") {
    const body = await readBody(req);
    const task = {
      id: randomUUID(), workspace_id: workspaceId, conversation_id: body.conversation_id ?? null,
      created_by: userId, objective: body.objective, plan: {}, status: "queued", priority: "normal",
      result: null, error_message: null, started_at: null, completed_at: null, created_at: now(), updated_at: now(),
    };
    state.tasks.unshift(task);
    return json(res, 201, task);
  }
  const taskRoute = path.match(/^\/api\/v1\/tasks\/([^/]+)$/);
  if (taskRoute && req.method === "GET") {
    const task = state.tasks.find(({ id }) => id === taskRoute[1]);
    return task ? json(res, 200, task) : json(res, 404, { detail: "Task not found" });
  }
  const taskActivity = path.match(/^\/api\/v1\/intelligence\/tasks\/([^/]+)\/(plan|agents|events|messages)$/);
  if (taskActivity && req.method === "GET" && state.tasks.some(({ id }) => id === taskActivity[1])) {
    return json(res, 200, taskActivity[2] === "plan" ? { task_id: taskActivity[1], plan: {} } : []);
  }
  if (path === "/api/v1/agents/overview") {
    return json(res, 200, { workspace_id: workspaceId, total_agents: state.agents.length, active_agents: state.agents.length, inactive_agents: 0, executing_agents: 0, successful_executions: 0, failed_executions: 0, recent_activity: [] });
  }
  if (path === "/api/v1/agents" && req.method === "GET") return json(res, 200, state.agents);
  if (path === "/api/v1/agents" && req.method === "POST") {
    const body = await readBody(req);
    const agent = { id: randomUUID(), workspace_id: workspaceId, is_builtin: false, executions_count: 0, last_executed_at: null, created_at: now(), updated_at: now(), ...body };
    state.agents.push(agent);
    return json(res, 201, agent);
  }
  if (path === "/api/v1/workflows/overview") {
    return json(res, 200, { total_workflows: state.workflows.length, active_workflows: 0, draft_workflows: state.workflows.length, completed_runs: 0, failed_runs: 0, total_runs: 0, recent_runs: [] });
  }
  if (path === "/api/v1/workflows" && req.method === "GET") return json(res, 200, state.workflows);
  if (path === "/api/v1/workflows" && req.method === "POST") {
    const body = await readBody(req);
    const wf = { id: randomUUID(), workspace_id: workspaceId, user_id: userId, name: body.name || "Untitled workflow", description: "", graph_data: body.graph_data || { nodes: [], edges: [] }, status: "draft", version: 1, created_at: now(), updated_at: now(), execution_count: 0, last_executed_at: null };
    state.workflows.push(wf);
    return json(res, 201, wf);
  }
  const workflowRoute = path.match(/^\/api\/v1\/workflows\/([^/]+)(\/runs)?$/);
  if (workflowRoute && req.method === "GET") {
    const workflow = state.workflows.find(({ id }) => id === workflowRoute[1]);
    if (!workflow) return json(res, 404, { detail: "Workflow not found" });
    return json(res, 200, workflowRoute[2] ? [] : workflow);
  }
  if (workflowRoute && !workflowRoute[2] && req.method === "PATCH") {
    const workflow = state.workflows.find(({ id }) => id === workflowRoute[1]);
    if (!workflow) return json(res, 404, { detail: "Workflow not found" });
    const body = await readBody(req);
    for (const field of ["name", "description", "graph_data", "status"]) {
      if (Object.hasOwn(body, field)) workflow[field] = body[field];
    }
    workflow.version++;
    workflow.updated_at = now();
    return json(res, 200, workflow);
  }
  if (path === "/api/v1/memory" && req.method === "GET") return json(res, 200, state.memories);
  if (path === "/api/v1/memory" && req.method === "POST") {
    const body = await readBody(req);
    const mem = { id: randomUUID(), workspace_id: workspaceId, user_id: userId, project_id: null, source_type: "user", source_id: null, source_label: null, confidence: 1, is_approved: true, metadata: {}, last_accessed_at: null, created_at: now(), updated_at: now(), ...body };
    state.memories.unshift(mem);
    return json(res, 201, mem);
  }
  if (path === "/api/v1/documents" && req.method === "GET") return json(res, 200, state.documents);
  if (path === "/api/v1/executions/summary") return json(res, 200, { workspace_id: workspaceId, active: 0, queued: 0, completed: 0, failed: 0, total: state.executions.length, filtered_total: state.executions.length });
  if (path === "/api/v1/executions" && req.method === "GET") return json(res, 200, state.executions);
  if (path === "/api/v1/approvals" && req.method === "GET") return json(res, 200, []);
  if (path === "/api/v1/analytics/overview") {
    return json(res, 200, {
      workspace_id: workspaceId,
      start: "2026-11-27",
      end: "2026-12-04",
      overview: { total_executions: 0, successful_executions: 0, failed_executions: 0, timed_out_executions: 0, active_executions: 0, cancelled_executions: 0, retry_attempts: 0, terminal_executions: 0, average_duration_ms: null, conversations: state.conversations.length, agent_executions: 0, workflow_runs: 0, input_tokens: 0, output_tokens: 0, metered_requests: 0, requests_with_model: 0, successful_workflow_runs: 0, failed_workflow_runs: 0, average_workflow_duration_ms: null, success_rate: null, failure_rate: null, estimated_cost: null, cost_status: "not_configured", token_data_status: "unavailable" },
      executions: { by_type: [], daily: [], retry_attempts: 0 },
      agents: [],
      workflows: { items: [] },
      models: [],
      usage: { daily: [] },
      history: [],
      recent: [],
    });
  }

  return json(res, 404, { detail: `Unhandled mock route ${req.method} ${path}` });
});

server.listen(port, "127.0.0.1", () => {
  console.log(`E2E mock server listening on http://127.0.0.1:${port}`);
});
