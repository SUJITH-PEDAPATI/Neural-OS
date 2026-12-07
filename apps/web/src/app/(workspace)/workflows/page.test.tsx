import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import WorkflowsPage from "@/app/(workspace)/workflows/page";

const mock = vi.hoisted(() => ({
  workspace: { id: "ws-1", name: "Test Space", role: "owner" },
  workflows: [] as any[], runs: [] as any[],
  api: { workflows: vi.fn(), workflowOverview: vi.fn(), createWorkflow: vi.fn(), duplicateWorkflow: vi.fn(), deleteWorkflow: vi.fn(), runWorkflow: vi.fn() },
}));
vi.mock("@/components/workspace-provider", () => ({ useWorkspace: () => ({ workspace: mock.workspace, loading: false, error: "" }) }));
vi.mock("@/lib/api", () => ({ api: mock.api }));

const stamp="2026-12-02T10:00:00.000Z";
const workflow=(id:string,name:string,status="draft")=>({id,workspace_id:"ws-1",user_id:"u-1",name,description:"A real workflow",graph_data:{nodes:[{id:"s",type:"start",position:{x:0,y:0},label:"Start",config:{}}],edges:[]},status,version:1,created_at:stamp,updated_at:stamp});

describe("Workflow Studio dashboard",()=>{
  beforeEach(()=>{
    mock.workflows=[workflow("wf-1","Research flow","active"),workflow("wf-2","Report flow")];
    mock.runs=[{id:"run-1",workflow_id:"wf-1",status:"completed",created_at:stamp,duration_ms:820}];
    mock.api.workflows.mockImplementation(async()=>mock.workflows);
    mock.api.workflowOverview.mockImplementation(async()=>({total_workflows:mock.workflows.length,active_workflows:mock.workflows.filter(item=>item.status==="active").length,draft_workflows:mock.workflows.filter(item=>item.status==="draft").length,completed_runs:mock.runs.filter(run=>run.status==="completed").length,failed_runs:0,total_runs:mock.runs.length,recent_runs:mock.runs}));
    mock.api.createWorkflow.mockResolvedValue(workflow("wf-new","Untitled workflow"));
    mock.api.duplicateWorkflow.mockImplementation(async(id:string)=>{const copy=workflow("wf-copy",`${mock.workflows.find(item=>item.id===id).name} Copy`);mock.workflows=[...mock.workflows,copy];return copy;});
    mock.api.deleteWorkflow.mockImplementation(async(id:string)=>{mock.workflows=mock.workflows.filter(item=>item.id!==id);});
    mock.api.runWorkflow.mockResolvedValue({id:"run-2",workflow_id:"wf-2",status:"completed",created_at:stamp,duration_ms:500});
  });
  it("shows workspace workflow metrics, search and recent runs",async()=>{
    render(<WorkflowsPage/>);
    expect(await screen.findByRole("link",{name:"Research flow"})).toBeInTheDocument();
    expect(screen.getByText("Completed runs").parentElement).toHaveTextContent("1");
    fireEvent.change(screen.getByRole("textbox",{name:"Search workflows"}),{target:{value:"report"}});
    expect(screen.getByText("Report flow")).toBeInTheDocument();
    expect(screen.queryByRole("link",{name:"Research flow"})).not.toBeInTheDocument();
  });
  it("duplicates, runs and deletes a workflow using the API",async()=>{
    vi.spyOn(window,"confirm").mockReturnValue(true);
    render(<WorkflowsPage/>);
    await screen.findByRole("link",{name:"Research flow"});
    fireEvent.click(screen.getByRole("button",{name:"Duplicate Research flow"}));
    await waitFor(()=>expect(mock.api.duplicateWorkflow).toHaveBeenCalledWith("wf-1"));
    fireEvent.click(screen.getByRole("button",{name:"Run Report flow"}));
    await waitFor(()=>expect(mock.api.runWorkflow).toHaveBeenCalledWith("wf-2",{}));
    fireEvent.click(screen.getByRole("button",{name:"Delete Report flow"}));
    await waitFor(()=>expect(mock.api.deleteWorkflow).toHaveBeenCalledWith("wf-2"));
  });
});
