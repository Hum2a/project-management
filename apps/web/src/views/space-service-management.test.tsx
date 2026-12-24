// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SpaceServiceManagementPage } from "./space-service-management";

const state=vi.hoisted(()=>({role:"owner",account:"acct-one",statusEnabled:true,officialEnabled:false,officialKeys:[] as unknown[]}));
vi.mock("@/lib/session",()=>({useSession:()=>({session:{
  status:"signed-in",user:{id:"u1",name:"Owner",email:"owner@example.test"},
  account:{id:state.account,name:"Fixture account",role:state.role},
  accounts:[],siteAdmin:false},signOut:vi.fn()})}));
const principal={id:"principal-a",agentKey:"dot",label:"Fixture principal",disabledAt:null};
const token="pm_space_service_only_a_synthetic_fixture";
const officialToken="pm_space_service_plugin_"+"a".repeat(64);
const officialId="00000000-0000-4000-8000-000000000111";
let calls:{path:string;method:string;body:unknown}[]=[];
beforeEach(()=>{
  state.role="owner";state.account="acct-one";state.statusEnabled=true;state.officialEnabled=false;state.officialKeys=[];calls=[];
  vi.stubGlobal("fetch",vi.fn(async(path:string,init?:RequestInit)=>{
    calls.push({path,method:init?.method??"GET",body:init?.body?JSON.parse(String(init.body)):null});
    if(path.endsWith("/spaces"))return Response.json({spaces:[]});
    if(path.endsWith("/service-management/status"))return Response.json({enabled:state.statusEnabled,accountId:state.account},{status:state.statusEnabled?200:503});
    if(path.endsWith("/spaces/manage"))return Response.json({spaces:[{id:"space-a",name:"Space A"},{id:"space-b",name:"Space B"}]});
    if(path.endsWith("/service/manage?offset=0"))return Response.json({principals:[principal],grants:[{principalId:principal.id,capabilities:["read"]}],credentials:[],audit:[],nextOffset:null});
    if(path.includes("/service/official-keys?"))return state.officialEnabled?Response.json({credentials:state.officialKeys,nextOffset:null}):Response.json({error:"disabled"},{status:503});
    if(path.endsWith("/service/official-keys"))return JSON.parse(String(init?.body)).action==="revoke"?Response.json({ok:true}):Response.json({key:{id:officialId,expiresAt:"2099-01-01T00:00:00Z"},token:officialToken},{status:201});
    if(path.endsWith("/service/credentials"))return Response.json({token},{status:201});
    return Response.json({ok:true});
  }));
});
afterEach(()=>vi.unstubAllGlobals());
const page=()=> <MemoryRouter><SpaceServiceManagementPage /></MemoryRouter>;
describe("Private space owner management",()=>{
  it("does not request owner management for a member",async()=>{
    state.role="member";render(page());
    expect(await screen.findByText(/No explicit private space memberships/)).toBeInTheDocument();
    expect(calls.map(c=>c.path)).toEqual(["/api/v2/accounts/acct-one/spaces"]);
  });
  it("checks readiness before querying space data; disabled accounts do not get controls",async()=>{
    state.statusEnabled=false;render(page());
    expect(await screen.findByText(/not enabled for this account and database/)).toBeInTheDocument();
    expect(calls.map(c=>c.path)).toContain("/api/v2/accounts/acct-one/service-management/status");
    expect(calls.map(c=>c.path)).not.toContain("/api/v2/accounts/acct-one/spaces/manage");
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
  it("gates the separate official lifecycle and does not issue when disabled",async()=>{
    render(page());
    expect(await screen.findByText(/Official key management is unavailable/)).toBeInTheDocument();
    expect(screen.queryByRole("button",{name:"Issue official key"})).not.toBeInTheDocument();
    expect(calls.filter(c=>c.path.endsWith("/service/official-keys")&&c.method==="POST")).toEqual([]);
  });
  it("issues an official key only for an explicit read grant, then clears one-time display",async()=>{
    state.officialEnabled=true;render(page());
    const issue=await screen.findByRole("button",{name:"Issue official key"});
    expect(issue).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Explicitly read-granted principal"),{target:{value:principal.id}});
    fireEvent.click(issue);
    fireEvent.click(await screen.findByRole("button",{name:"Continue"}));
    expect(await screen.findByLabelText("New official key")).toHaveValue(officialToken);
    fireEvent.click(screen.getByRole("button",{name:"Done"}));
    await waitFor(()=>expect(screen.queryByLabelText("New official key")).not.toBeInTheDocument());
    expect(calls.filter(c=>c.path.endsWith("/service/official-keys")&&c.method==="POST")).toEqual([{path:"/api/v2/accounts/acct-one/spaces/space-a/service/official-keys",method:"POST",body:{action:"issue",principalId:principal.id,expiresInDays:30}}]);
    expect(Object.values(localStorage).some(v=>String(v).includes(officialToken))).toBe(false);
    expect(Object.values(sessionStorage).some(v=>String(v).includes(officialToken))).toBe(false);
  });
  it("rotates and revokes only an inventoried official key",async()=>{
    state.officialEnabled=true;state.officialKeys=[{id:officialId,principalId:principal.id,enabled:true,createdAt:null,expiresAt:"2099-01-01T00:00:00Z",lastUsedAt:null,revokedAt:null}];
    render(page());
    fireEvent.click(await screen.findByRole("button",{name:"Rotate official key"}));
    fireEvent.click(await screen.findByRole("button",{name:"Continue"}));
    expect(await screen.findByLabelText("New official key")).toHaveValue(officialToken);
    fireEvent.click(screen.getByRole("button",{name:"Done"}));
    await waitFor(()=>expect(screen.getByRole("button",{name:"Revoke official key"})).not.toBeDisabled());
    fireEvent.click(screen.getByRole("button",{name:"Revoke official key"}));
    fireEvent.click(await screen.findByRole("button",{name:"Continue"}));
    await waitFor(()=>expect(calls.filter(c=>c.path.endsWith("/service/official-keys")&&c.method==="POST")).toHaveLength(2));
    expect(calls.filter(c=>c.path.endsWith("/service/official-keys")&&c.method==="POST").map(c=>c.body)).toEqual([{action:"rotate",keyId:officialId,expiresInDays:30},{action:"revoke",keyId:officialId}]);
  });
});
