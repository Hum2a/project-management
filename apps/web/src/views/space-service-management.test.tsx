// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SpaceServiceManagementPage } from "./space-service-management";

const state=vi.hoisted(()=>({role:"owner",account:"acct-one",statusEnabled:true}));
vi.mock("@/lib/session",()=>({useSession:()=>({session:{
  status:"signed-in",user:{id:"u1",name:"Owner",email:"owner@example.test"},
  account:{id:state.account,name:"Fixture account",role:state.role},
  accounts:[],siteAdmin:false},signOut:vi.fn()})}));
const principal={id:"principal-a",agentKey:"dot",label:"Fixture principal",disabledAt:null};
const token="pm_space_service_only_a_synthetic_fixture";
let calls:{path:string;method:string;body:unknown}[]=[];
beforeEach(()=>{
  state.role="owner";state.account="acct-one";state.statusEnabled=true;calls=[];
  vi.stubGlobal("fetch",vi.fn(async(path:string,init?:RequestInit)=>{
    calls.push({path,method:init?.method??"GET",body:init?.body?JSON.parse(String(init.body)):null});
    if(path.endsWith("/service-management/status"))return Response.json({enabled:state.statusEnabled,accountId:state.account},{status:state.statusEnabled?200:503});
    if(path.endsWith("/spaces/manage"))return Response.json({spaces:[{id:"space-a",name:"Space A"},{id:"space-b",name:"Space B"}]});
    if(path.endsWith("/service/manage?offset=0"))return Response.json({principals:[principal],grants:[{principalId:principal.id,capabilities:["read"]}],credentials:[],audit:[],nextOffset:null});
    if(path.endsWith("/service/credentials"))return Response.json({token},{status:201});
    return Response.json({ok:true});
  }));
});
afterEach(()=>vi.unstubAllGlobals());
const page=()=> <MemoryRouter><SpaceServiceManagementPage /></MemoryRouter>;
describe("Private space owner management",()=>{
  it("never requests account data for a member",()=>{
    state.role="member";render(page());
    expect(screen.getByText(/verified account owners/)).toBeInTheDocument();
    expect(calls).toEqual([]);
  });
  it("checks readiness before querying space data; disabled accounts do not get controls",async()=>{
    state.statusEnabled=false;render(page());
    expect(await screen.findByText(/not enabled for this account and database/)).toBeInTheDocument();
    expect(calls.map(c=>c.path)).toEqual(["/api/v2/accounts/acct-one/service-management/status"]);
    expect(screen.queryByRole("button",{name:"Issue rehearsal key"})).not.toBeInTheDocument();
  });
  it("removes a displayed raw key if the active account changes",async()=>{
    const view=render(page());
    fireEvent.change(await screen.findByLabelText("Read-granted principal"),{target:{value:principal.id}});
    fireEvent.click(screen.getByRole("button",{name:"Issue rehearsal key"}));
    fireEvent.click(await screen.findByRole("button",{name:"Continue"}));
    expect(await screen.findByLabelText("New rehearsal key")).toHaveValue(token);
    state.account="acct-two";
    view.rerender(page());
    await waitFor(()=>expect(screen.queryByLabelText("New rehearsal key")).not.toBeInTheDocument());
    await waitFor(()=>expect(calls.some(c=>c.path==="/api/v2/accounts/acct-two/spaces/manage")).toBe(true));
  });
  it("requires confirmation and shows key only until dialog closes",async()=>{
    render(page());
    const select=await screen.findByLabelText("Read-granted principal");
    fireEvent.change(select,{target:{value:principal.id}});
    fireEvent.click(screen.getByRole("button",{name:"Issue rehearsal key"}));
    await screen.findByRole("dialog");
    fireEvent.click(screen.getByRole("button",{name:"Cancel"}));
    await waitFor(()=>expect(screen.getByRole("button",{name:"Issue rehearsal key"})).not.toBeDisabled());
    expect(calls.filter(c=>c.method!=="GET")).toHaveLength(0);
    fireEvent.click(screen.getByRole("button",{name:"Issue rehearsal key"}));
    fireEvent.click(await screen.findByRole("button",{name:"Continue"}));
    const secret=await screen.findByLabelText("New rehearsal key");
    expect(secret).toHaveAttribute("type","password");
    expect(secret).toHaveValue(token);
    fireEvent.click(screen.getByRole("button",{name:"Reveal key"}));
    expect(secret).toHaveAttribute("type","text");
    fireEvent.click(screen.getByRole("button",{name:"Done"}));
    await waitFor(()=>expect(screen.queryByLabelText("New rehearsal key")).not.toBeInTheDocument());
    expect(calls.filter(c=>c.method!=="GET")).toEqual([{path:"/api/v2/accounts/acct-one/spaces/space-a/service/credentials",method:"POST",body:{principalId:principal.id,expiresInDays:30}}]);
    expect(Object.values(localStorage).some(v=>String(v).includes(token))).toBe(false);
    expect(Object.values(sessionStorage).some(v=>String(v).includes(token))).toBe(false);
  });
});
