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
  it("opens only an explicitly selected ticket's bounded detail metadata and clears it on loss of access", async () => {
    let revoked=false;
    const calls:string[]=[];
    vi.stubGlobal("fetch",vi.fn(async(path:string,init?:RequestInit)=>{
      calls.push(path);expect(init?.method??"GET").toBe("GET");
      if(path.endsWith("/spaces"))return Response.json({spaces:[spaceA]});
      if(path.includes("/projects?"))return Response.json({projects:[projectA],nextOffset:null});
      if(path.includes("rehearsal=human-summary"))return Response.json({tickets:[{key:"PRJ-20",title:"Synthetic summary",status:"todo",updatedAt:null}],nextOffset:null});
      if(path.endsWith("/PRJ-20?rehearsal=human-detail"))return revoked?Response.json({error:"not found"},{status:404}):Response.json({ticket:{
        key:"PRJ-20",title:"Synthetic detail title",status:"todo",updatedAt:"2026-12-24T12:00:00.000Z",type:"bug",priority:1,
        estimate:7,dueDate:"2027-01-03",createdAt:"2026-12-20T12:00:00.000Z",completedAt:null,
        description:"Forbidden freeform description",raw:{secret:"Forbidden raw"},links:["Forbidden link"],attachments:["Forbidden attachment"]}});
      throw Error("unexpected route");
    }));
    render(<HumanSpaceContents account="synthetic-account" user="synthetic-member"/>);
    await screen.findByText(projectA.name);
    fireEvent.click(screen.getByRole("button",{name:"View ticket summaries for "+projectA.name}));
    await screen.findByText("Synthetic summary");
    expect(calls.filter(path=>path.includes("human-detail"))).toEqual([]);
    fireEvent.click(screen.getByRole("button",{name:"View details for PRJ-20"}));
    expect(await screen.findByText("Synthetic detail title")).toBeInTheDocument();
    expect(screen.getByText("2027-01-03")).toBeInTheDocument();
    expect(screen.getByText("7")).toBeInTheDocument();
    expect(screen.queryByText(/Forbidden/)).not.toBeInTheDocument();
    revoked=true;
    fireEvent.click(screen.getByRole("button",{name:"Refresh ticket details"}));
    expect(screen.queryByText("Synthetic detail title")).not.toBeInTheDocument();
    expect(await screen.findByRole("alert")).toHaveTextContent("no longer available");
    expect(screen.queryByText("2027-01-03")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button",{name:"Close ticket details"}));
    expect(screen.queryByRole("region",{name:"Selected native ticket details"})).not.toBeInTheDocument();
    expect(calls.filter(path=>path.includes("human-detail"))).toEqual([
      "/api/v2/accounts/synthetic-account/spaces/synthetic-space-a/projects/project-a/tickets/PRJ-20?rehearsal=human-detail",
      "/api/v2/accounts/synthetic-account/spaces/synthetic-space-a/projects/project-a/tickets/PRJ-20?rehearsal=human-detail",
    ]);
  });

  it("aborts stale selected details on ticket, project and space switch even if fetch ignores abort", async () => {
    const pending=new Map<string,{signal:AbortSignal|undefined;finish:(response:Response)=>void}>();
    vi.stubGlobal("fetch",vi.fn((path:string,init?:RequestInit)=>{
      if(path.endsWith("/spaces"))return Promise.resolve(Response.json({spaces:[spaceA,spaceB]}));
      if(path.includes("/synthetic-space-a/projects?"))return Promise.resolve(Response.json({projects:[projectA,projectB],nextOffset:null}));
      if(path.includes("/synthetic-space-b/projects?"))return Promise.resolve(Response.json({projects:[projectB],nextOffset:null}));
      if(path.includes("human-summary"))return Promise.resolve(Response.json({tickets:[{key:"PRJ-20",title:"First summary",status:"todo",updatedAt:null},{key:"PRJ-21",title:"Second summary",status:"todo",updatedAt:null}],nextOffset:null}));
      const key=path.includes("project-a")?(path.includes("PRJ-20")?"first":"second"):"project-b";
      return new Promise<Response>(resolve=>pending.set(key,{signal:init?.signal??undefined,finish:resolve}));
    }));
    const response=(key:string,title:string)=>Response.json({ticket:{key,title,status:"todo",updatedAt:null,type:"task",priority:1,estimate:null,dueDate:null,createdAt:null,completedAt:null}});
    render(<HumanSpaceContents account="synthetic-account" user="synthetic-member"/>);
    await screen.findByText(projectA.name);
    fireEvent.click(screen.getByRole("button",{name:"View ticket summaries for "+projectA.name}));
    await screen.findByText("First summary");
    fireEvent.click(screen.getByRole("button",{name:"View details for PRJ-20"}));
    await waitFor(()=>expect(pending.has("first")).toBe(true));
    fireEvent.click(screen.getByRole("button",{name:"View details for PRJ-21"}));
    await waitFor(()=>expect(pending.has("second")).toBe(true));
    expect(pending.get("first")?.signal?.aborted).toBe(true);
    pending.get("first")?.finish(response("PRJ-20","Stale ticket detail"));
    fireEvent.click(screen.getByRole("button",{name:"View ticket summaries for "+projectB.name}));
    expect(pending.get("second")?.signal?.aborted).toBe(true);
    pending.get("second")?.finish(response("PRJ-21","Stale project detail"));
    await screen.findByText("First summary");
    fireEvent.click(screen.getByRole("button",{name:"View details for PRJ-20"}));
    await waitFor(()=>expect(pending.has("project-b")).toBe(true));
    fireEvent.change(screen.getByLabelText("Your space membership"),{target:{value:spaceB.id}});
    expect(pending.get("project-b")?.signal?.aborted).toBe(true);
    pending.get("project-b")?.finish(response("PRJ-20","Stale space detail"));
    await screen.findByText(projectB.name);
    expect(screen.queryByText(/Stale .* detail/)).not.toBeInTheDocument();
    expect(screen.queryByRole("region",{name:"Selected native ticket details"})).not.toBeInTheDocument();
  });

  it("rejects a detail response for the wrong key and fails closed when detail rehearsal is disabled", async () => {
    let mismatch=false;
    vi.stubGlobal("fetch",vi.fn(async(path:string)=>{
      if(path.endsWith("/spaces"))return Response.json({spaces:[spaceA]});
      if(path.includes("/projects?"))return Response.json({projects:[projectA],nextOffset:null});
      if(path.includes("human-summary"))return Response.json({tickets:[{key:"PRJ-20",title:"First summary",status:"todo",updatedAt:null}],nextOffset:null});
      return mismatch?Response.json({ticket:{key:"PRJ-99",title:"Wrong key should not show",status:"todo",updatedAt:null,type:"task",priority:1,estimate:null,dueDate:null,createdAt:null,completedAt:null}})
        :Response.json({error:"disabled"},{status:503});
    }));
    render(<HumanSpaceContents account="synthetic-account" user="synthetic-member"/>);
    await screen.findByText(projectA.name);
    fireEvent.click(screen.getByRole("button",{name:"View ticket summaries for "+projectA.name}));
    await screen.findByText("First summary");
    fireEvent.click(screen.getByRole("button",{name:"View details for PRJ-20"}));
    expect(await screen.findByText("Native ticket details are disabled for this database.")).toBeInTheDocument();
    mismatch=true;
    fireEvent.click(screen.getByRole("button",{name:"Refresh ticket details"}));
    expect(await screen.findByRole("alert")).toHaveTextContent("Could not verify ticket detail access");
    expect(screen.queryByText("Wrong key should not show")).not.toBeInTheDocument();
  });
  it("native description is explicitly requested, rendered as inert text, bounded and cleared on denial", async () => {
    let revoked=false;
    const calls:string[]=[];
    const synthetic="<img src='https://example.invalid/fixture.png'/> <script>fixture</script> [link](https://example.invalid/fixture)";
    vi.stubGlobal("fetch",vi.fn(async(path:string,init?:RequestInit)=>{
      calls.push(path);expect(init?.method??"GET").toBe("GET");
      if(path.endsWith("/spaces"))return Response.json({spaces:[spaceA]});
      if(path.includes("/projects?"))return Response.json({projects:[projectA],nextOffset:null});
      if(path.includes("human-summary"))return Response.json({tickets:[{key:"PRJ-20",title:"Native summary",status:"todo",updatedAt:null}],nextOffset:null});
      if(path.includes("human-detail"))return Response.json({ticket:{key:"PRJ-20",title:"Metadata title",status:"todo",updatedAt:null,type:"task",priority:1,estimate:null,dueDate:null,createdAt:null,completedAt:null}});
      if(path.endsWith("/PRJ-20?rehearsal=human-body"))return revoked?Response.json({error:"not found"},{status:404}):
        Response.json({ticket:{key:"PRJ-20",body:synthetic,truncated:true,raw:"Excluded raw",attachments:["Excluded attachment"]}});
      throw Error("unexpected route");
    }));
    render(<HumanSpaceContents account="synthetic-account" user="synthetic-member"/>);
    await screen.findByText(projectA.name);
    fireEvent.click(screen.getByRole("button",{name:"View ticket summaries for "+projectA.name}));
    await screen.findByText("Native summary");
    fireEvent.click(screen.getByRole("button",{name:"View details for PRJ-20"}));
    await screen.findByText("Metadata title");
    expect(calls.filter(path=>path.includes("human-body"))).toEqual([]);
    fireEvent.click(screen.getByRole("button",{name:"Show native description"}));
    const region=await screen.findByRole("region",{name:"Selected native ticket description"});
    await waitFor(()=>expect(region.textContent?.includes(synthetic)).toBe(true));
    expect(region.querySelector("img,script,a")).toBeNull();
    expect(screen.queryByText(/Excluded raw|Excluded attachment/)).not.toBeInTheDocument();
    expect(screen.getByText(/Showing the first 4,000 characters/)).toBeInTheDocument();
    revoked=true;
    fireEvent.click(screen.getByRole("button",{name:"Refresh native description"}));
    expect(region.textContent?.includes(synthetic)).toBe(false);
    expect(await screen.findByRole("alert")).toHaveTextContent("no longer available");
    fireEvent.click(screen.getByRole("button",{name:"Hide native description"}));
    expect(screen.queryByRole("region",{name:"Selected native ticket description"})).not.toBeInTheDocument();
    expect(calls.filter(path=>path.includes("human-body"))).toEqual([
      "/api/v2/accounts/synthetic-account/spaces/synthetic-space-a/projects/project-a/tickets/PRJ-20?rehearsal=human-body",
      "/api/v2/accounts/synthetic-account/spaces/synthetic-space-a/projects/project-a/tickets/PRJ-20?rehearsal=human-body",
    ]);
  });

  it("native text requests are aborted and discarded on hide, ticket, project and space changes", async () => {
    const pending:{path:string;signal:AbortSignal|undefined;finish:(response:Response)=>void}[]=[];
    vi.stubGlobal("fetch",vi.fn((path:string,init?:RequestInit)=>{
      if(path.endsWith("/spaces"))return Promise.resolve(Response.json({spaces:[spaceA,spaceB]}));
      if(path.includes("/synthetic-space-a/projects?"))return Promise.resolve(Response.json({projects:[projectA,projectB],nextOffset:null}));
      if(path.includes("/synthetic-space-b/projects?"))return Promise.resolve(Response.json({projects:[projectB],nextOffset:null}));
      if(path.includes("human-summary"))return Promise.resolve(Response.json({tickets:[{key:"PRJ-20",title:"First summary",status:"todo",updatedAt:null},{key:"PRJ-21",title:"Second summary",status:"todo",updatedAt:null}],nextOffset:null}));
      const key=path.includes("PRJ-20")?"PRJ-20":"PRJ-21";
      if(path.includes("human-detail"))return Promise.resolve(Response.json({ticket:{key,title:"Metadata "+key,status:"todo",updatedAt:null,type:"task",priority:1,estimate:null,dueDate:null,createdAt:null,completedAt:null}}));
      return new Promise<Response>(resolve=>pending.push({path,signal:init?.signal??undefined,finish:resolve}));
    }));
    const stale=(i:number)=>{const req=pending[i]!;expect(req.signal?.aborted).toBe(true);req.finish(Response.json({ticket:{key:req.path.includes("PRJ-20")?"PRJ-20":"PRJ-21",body:"Stale confidential fixture "+i,truncated:false}}));};
    async function show(n:number,key:string) {
      await screen.findByText("Metadata "+key);
      fireEvent.click(screen.getByRole("button",{name:"Show native description"}));
      await waitFor(()=>expect(pending.length).toBe(n));
    }
    render(<HumanSpaceContents account="synthetic-account" user="synthetic-member"/>);
    await screen.findByText(projectA.name);
    fireEvent.click(screen.getByRole("button",{name:"View ticket summaries for "+projectA.name}));
    await screen.findByText("First summary");
    fireEvent.click(screen.getByRole("button",{name:"View details for PRJ-20"}));
    await show(1,"PRJ-20");
    fireEvent.click(screen.getByRole("button",{name:"Hide native description"}));stale(0);
    await show(2,"PRJ-20");
    fireEvent.click(screen.getByRole("button",{name:"View details for PRJ-21"}));stale(1);
    await show(3,"PRJ-21");
    fireEvent.click(screen.getByRole("button",{name:"View ticket summaries for "+projectB.name}));stale(2);
    await screen.findByText("First summary");
    fireEvent.click(screen.getByRole("button",{name:"View details for PRJ-20"}));
    await show(4,"PRJ-20");
    fireEvent.change(screen.getByLabelText("Your space membership"),{target:{value:spaceB.id}});stale(3);
    await screen.findByText(projectB.name);
    expect(screen.queryByText(/Stale confidential fixture/)).not.toBeInTheDocument();
    expect(screen.queryByRole("region",{name:"Selected native ticket description"})).not.toBeInTheDocument();
  });

  it("fails closed for malformed or excessive text and for a disabled description viewer", async () => {
    let mode:"disabled"|"wrong"|"oversize"="disabled";
    vi.stubGlobal("fetch",vi.fn(async(path:string)=>{
      if(path.endsWith("/spaces"))return Response.json({spaces:[spaceA]});
      if(path.includes("/projects?"))return Response.json({projects:[projectA],nextOffset:null});
      if(path.includes("human-summary"))return Response.json({tickets:[{key:"PRJ-20",title:"First summary",status:"todo",updatedAt:null}],nextOffset:null});
      if(path.includes("human-detail"))return Response.json({ticket:{key:"PRJ-20",title:"Metadata title",status:"todo",updatedAt:null,type:"task",priority:1,estimate:null,dueDate:null,createdAt:null,completedAt:null}});
      return mode==="disabled"?Response.json({error:"disabled"},{status:503}):Response.json({ticket:{key:mode==="wrong"?"PRJ-99":"PRJ-20",body:mode==="oversize"?"x".repeat(4001):"Wrong resource body",truncated:false}});
    }));
    render(<HumanSpaceContents account="synthetic-account" user="synthetic-member"/>);
    await screen.findByText(projectA.name);
    fireEvent.click(screen.getByRole("button",{name:"View ticket summaries for "+projectA.name}));
    await screen.findByText("First summary");
    fireEvent.click(screen.getByRole("button",{name:"View details for PRJ-20"}));
    await screen.findByText("Metadata title");
    fireEvent.click(screen.getByRole("button",{name:"Show native description"}));
    expect(await screen.findByText("Native descriptions are disabled for this database.")).toBeInTheDocument();
    mode="wrong";fireEvent.click(screen.getByRole("button",{name:"Refresh native description"}));
    expect(await screen.findByRole("alert")).toHaveTextContent("Could not verify native description access");
    expect(screen.queryByText("Wrong resource body")).not.toBeInTheDocument();
    mode="oversize";fireEvent.click(screen.getByRole("button",{name:"Refresh native description"}));
    expect(await screen.findByRole("alert")).toHaveTextContent("Could not verify native description access");
    expect(screen.queryByText("x".repeat(4001))).not.toBeInTheDocument();
  });
  it("native comments are explicitly requested as inert bounded text and cleared on denial", async () => {
    let revoked=false;
    const calls:string[]=[];
    const synthetic="<img src='https://example.invalid/fixture.png'/> <script>fixture</script> [link](https://example.invalid/fixture)";
    vi.stubGlobal("fetch",vi.fn(async(path:string,init?:RequestInit)=>{
      calls.push(path);expect(init?.method??"GET").toBe("GET");
      if(path.endsWith("/spaces"))return Response.json({spaces:[spaceA]});
      if(path.includes("/projects?"))return Response.json({projects:[projectA],nextOffset:null});
      if(path.includes("human-summary"))return Response.json({tickets:[{key:"PRJ-20",title:"Native summary",status:"todo",updatedAt:null}],nextOffset:null});
      if(path.includes("human-detail"))return Response.json({ticket:{key:"PRJ-20",title:"Metadata title",status:"todo",updatedAt:null,type:"task",priority:1,estimate:null,dueDate:null,createdAt:null,completedAt:null}});
      if(path.includes("human-comments"))return revoked?Response.json({error:"not found"},{status:404}):Response.json({comments:[
        {authorName:"Synthetic Author",authorAgent:"dot",body:synthetic,truncated:true,createdAt:"2027-01-02T03:04:05.000Z",raw:"Excluded raw",url:"https://example.invalid/private"},
        {authorName:null,authorAgent:"muse",body:"",truncated:false,createdAt:null},
      ],nextOffset:null});
      throw Error("unexpected route");
    }));
    render(<HumanSpaceContents account="synthetic-account" user="synthetic-member"/>);
    await screen.findByText(projectA.name);
    fireEvent.click(screen.getByRole("button",{name:"View ticket summaries for "+projectA.name}));
    await screen.findByText("Native summary");
    fireEvent.click(screen.getByRole("button",{name:"View details for PRJ-20"}));
    await screen.findByText("Metadata title");
    expect(calls.filter(path=>path.includes("human-comments"))).toEqual([]);
    fireEvent.click(screen.getByRole("button",{name:"Show native comments"}));
    const region=await screen.findByRole("region",{name:"Selected native ticket comments"});
    await waitFor(()=>expect(region.textContent?.includes(synthetic)).toBe(true));
    expect(region.querySelector("img,script,a")).toBeNull();
    expect(region.textContent).toContain("Synthetic Author · 2027-01-02T03:04:05.000Z");
    expect(region.textContent).toContain("muse · Unknown time");
    expect(region.textContent).toContain("Empty comment.");
    expect(region.textContent).toContain("Showing the first 2,000 characters of this comment.");
    expect(screen.queryByText(/Excluded raw|example\.invalid\/private/)).not.toBeInTheDocument();
    revoked=true;
    fireEvent.click(screen.getByRole("button",{name:"Refresh native comments"}));
    expect(region.textContent?.includes(synthetic)).toBe(false);
    expect(await screen.findByRole("alert")).toHaveTextContent("no longer available");
    fireEvent.click(screen.getByRole("button",{name:"Hide native comments"}));
    expect(screen.queryByRole("region",{name:"Selected native ticket comments"})).not.toBeInTheDocument();
    expect(calls.filter(path=>path.includes("human-comments"))).toEqual([
      "/api/v2/accounts/synthetic-account/spaces/synthetic-space-a/projects/project-a/tickets/PRJ-20/comments?rehearsal=human-comments&limit=20&offset=0",
      "/api/v2/accounts/synthetic-account/spaces/synthetic-space-a/projects/project-a/tickets/PRJ-20/comments?rehearsal=human-comments&limit=20&offset=0",
    ]);
  });

  it("native relations are explicit, key-only, paginated and cleared on denial", async () => {
    let revoked=false;
    const calls:string[]=[];
    vi.stubGlobal("fetch", vi.fn(async(path:string,init?:RequestInit)=>{
      calls.push(path);expect(init?.method??"GET").toBe("GET");
      if(path.endsWith("/spaces"))return Response.json({spaces:[spaceA]});
      if(path.includes("/projects?"))return Response.json({projects:[projectA],nextOffset:null});
      if(path.includes("human-summary"))return Response.json({tickets:[{key:"PRJ-20",title:"Native summary",status:"todo",updatedAt:null}],nextOffset:null});
      if(path.includes("human-detail"))return Response.json({ticket:{key:"PRJ-20",title:"Metadata title",status:"todo",updatedAt:null,type:"task",priority:1,estimate:null,dueDate:null,createdAt:null,completedAt:null}});
      if(path.includes("human-relations"))return revoked?Response.json({error:"not found"},{status:404}):Response.json({
        key:"PRJ-20",relations:[{key:path.endsWith("offset=20")?"PRJ-22":"PRJ-21",kind:"blockedBy",
          raw:"Excluded raw",url:"https://example.invalid/private"}],nextOffset:path.endsWith("offset=20")?null:20});
      throw Error("unexpected route");
    }));
    render(<HumanSpaceContents account="synthetic-account" user="synthetic-member"/>);
    await screen.findByText(projectA.name);
    fireEvent.click(screen.getByRole("button",{name:"View ticket summaries for "+projectA.name}));
    await screen.findByText("Native summary");
    fireEvent.click(screen.getByRole("button",{name:"View details for PRJ-20"}));
    await screen.findByText("Metadata title");
    expect(calls.filter(path=>path.includes("human-relations"))).toEqual([]);
    fireEvent.click(screen.getByRole("button",{name:"Show native relations"}));
    const panel=await screen.findByRole("region",{name:"Selected native ticket relations"});
    await waitFor(()=>expect(panel.textContent).toContain("Blocked by · PRJ-21"));
    expect(panel.querySelector("a,img,script")).toBeNull();
    expect(panel.textContent).not.toContain("Excluded raw");
    fireEvent.click(screen.getByRole("button",{name:"Load more native relations"}));
    await waitFor(()=>expect(panel.textContent).toContain("Blocked by · PRJ-22"));
    revoked=true;
    fireEvent.click(screen.getByRole("button",{name:"Refresh native relations"}));
    expect(panel.textContent).not.toContain("PRJ-21");
    expect(await screen.findByRole("alert")).toHaveTextContent("no longer available");
    expect(panel.textContent).not.toContain("PRJ-22");
    fireEvent.click(screen.getByRole("button",{name:"Hide native relations"}));
    expect(screen.queryByRole("region",{name:"Selected native ticket relations"})).not.toBeInTheDocument();
    expect(calls.filter(path=>path.includes("human-relations"))).toHaveLength(3);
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
