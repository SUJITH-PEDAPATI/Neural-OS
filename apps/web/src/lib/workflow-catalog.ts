import type { Workflow, WorkflowEdge, WorkflowNode } from "./api";

type Graph = Workflow["graph_data"];
type Role = "writer" | "reviewer" | "researcher";

export type WorkflowTemplate = {
  id: string;
  name: string;
  description: string;
  category: string;
  steps: string[];
  roles: readonly Role[];
  graph: (agentIds: Partial<Record<Role, string>>) => Graph;
};

const node = (id: string, type: WorkflowNode["type"], label: string, position: [number, number], config: WorkflowNode["config"] = {}): WorkflowNode =>
  ({ id, type, label, position: { x: position[0], y: position[1] }, config });
const start = () => node("start", "start", "Manual start", [0, 120]);
const output = (mapping: string, x: number, label = "Return result") => node("result", "end", label, [x, 120], { output_mapping: mapping });
const edge = (source: string, target: string, sourceHandle?: "true" | "false"): WorkflowEdge =>
  ({ id: `${source}-${target}`, source, target, sourceHandle });

function chain(nodes: WorkflowNode[]): Graph {
  return { nodes, edges: nodes.slice(1).map((item, index) => edge(nodes[index].id, item.id)) };
}

export const agentRoles: Record<Role, { label: string; preferred: string }> = {
  writer: { label: "Writing agent", preferred: "Writing Agent" },
  reviewer: { label: "Review agent", preferred: "Critic Agent" },
  researcher: { label: "Research agent", preferred: "Research Agent" },
};

export const nodePresets = [
  { id: "manual", type: "start", label: "Manual start", category: "Trigger", description: "Start a run with input you supply.", config: {} },
  { id: "agent", type: "agent", label: "Run an agent", category: "Action", description: "Pass input to an active workspace agent.", config: {} },
  { id: "summarize", type: "agent", label: "Summarize text", category: "Action", description: "Turn a brief or notes into a concise summary.", config: { input_mapping: "Summarize the following source. Keep key facts, decisions, and next steps.\n\n{{input}}", output_variable: "summary" } },
  { id: "draft", type: "agent", label: "Draft a response", category: "Action", description: "Write a response based on the supplied brief.", config: { input_mapping: "Draft a clear response to this brief. Do not invent details.\n\n{{input}}", output_variable: "draft" } },
  { id: "extract", type: "agent", label: "Extract action items", category: "Action", description: "Pull out tasks, owners, and due dates from text.", config: { input_mapping: "Extract action items from these notes. Include owners and due dates only when provided.\n\n{{input}}", output_variable: "actions" } },
  { id: "review", type: "agent", label: "Review content", category: "Action", description: "Flag gaps, inconsistencies, and next steps.", config: { input_mapping: "Review this content for clarity and factual gaps. Give a short list of actionable improvements.\n\n{{input}}", output_variable: "review" } },
  { id: "condition", type: "condition", label: "If / else", category: "Logic", description: "Choose between true and false paths by comparing a variable.", config: { input_variable: "input", operator: "equals", comparison_value: "" } },
  { id: "empty", type: "condition", label: "Check for empty input", category: "Logic", description: "Handle missing input with a separate branch.", config: { input_variable: "input", operator: "is_empty", comparison_value: "" } },
  { id: "output", type: "end", label: "Return result", category: "Output", description: "Finish the run and return a mapped result.", config: { output_mapping: "{{input}}", summary: "" } },
] satisfies { id: string; type: WorkflowNode["type"]; label: string; category: string; description: string; config: WorkflowNode["config"] }[];

export type NodePreset = typeof nodePresets[number];

export const workflowTemplates: WorkflowTemplate[] = [
  {
    id: "blank", name: "Blank workflow", category: "Custom", description: "Open an empty canvas and build your own workflow.",
    steps: [], roles: [], graph: () => ({ nodes: [], edges: [] }),
  },
  {
    id: "manual", name: "Manual input starter", category: "Essentials", description: "Start with a working trigger and return the supplied input.",
    steps: ["Manual start", "Return input"], roles: [],
    graph: () => chain([start(), output("{{input}}", 280, "Return input")]),
  },
  {
    id: "summary", name: "Brief summarizer", category: "Writing", description: "Summarize a project brief into key facts, decisions, and next steps.",
    steps: ["Manual start", "Summarize text", "Return summary"], roles: ["writer"],
    graph: (agents) => chain([start(), node("summarize", "agent", "Summarize text", [280, 120], {
      ...nodePresets.find((preset) => preset.id === "summarize")?.config, agent_id: agents.writer,
    }), output("{{summary}}", 560, "Return summary")]),
  },
  {
    id: "review", name: "Draft and review", category: "Writing", description: "Draft a response, then send it to a reviewer for targeted feedback.",
    steps: ["Manual start", "Draft a response", "Review draft", "Return draft and review"], roles: ["writer", "reviewer"],
    graph: (agents) => chain([
      start(),
      node("draft", "agent", "Draft a response", [280, 120], { ...nodePresets.find((preset) => preset.id === "draft")?.config, agent_id: agents.writer }),
      node("review", "agent", "Review draft", [560, 120], { agent_id: agents.reviewer, input_mapping: "Review this draft against the original brief and suggest improvements.\n\nBrief: {{input}}\n\nDraft: {{draft}}", output_variable: "review" }),
      output("Draft\n{{draft}}\n\nReview\n{{review}}", 840, "Return draft and review"),
    ]),
  },
  {
    id: "research", name: "Research to report", category: "Research", description: "Organize supplied evidence and turn it into a concise report.",
    steps: ["Manual start", "Organize evidence", "Write report", "Return report"], roles: ["researcher", "writer"],
    graph: (agents) => chain([
      start(),
      node("research", "agent", "Organize evidence", [280, 120], { agent_id: agents.researcher, input_mapping: "Organize the supplied evidence into findings and open questions.\n\n{{input}}", output_variable: "findings" }),
      node("report", "agent", "Write report", [560, 120], { agent_id: agents.writer, input_mapping: "Write an executive summary based on these findings. Distinguish facts from open questions.\n\n{{findings}}", output_variable: "report" }),
      output("{{report}}", 840, "Return report"),
    ]),
  },
  {
    id: "branch", name: "Input gate", category: "Logic", description: "Check whether input is empty and pick the appropriate output.",
    steps: ["Manual start", "Check input", "Return result on either branch"], roles: [],
    graph: () => ({
      nodes: [
        start(),
        node("check", "condition", "Is input empty?", [280, 120], { input_variable: "input", operator: "is_empty" }),
        node("empty", "end", "Request input", [560, 25], { output_mapping: "Provide a value in the input field, then run again." }),
        node("provided", "end", "Return input", [560, 225], { output_mapping: "{{input}}" }),
      ],
      edges: [edge("start", "check"), edge("check", "empty", "true"), edge("check", "provided", "false")],
    }),
  },
];
