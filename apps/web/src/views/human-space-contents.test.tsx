// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { HumanSpaceContents } from "./human-space-contents";

const spaceA = { id: "synthetic-space-a", name: "Synthetic A", role: "reader" };
const spaceB = { id: "synthetic-space-b", name: "Synthetic B", role: "editor" };
const projectA = { id: "project-a", name: "Synthetic Alpha", state: "active", progress: 20, updatedAt: null };
const projectB = { id: "project-b", name: "Synthetic Beta", state: "planned", progress: 0, updatedAt: null };
afterEach(() => vi.unstubAllGlobals());

describe("human private space content switcher", () => {
  it("shows only current explicit memberships and never treats account ownership as membership", async () => {
    const calls: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (path: string) => {
      calls.push(path);
      return Response.json({ spaces: [] });
    }));
    render(<HumanSpaceContents account="synthetic-account" user="synthetic-owner" />);
    expect(await screen.findByText(/No explicit private space memberships/)).toBeInTheDocument();
    expect(calls).toEqual(["/api/v2/accounts/synthetic-account/spaces"]);
    expect(screen.queryByLabelText("Your space membership")).not.toBeInTheDocument();
  });

  it("switches between two granted spaces and discards an old pending project response", async () => {
    let finishA: ((response: Response) => void) | undefined;
    let signalA: AbortSignal | undefined;
    const calls: string[] = [];
    vi.stubGlobal("fetch", vi.fn((path: string, init?: RequestInit) => {
      calls.push(path);
      if (path.endsWith("/spaces")) return Promise.resolve(Response.json({ spaces: [spaceA, spaceB] }));
      if (path.includes("/synthetic-space-a/projects")) {
        signalA = init?.signal ?? undefined;
        return new Promise<Response>(resolve => { finishA = resolve; });
      }
      if (path.includes("/synthetic-space-b/projects")) return Promise.resolve(Response.json({ projects: [projectB], nextOffset: null }));
      throw Error("Unexpected route");
    }));
    render(<HumanSpaceContents account="synthetic-account" user="synthetic-member" />);
    const select = await screen.findByLabelText("Your space membership");
    expect(select).toHaveValue(spaceA.id);
    await waitFor(() => expect(signalA).toBeDefined());
    fireEvent.change(select, { target: { value: spaceB.id } });
    expect(await screen.findByText(projectB.name)).toBeInTheDocument();
    expect(screen.getByText(/Current role in this space:/)).toHaveTextContent("editor");
    expect(signalA?.aborted).toBe(true);
    finishA?.(Response.json({ projects: [projectA], nextOffset: null }));
    expect(screen.queryByText(projectA.name)).not.toBeInTheDocument();
    expect(calls.filter(path => path.includes("/projects"))).toEqual([
      "/api/v2/accounts/synthetic-account/spaces/synthetic-space-a/projects?limit=50&offset=0",
      "/api/v2/accounts/synthetic-account/spaces/synthetic-space-b/projects?limit=50&offset=0",
    ]);
  });

  it("removes visible projects when membership is revoked on refresh", async () => {
    let granted = true;
    vi.stubGlobal("fetch", vi.fn(async (path: string) => path.endsWith("/spaces")
      ? Response.json({ spaces: granted ? [spaceA] : [] })
      : Response.json({ projects: [projectA], nextOffset: null })));
    render(<HumanSpaceContents account="synthetic-account" user="synthetic-member" />);
    expect(await screen.findByText(projectA.name)).toBeInTheDocument();
    granted = false;
    fireEvent.click(screen.getByRole("button", { name: "Refresh my memberships" }));
    expect(await screen.findByText(/No explicit private space memberships/)).toBeInTheDocument();
    expect(screen.queryByText(projectA.name)).not.toBeInTheDocument();
  });

  it("clears the old account inventory before showing another account", async () => {
    const calls: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (path: string) => {
      calls.push(path);
      if (path === "/api/v2/accounts/synthetic-one/spaces") return Response.json({ spaces: [spaceA] });
      if (path.includes("/synthetic-one/spaces/synthetic-space-a/projects")) return Response.json({ projects: [projectA], nextOffset: null });
      if (path === "/api/v2/accounts/synthetic-two/spaces") return Response.json({ spaces: [] });
      throw Error("Unexpected route");
    }));
    const view = render(<HumanSpaceContents key="synthetic-one" account="synthetic-one" user="synthetic-member" />);
    expect(await screen.findByText(projectA.name)).toBeInTheDocument();
    view.rerender(<HumanSpaceContents key="synthetic-two" account="synthetic-two" user="synthetic-member" />);
    expect(screen.queryByText(projectA.name)).not.toBeInTheDocument();
    expect(await screen.findByText(/No explicit private space memberships/)).toBeInTheDocument();
    expect(calls).toContain("/api/v2/accounts/synthetic-two/spaces");
  });

  it("loads only selected native summary fields, paginates, and clears cached data after a denied read", async () => {
    let revoked=false;
    const calls:string[]=[];
    vi.stubGlobal("fetch", vi.fn(async (path:string, init?:RequestInit)=>{
      calls.push(path);
      expect(init?.method??"GET").toBe("GET");
      if(path.endsWith("/spaces"))return Response.json({spaces:[spaceA]});
      if(path.endsWith("/projects?limit=50&offset=0"))return Response.json({projects:[projectA,projectB],nextOffset:null});
      if(path.includes("/project-a/tickets?rehearsal=human-summary")){
        if(revoked)return Response.json({error:"not found"},{status:404});
        if(path.endsWith("offset=50"))return Response.json({tickets:[{key:"PRJ-2",title:"Second visible ticket",status:"done",updatedAt:null}],nextOffset:null});
        return Response.json({tickets:[{key:"PRJ-1",title:"First visible ticket",status:"todo",updatedAt:null,
          description:"must not display description",raw:{secret:"must not display raw fields"},url:"must not display link"}],nextOffset:50});
      }
      throw Error("unexpected route");
    }));
    render(<HumanSpaceContents account="synthetic-account" user="synthetic-member"/>);
    await screen.findByText(projectA.name);
    expect(calls.filter(path=>path.includes("/tickets"))).toEqual([]);
    fireEvent.click(screen.getByRole("button",{name:"View ticket summaries for "+projectA.name}));
    expect(await screen.findByText("First visible ticket")).toBeInTheDocument();
    expect(screen.queryByText(/must not display/)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button",{name:"Load more ticket summaries"}));
    expect(await screen.findByText("Second visible ticket")).toBeInTheDocument();
    revoked=true;
    fireEvent.click(screen.getByRole("button",{name:"Refresh ticket summaries"}));
    expect(screen.queryByText("First visible ticket")).not.toBeInTheDocument();
    expect(await screen.findByRole("alert")).toHaveTextContent("no longer available");
    expect(screen.queryByText("Second visible ticket")).not.toBeInTheDocument();
    expect(calls.filter(path=>path.includes("/tickets"))).toEqual([
      "/api/v2/accounts/synthetic-account/spaces/synthetic-space-a/projects/project-a/tickets?rehearsal=human-summary&limit=50&offset=0",
      "/api/v2/accounts/synthetic-account/spaces/synthetic-space-a/projects/project-a/tickets?rehearsal=human-summary&limit=50&offset=50",
      "/api/v2/accounts/synthetic-account/spaces/synthetic-space-a/projects/project-a/tickets?rehearsal=human-summary&limit=50&offset=0",
    ]);
  });

  it("aborts pending ticket requests on project and space changes, discards responses even if fetch ignores abort", async () => {
    let finishA:((response:Response)=>void)|undefined, signalA:AbortSignal|undefined;
    let finishB:((response:Response)=>void)|undefined, signalB:AbortSignal|undefined;
    vi.stubGlobal("fetch",vi.fn((path:string,init?:RequestInit)=>{
      if(path.endsWith("/spaces"))return Promise.resolve(Response.json({spaces:[spaceA,spaceB]}));
      if(path.includes("/synthetic-space-a/projects?"))return Promise.resolve(Response.json({projects:[projectA,projectB],nextOffset:null}));
      if(path.includes("/synthetic-space-b/projects?"))return Promise.resolve(Response.json({projects:[projectB],nextOffset:null}));
      if(path.includes("/synthetic-space-a/projects/project-a/tickets")){signalA=init?.signal??undefined;return new Promise<Response>(resolve=>{finishA=resolve;});}
      if(path.includes("/synthetic-space-a/projects/project-b/tickets")){signalB=init?.signal??undefined;return new Promise<Response>(resolve=>{finishB=resolve;});}
      if(path.includes("/synthetic-space-b/projects/project-b/tickets"))return Promise.resolve(Response.json({tickets:[],nextOffset:null}));
      throw Error("unexpected route");
    }));
    render(<HumanSpaceContents account="synthetic-account" user="synthetic-member"/>);
    await screen.findByText(projectA.name);
    fireEvent.click(screen.getByRole("button",{name:"View ticket summaries for "+projectA.name}));
    await waitFor(()=>expect(signalA).toBeDefined());
    fireEvent.click(screen.getByRole("button",{name:"View ticket summaries for "+projectB.name}));
    await waitFor(()=>expect(signalB).toBeDefined());
    expect(signalA?.aborted).toBe(true);
    finishA?.(Response.json({tickets:[{key:"PRJ-11",title:"Stale project",status:"todo",updatedAt:null}],nextOffset:null}));
    fireEvent.change(screen.getByLabelText("Your space membership"),{target:{value:spaceB.id}});
    expect(signalB?.aborted).toBe(true);
    finishB?.(Response.json({tickets:[{key:"PRJ-12",title:"Stale space",status:"todo",updatedAt:null}],nextOffset:null}));
    await screen.findByText(projectB.name);
    expect(screen.queryByText("Stale project")).not.toBeInTheDocument();
    expect(screen.queryByText("Stale space")).not.toBeInTheDocument();
    expect(screen.queryByRole("region",{name:"Native ticket summaries in selected project"})).not.toBeInTheDocument();
  });

  it("aborts a pending next page when the selected space changes and never restores the previous rows", async () => {
    let finishMore:((response:Response)=>void)|undefined, signalMore:AbortSignal|undefined;
    vi.stubGlobal("fetch",vi.fn((path:string,init?:RequestInit)=>{
      if(path.endsWith("/spaces"))return Promise.resolve(Response.json({spaces:[spaceA,spaceB]}));
      if(path.includes("/synthetic-space-a/projects?"))return Promise.resolve(Response.json({projects:[projectA],nextOffset:null}));
      if(path.includes("/synthetic-space-b/projects?"))return Promise.resolve(Response.json({projects:[projectB],nextOffset:null}));
      if(path.endsWith("offset=50")){signalMore=init?.signal??undefined;return new Promise<Response>(resolve=>{finishMore=resolve;});}
      return Promise.resolve(Response.json({tickets:[{key:"PRJ-1",title:"First space old row",status:"todo",updatedAt:null}],nextOffset:50}));
    }));
    render(<HumanSpaceContents account="synthetic-account" user="synthetic-member"/>);
    await screen.findByText(projectA.name);
    fireEvent.click(screen.getByRole("button",{name:"View ticket summaries for "+projectA.name}));
    await screen.findByText("First space old row");
    fireEvent.click(screen.getByRole("button",{name:"Load more ticket summaries"}));
    await waitFor(()=>expect(signalMore).toBeDefined());
    fireEvent.change(screen.getByLabelText("Your space membership"),{target:{value:spaceB.id}});
    expect(signalMore?.aborted).toBe(true);
    finishMore?.(Response.json({tickets:[{key:"PRJ-2",title:"Old pending page",status:"todo",updatedAt:null}],nextOffset:null}));
    await screen.findByText(projectB.name);
    expect(screen.queryByText("First space old row")).not.toBeInTheDocument();
    expect(screen.queryByText("Old pending page")).not.toBeInTheDocument();
  });
  it("handles disabled and malformed ticket projections without displaying any summary", async () => {
    let malformed=false;
    vi.stubGlobal("fetch",vi.fn(async(path:string)=>{
      if(path.endsWith("/spaces"))return Response.json({spaces:[spaceA]});
      if(path.includes("/projects?"))return Response.json({projects:[projectA],nextOffset:null});
      return malformed?Response.json({tickets:[{key:"external-123",title:"Not native",status:"todo",updatedAt:null}],nextOffset:null})
        :Response.json({error:"disabled"},{status:503});
    }));
    render(<HumanSpaceContents account="synthetic-account" user="synthetic-member"/>);
    await screen.findByText(projectA.name);
    fireEvent.click(screen.getByRole("button",{name:"View ticket summaries for "+projectA.name}));
    expect(await screen.findByText("Native ticket summaries are disabled for this database.")).toBeInTheDocument();
    malformed=true;
    fireEvent.click(screen.getByRole("button",{name:"Refresh ticket summaries"}));
    expect(await screen.findByRole("alert")).toHaveTextContent("Could not verify ticket access");
    expect(screen.queryByText("Not native")).not.toBeInTheDocument();
  });
  it("keeps project controls closed when the project flag is disabled", async () => {
    vi.stubGlobal("fetch", vi.fn(async (path: string) => path.endsWith("/spaces")
      ? Response.json({ spaces: [spaceA] })
      : Response.json({ error: "disabled" }, { status: 503 })));
    render(<HumanSpaceContents account="synthetic-account" user="synthetic-member" />);
    expect(await screen.findByText("Space project reads are disabled.")).toBeInTheDocument();
    expect(screen.queryByText(projectA.name)).not.toBeInTheDocument();
  });
});
