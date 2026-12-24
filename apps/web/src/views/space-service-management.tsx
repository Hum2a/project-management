import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { Link } from "react-router";
import { SettingsSection } from "@/components/settings-shell";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useConfirmDialog } from "@/components/ui/confirm-dialog";
import { useSession } from "@/lib/session";
import { HumanSpaceContents } from "./human-space-contents";

type Space = { id: string; name: string };
type Principal = { id: string; agentKey: string; label: string; disabledAt: string | null };
type Grant = { principalId: string; capabilities: string[] };
type Credential = { id: string; principalId: string; expiresAt: string; revokedAt: string | null };
type Audit = { id: string; action: string; target: string | null; actorUser: string | null; createdAt: string };
type Management = { principals: Principal[]; grants: Grant[]; credentials: Credential[]; audit: Audit[]; nextOffset: number | null };
const encode = encodeURIComponent;
const selectStyle = "w-full min-h-11 max-w-full rounded-md border border-input bg-background px-3 text-sm outline-none transition-all duration-200 focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50";
const date = (value: string) => new Date(value).toLocaleString();
const errorWords = "Request not completed. Refresh to check the current state before trying again. A key returned by a lost response cannot be recovered.";
async function call<T>(path: string, signal: AbortSignal, method = "GET", body?: object): Promise<T> {
  const response = await fetch(path, {
    method, signal, credentials: "same-origin", cache: "no-store",
    headers: body === undefined ? { accept: "application/json" } : { accept: "application/json", "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!response.ok) throw new Error("Request not completed");
  return await response.json() as T;
}
function Field({ name, label, children }: { name: string; label: string; children: ReactNode }) {
  return <div className="min-w-0 space-y-1.5"><Label htmlFor={name}>{label}</Label>{children}</div>;
}
function Row({ children }: { children: ReactNode }) {
  return <li className="min-w-0 rounded-md border border-border p-3 space-y-2 transition-all duration-200 focus-within:border-ring">{children}</li>;
}

export function SpaceServiceManagementPage() {
  const { session, signOut, switchAccount } = useSession();
  const [switching,setSwitching]=useState(false);
  const [sessionError,setSessionError]=useState("");
  async function changeAccount(id:string) {
    setSwitching(true);setSessionError("");
    try { await switchAccount(id);setSwitching(false); }
    catch {setSessionError("Could not confirm the active account. Reload the page before continuing.");}
  }
  async function logout() {
    setSwitching(true);setSessionError("");
    try {await signOut();}
    catch {setSessionError("Could not confirm sign-out. Reload the page before continuing.");}
  }
  const account = session.status === "signed-in" ? session.account : null;
  return <main className="h-dvh overflow-auto bg-background text-foreground">
    <div className="mx-auto flex max-w-4xl flex-col gap-4 px-4 py-6 sm:px-8">
      <header className="flex flex-wrap items-start justify-between gap-3 border-b border-border pb-4">
        <div className="min-w-0 space-y-1">
          <h1 className="text-2xl font-semibold tracking-tight">Private spaces</h1>
          <p className="text-sm text-muted-foreground">Human content and isolated service access · local rehearsal only</p>
        </div>
        {account && <Button variant="outline" className="min-h-11" disabled={switching} onClick={() => void logout()}>Sign out</Button>}
      </header>
      {session.status==="signed-in"&&session.accounts.length>1&&<Field name="active-rehearsal-account" label="Active account">
        <select id="active-rehearsal-account" className={selectStyle} disabled={switching} value={account?.id} onChange={e=>void changeAccount(e.target.value)}>
          {session.accounts.map(item=><option key={item.id} value={item.id}>{item.name}</option>)}
        </select>
      </Field>}
      {sessionError&&<p role="alert" className="text-sm text-destructive">{sessionError}</p>}
      {switching?<p role="status">Checking session…</p>:session.status === "signed-in" && account ? <>
        <HumanSpaceContents key={session.user.id + ":" + account.id} account={account.id} user={session.user.id} />
        {account.role === "owner" && <OwnerManagement key={"owner:" + session.user.id + ":" + account.id} account={account.id} accountName={account.name} />}
      </>:<div role="status" className="rounded-lg border border-border bg-card p-4">
        <p>Sign in to inspect your explicit private space memberships in a local rehearsal.</p>
        <Button asChild variant="link"><Link to="/settings/account" reloadDocument>Back to account settings</Link></Button>
      </div>}
    </div>
  </main>;
}

function OwnerManagement({ account, accountName }: {account:string; accountName:string}) {
  const base = "/api/v2/accounts/" + encode(account);
  const [state, setState] = useState<"loading"|"disabled"|"ready"|"failed">("loading");
  const [spaces,setSpaces] = useState<Space[]>([]);
  const [space,setSpace] = useState("");
  const [name,setName] = useState("");
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState("");
  const controller = useRef<AbortController|null>(null);
  const { requestConfirm, confirmDialog } = useConfirmDialog();
  async function readSpaces(signal:AbortSignal) {
    const result = await call<{spaces:Space[]}>(base+"/spaces/manage",signal);
    if(signal.aborted) return;
    setSpaces(result.spaces);
    setSpace(prev=>result.spaces.some(s=>s.id===prev)?prev:result.spaces[0]?.id??"");
    setState("ready");
  }
  useEffect(()=>{
    const ctl=new AbortController(); controller.current=ctl;
    void (async()=>{
      try {
        const status=await call<{enabled:boolean;accountId:string}>(base+"/service-management/status",ctl.signal);
        if (ctl.signal.aborted) return;
        if(status.enabled!==true||status.accountId!==account) { setState("disabled"); return; }
      } catch { if(!ctl.signal.aborted) setState("disabled"); return; }
      try { await readSpaces(ctl.signal); }
      catch { if(!ctl.signal.aborted) setState("failed"); }
    })();
    return ()=>ctl.abort();
  },[base,account]);
  async function create(event:FormEvent) {
    event.preventDefault();
    if(busy||!name.trim()||!controller.current) return;
    const ctl=controller.current;
    setBusy(true);setError("");
    try {
      if(!await requestConfirm({title:"Create empty private space?",description:"This creates an empty space in this account. It grants no membership or project access.",confirmLabel:"Create space"})||ctl.signal.aborted) return;
      const result=await call<{space:Space}>(base+"/spaces",ctl.signal,"POST",{name:name.trim()});
      if(ctl.signal.aborted) return;
      await readSpaces(ctl.signal);
      if(!ctl.signal.aborted){setSpace(result.space.id);setName("");}
    } catch {if(!ctl.signal.aborted)setError(errorWords);}
    finally {if(!ctl.signal.aborted)setBusy(false);}
  }
  if(state!=="ready") return <div role="status" className="rounded-lg border border-border bg-card p-4 space-y-2">
    <p>{state==="loading"?"Checking rehearsal access…":state==="failed"?"Rehearsal data is temporarily unavailable.":"Service key management is not enabled for this account and database."}</p>
    {state!=="loading" && <Button asChild variant="link"><Link to="/settings/account" reloadDocument>Back to account settings</Link></Button>}
  </div>;
  return <>
    <p className="rounded-lg border border-border bg-muted/40 p-3 text-sm">Account: <strong>{accountName}</strong>. Rehearsal keys are read-only for one explicitly granted space. Production issuance, general MCP, provider data and writes are disabled. Use dedicated synthetic fixtures here.</p>
    <SettingsSection title="Choose a space" description="Owners list management metadata only; this does not confer access to content.">
      {spaces.length>0 && <Field name="rehearsal-space" label="Private space"><select id="rehearsal-space" className={selectStyle} value={space} onChange={e=>setSpace(e.target.value)} disabled={busy}>{spaces.map(item=><option key={item.id} value={item.id}>{item.name}</option>)}</select></Field>}
      {spaces.length===0 && <p role="status" className="text-sm text-muted-foreground">No private spaces yet.</p>}
      <form onSubmit={event=>void create(event)} className="space-y-2">
        <Field name="rehearsal-space-name" label="New empty space name"><Input id="rehearsal-space-name" maxLength={100} required value={name} onChange={e=>setName(e.target.value)} disabled={busy} className="min-h-11"/></Field>
        <Button type="submit" variant="outline" disabled={busy||!name.trim()} className="min-h-11">Create empty space</Button>
      </form>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    </SettingsSection>
    {space && <SpaceManagement key={space} accountBase={base} space={space}/>}
    {confirmDialog}
  </>;
}

function SpaceManagement({accountBase,space}:{accountBase:string;space:string}) {
  const base=accountBase+"/spaces/"+encode(space)+"/service";
  const [data,setData]=useState<Management|null>(null);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  const [notice,setNotice]=useState("");
  const [agent,setAgent]=useState("");
  const [label,setLabel]=useState("");
  const [grantPrincipal,setGrantPrincipal]=useState("");
  const [keyPrincipal,setKeyPrincipal]=useState("");
  const [days,setDays]=useState("30");
  const [token,setToken]=useState<string|null>(null);
  const [revealed,setRevealed]=useState(false);
  const [copied,setCopied]=useState("");
  const ctlRef=useRef<AbortController|null>(null);
  const {requestConfirm,confirmDialog}=useConfirmDialog();
  function dismiss(){setToken(null);setRevealed(false);setCopied("");}
  async function load(signal:AbortSignal,offset=0) {
    const next=await call<Management>(base+"/manage?offset="+offset,signal);
    if(signal.aborted)return;
    setData(prior=>offset&&prior?{
      principals:[...prior.principals,...next.principals],grants:[...prior.grants,...next.grants],
      credentials:[...prior.credentials,...next.credentials],audit:[...prior.audit,...next.audit],nextOffset:next.nextOffset,
    }:next);
  }
  useEffect(()=>{
    const ctl=new AbortController();ctlRef.current=ctl;
    void load(ctl.signal).catch(()=>{if(!ctl.signal.aborted)setError(errorWords);});
    return ()=>ctl.abort();
  },[base]);
  async function reload(offset=0){
    const ctl=ctlRef.current;
    if(!ctl||busy)return;
    setBusy(true);setError("");setNotice("");
    try{await load(ctl.signal,offset);}
    catch{if(!ctl.signal.aborted){setData(null);setError(errorWords);}}
    finally{if(!ctl.signal.aborted)setBusy(false);}
  }
  async function mutate(path:string,method:string,body:object,title:string,description:string,returnsKey=false,destructive=false){
    const ctl=ctlRef.current;
    if(!ctl||busy)return;
    setBusy(true);setError("");setNotice("");
    try {
      const accepted=await requestConfirm({title,description,confirmLabel:"Continue",destructive});
      if(!accepted||ctl.signal.aborted)return;
      dismiss();
      const result=await call<{token?:string}>(path,ctl.signal,method,body);
      if(ctl.signal.aborted)return;
      if(returnsKey){
        if(typeof result.token!=="string"||!result.token.startsWith("pm_space_service_"))throw new Error("Invalid response");
        setToken(result.token);
      }
      setNotice("Change saved.");
      if(path===base+"/principals"){setAgent("");setLabel("");}
      await load(ctl.signal);
    } catch {if(!ctl.signal.aborted){setError(errorWords);setData(null);}}
    finally {if(!ctl.signal.aborted)setBusy(false);}
  }
  const principalName=(id:string)=>data?.principals.find(p=>p.id===id)?.label??id;
  const active=data?.principals.filter(p=>!p.disabledAt)??[];
  const readGrants=(data?.grants??[]).filter(g=>g.capabilities.length===1&&g.capabilities[0]==="read");
  const granted=active.filter(p=>readGrants.some(g=>g.principalId===p.id));
  const grantable=active.filter(p=>!data?.grants.some(g=>g.principalId===p.id));
  const validDays=Number.isInteger(Number(days))&&Number(days)>=1&&Number(days)<=90;
  return <div className="min-w-0 space-y-4">
    <div className="flex flex-wrap gap-2 items-center"><Button variant="outline" disabled={busy} onClick={()=>void reload()} className="min-h-11">Refresh access list</Button><span role="status" className="text-sm text-muted-foreground">{busy?"Working…":notice}</span></div>
    {error&&<p role="alert" className="rounded-md border border-destructive p-3 text-sm text-destructive">{error}</p>}
    {!data&&!error&&<p role="status">Loading this space’s access list…</p>}
    {data&&<>
      <OfficialKeys accountBase={accountBase} space={space} principals={active} grants={readGrants}/>
      <SettingsSection title="Service principals" description="Create an explicit read grant for the selected space. Creating a principal does not issue a key.">
        <form className="space-y-3" onSubmit={e=>{e.preventDefault();void mutate(base+"/principals","POST",{agentKey:agent,label},"Create principal with read access?", "The new principal receives read access to this space only. It cannot use any other space or legacy API.")}}>
          <Field label="Agent key" name="agent-key"><Input id="agent-key" value={agent} onChange={e=>setAgent(e.target.value)} minLength={1} maxLength={64} pattern="[a-z][a-z0-9-]*" required disabled={busy} className="min-h-11"/></Field>
          <Field label="Display label" name="agent-label"><Input id="agent-label" value={label} onChange={e=>setLabel(e.target.value)} maxLength={100} required disabled={busy} className="min-h-11"/></Field>
          <Button disabled={busy||!label.trim()||!agent||agent==="humza"} type="submit" className="min-h-11">Create principal and read grant</Button>
        </form>
        <ul className="bits-stagger space-y-2">{data.principals.map(p=><Row key={p.id}>
          <p className="font-medium break-words">{p.label} <span className="text-muted-foreground">({p.agentKey})</span></p>
          <p className="text-sm text-muted-foreground">{p.disabledAt?"Disabled":"Active"}</p>
          {!p.disabledAt&&<Button variant="outline" disabled={busy} className="min-h-11" onClick={()=>void mutate(accountBase+"/service-principals/"+encode(p.id)+"/disable","POST",{},"Disable principal across this account?","This disables "+p.label+" in every space of this account and revokes all its keys. This is not just a change to the selected space.",false,true)}>Disable principal across account</Button>}
        </Row>)}</ul>
      </SettingsSection>
      <SettingsSection title="Read grants" description="Only explicit grants give access. Existing write grants are not silently changed.">
        <form className="space-y-2" onSubmit={e=>{e.preventDefault();void mutate(base+"/grants/"+encode(grantPrincipal),"PUT",{},"Grant read access?","This grants "+principalName(grantPrincipal)+" read access to this space only.")}}>
          <Field label="Existing principal" name="grant-principal"><select id="grant-principal" value={grantPrincipal} onChange={e=>setGrantPrincipal(e.target.value)} className={selectStyle} disabled={busy||!grantable.length}><option value="">Choose a principal</option>{grantable.map(p=><option key={p.id} value={p.id}>{p.label}</option>)}</select></Field>
          <Button type="submit" variant="outline" disabled={busy||!grantable.some(p=>p.id===grantPrincipal)} className="min-h-11">Grant read access</Button>
        </form>
        <ul className="bits-stagger space-y-2">{data.grants.map(g=><Row key={g.principalId}>
          <p className="font-medium break-words">{principalName(g.principalId)}</p>
          <p className="text-sm">Permissions: {g.capabilities.join(", ")||"None"}</p>
          <Button variant="outline" disabled={busy} className="min-h-11" onClick={()=>void mutate(base+"/grants/"+encode(g.principalId),"DELETE",{},"Revoke this space grant?","All keys for this principal in this space are removed. Other spaces are not affected and old keys cannot be restored.",false,true)}>Revoke grant</Button>
        </Row>)}</ul>
      </SettingsSection>
      <SettingsSection title="Service keys" description="Read-only single-space keys expire in 1–90 days. Only the newly issued key can be copied. Existing keys are never revealed.">
        <form className="space-y-3" onSubmit={e=>{e.preventDefault();void mutate(base+"/credentials","POST",{principalId:keyPrincipal,expiresInDays:Number(days)},"Issue rehearsal key?","A synthetic read-only key for "+principalName(keyPrincipal)+" in this space will be shown once. Keep it in your secure local test client.",true)}}>
          <Field label="Read-granted principal" name="key-principal"><select id="key-principal" value={keyPrincipal} onChange={e=>setKeyPrincipal(e.target.value)} disabled={busy||!granted.length} className={selectStyle}><option value="">Choose a principal</option>{granted.map(p=><option key={p.id} value={p.id}>{p.label}</option>)}</select></Field>
          <Field label="Key expiry in days (including replacement keys)" name="key-expiry"><Input id="key-expiry" type="number" min={1} max={90} step={1} required value={days} onChange={e=>setDays(e.target.value)} disabled={busy} className="min-h-11"/></Field>
          <Button type="submit" disabled={busy||!validDays||!granted.some(p=>p.id===keyPrincipal)} className="min-h-11">Issue rehearsal key</Button>
        </form>
        <ul className="bits-stagger space-y-2">{data.credentials.map(k=><Row key={k.id}>
          <p className="font-medium break-words">{principalName(k.principalId)}</p>
          <p className="text-xs text-muted-foreground break-all">Key ID: {k.id}</p>
          <p className="text-sm">{k.revokedAt?"Revoked":Date.parse(k.expiresAt)<=Date.now()?"Expired":"Active"} · Expires {date(k.expiresAt)}</p>
          {!k.revokedAt&&<div className="flex flex-wrap gap-2">
            <Button disabled={busy||!validDays} variant="outline" className="min-h-11" onClick={()=>void mutate(base+"/credentials/"+encode(k.id)+"/rotate","POST",{expiresInDays:Number(days)},"Replace this key?","The old key is revoked atomically and a new read-only key for the same space is shown once.",true,true)}>Rotate key</Button>
            <Button disabled={busy} variant="outline" className="min-h-11" onClick={()=>void mutate(base+"/credentials/"+encode(k.id)+"/revoke","POST",{},"Revoke this key?","This key stops working. Other keys and grants are unchanged.",false,true)}>Revoke key</Button>
          </div>}
        </Row>)}</ul>
      </SettingsSection>
      <SettingsSection title="Management audit" description="Changes to access in this space, without key values or verifiers.">
        {data.audit.length===0&&<p className="text-sm text-muted-foreground">No management events yet.</p>}
        <ul className="bits-stagger space-y-2">{data.audit.map(a=><Row key={a.id}><p className="font-medium break-words">{a.action}</p><p className="text-xs text-muted-foreground break-all">{date(a.createdAt)} · {a.actorUser??"Unknown actor"} · {a.target??"No target"}</p></Row>)}</ul>
      </SettingsSection>
      {data.nextOffset!==null&&<Button variant="outline" className="min-h-11" disabled={busy} onClick={()=>void reload(data.nextOffset??0)}>Load more records</Button>}
    </>}
    {confirmDialog}
    <Dialog open={token!==null} onOpenChange={open=>{if(!open)dismiss();}}>
      <DialogContent className="max-w-[calc(100vw-2rem)] sm:max-w-lg">
        <DialogHeader><DialogTitle>Key issued once</DialogTitle><DialogDescription>Copy this synthetic key to your local rehearsal client and close this dialog. The raw key cannot be retrieved again.</DialogDescription></DialogHeader>
        {token&&<Field label="New rehearsal key" name="new-rehearsal-key"><Input id="new-rehearsal-key" type={revealed?"text":"password"} readOnly value={token} autoComplete="off" spellCheck={false}/></Field>}
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" className="min-h-11" onClick={()=>setRevealed(v=>!v)}>{revealed?"Hide key":"Reveal key"}</Button>
          <Button variant="outline" className="min-h-11" onClick={()=>{if(token&&navigator.clipboard)void navigator.clipboard.writeText(token).then(()=>setCopied("Copied.")).catch(()=>setCopied("Clipboard unavailable."));else setCopied("Clipboard unavailable.");}}>Copy key</Button>
          <span role="status" className="text-sm">{copied}</span>
        </div>
        <DialogFooter><Button className="min-h-11" onClick={dismiss}>Done</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  </div>;
}

type OfficialKey = {id:string;principalId:string;enabled:boolean;createdAt:string|null;expiresAt:string;lastUsedAt:string|null;revokedAt:string|null};
function OfficialKeys({accountBase,space,principals,grants}:{accountBase:string;space:string;principals:Principal[];grants:Grant[]}) {
  const base=accountBase+"/spaces/"+encode(space)+"/service/official-keys";
  const [state,setState]=useState<"loading"|"unavailable"|"ready">("loading");
  const [keys,setKeys]=useState<OfficialKey[]>([]);
  const [nextOffset,setNextOffset]=useState<number|null>(null);
  const [principal,setPrincipal]=useState("");
  const [days,setDays]=useState("30");
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  const [token,setToken]=useState<string|null>(null);
  const [revealed,setRevealed]=useState(false);
  const [copied,setCopied]=useState("");
  const ctlRef=useRef<AbortController|null>(null);
  const {requestConfirm,confirmDialog}=useConfirmDialog();
  const eligible=principals.filter(p=>grants.some(g=>g.principalId===p.id));
  const validDays=Number.isInteger(Number(days))&&Number(days)>=1&&Number(days)<=90;
  function dismiss(){setToken(null);setRevealed(false);setCopied("");}
  async function load(signal:AbortSignal,offset=0){
    const result=await call<{credentials:OfficialKey[];nextOffset:number|null}>(base+"?offset="+offset,signal);
    if(signal.aborted)return;
    setKeys(prior=>offset?[...prior,...result.credentials]:result.credentials);
    setNextOffset(result.nextOffset);
    setState("ready");
  }
  useEffect(()=>{
    const ctl=new AbortController();ctlRef.current=ctl;
    void load(ctl.signal).catch(()=>{if(!ctl.signal.aborted)setState("unavailable");});
    return ()=>{ctl.abort();ctlRef.current=null;};
  },[base]);
  async function refresh(offset=0){
    const ctl=ctlRef.current;if(!ctl||busy)return;
    setBusy(true);setError("");
    try{await load(ctl.signal,offset);}
    catch{if(!ctl.signal.aborted){setError(errorWords);setState("unavailable");}}
    finally{if(!ctl.signal.aborted)setBusy(false);}
  }
  async function mutate(action:"issue"|"rotate"|"revoke",id:string){
    const ctl=ctlRef.current;if(!ctl||busy)return;
    setBusy(true);setError("");
    try{
      const title=action==="issue"?"Issue official key?":action==="rotate"?"Rotate official key?":"Revoke official key?";
      const description=action==="issue"?"Issue a key for this explicitly read-granted principal and selected space only. The raw key is shown once.":action==="rotate"?"Atomically retire this key and issue a replacement for the same principal and space. The replacement is shown once.":"This key stops working. Other grants and keys remain unchanged.";
      if(!await requestConfirm({title,description,confirmLabel:"Continue",destructive:action!=="issue"})||ctl.signal.aborted)return;
      dismiss();
      const body=action==="issue"?{action,principalId:id,expiresInDays:Number(days)}:action==="rotate"?{action,keyId:id,expiresInDays:Number(days)}:{action,keyId:id};
      const result=await call<{token?:string}>(base,ctl.signal,"POST",body);
      if(ctl.signal.aborted)return;
      if(action!=="revoke"){
        if(typeof result.token!=="string"||!/^pm_space_service_plugin_[a-f0-9]{64}$/.test(result.token))throw new Error("Invalid response");
        setToken(result.token);
      }
      await load(ctl.signal);
    }catch{if(!ctl.signal.aborted){setError(errorWords);setState("unavailable");}}
    finally{if(!ctl.signal.aborted)setBusy(false);}
  }
  return <SettingsSection title="Official service keys" description="Separate Better Auth key lifecycle for this space. Available only when all server and database readiness gates are enabled; never use rehearsal keys here.">
    {state==="loading"&&<p role="status">Checking official key readiness…</p>}
    {state==="unavailable"&&<div className="space-y-2"><p role="status">Official key management is unavailable for this account and space. The lifecycle stays disabled until its separate readiness gates pass.</p><Button type="button" variant="outline" className="min-h-11" disabled={busy} onClick={()=>void refresh()}>Check official readiness again</Button></div>}
    {state==="ready"&&<div className="space-y-3">
      <p className="text-sm text-muted-foreground">Only explicitly read-granted active principals in this space can receive official keys. Existing key values cannot be retrieved.</p>
      <Button type="button" variant="outline" className="min-h-11" disabled={busy} onClick={()=>void refresh()}>Refresh official keys</Button>
      <form className="space-y-3" onSubmit={e=>{e.preventDefault();if(eligible.some(p=>p.id===principal)&&validDays)void mutate("issue",principal);}}>
        <Field name="official-principal" label="Explicitly read-granted principal"><select id="official-principal" className={selectStyle} value={principal} onChange={e=>setPrincipal(e.target.value)} disabled={busy||!eligible.length}><option value="">Choose a principal</option>{eligible.map(p=><option key={p.id} value={p.id}>{p.label}</option>)}</select></Field>
        <Field name="official-expiry" label="Official key expiry in days"><Input id="official-expiry" type="number" min={1} max={90} step={1} required className="min-h-11" value={days} disabled={busy} onChange={e=>setDays(e.target.value)}/></Field>
        <Button type="submit" className="min-h-11" disabled={busy||!validDays||!eligible.some(p=>p.id===principal)}>Issue official key</Button>
      </form>
      {keys.length===0&&<p className="text-sm text-muted-foreground">No official keys in this space.</p>}
      <ul className="bits-stagger space-y-2">{keys.map(k=><Row key={k.id}>
        <p className="font-medium break-words">{principals.find(p=>p.id===k.principalId)?.label??"Unknown principal"}</p>
        <p className="text-xs text-muted-foreground break-all">Key ID: {k.id}</p>
        <p className="text-sm">{k.revokedAt?"Revoked":Date.parse(k.expiresAt)<=Date.now()?"Expired":k.enabled?"Active":"Disabled"} · Expires {date(k.expiresAt)}</p>
        {!k.revokedAt&&<div className="flex flex-wrap gap-2"><Button type="button" variant="outline" className="min-h-11" disabled={busy||!validDays} onClick={()=>void mutate("rotate",k.id)}>Rotate official key</Button><Button type="button" variant="outline" className="min-h-11" disabled={busy} onClick={()=>void mutate("revoke",k.id)}>Revoke official key</Button></div>}
      </Row>)}</ul>
      {nextOffset!==null&&<Button type="button" variant="outline" className="min-h-11" disabled={busy} onClick={()=>void refresh(nextOffset)}>Load more official keys</Button>}
    </div>}
    {error&&<p role="alert" className="text-sm text-destructive">{error}</p>}
    {confirmDialog}
    <Dialog open={token!==null} onOpenChange={open=>{if(!open)dismiss();}}><DialogContent className="max-w-[calc(100vw-2rem)] sm:max-w-lg">
      <DialogHeader><DialogTitle>Official key shown once</DialogTitle><DialogDescription>Copy this key to your local synthetic rehearsal client, then close this dialog. The raw key cannot be retrieved again.</DialogDescription></DialogHeader>
      {token&&<Field name="new-official-key" label="New official key"><Input id="new-official-key" type={revealed?"text":"password"} readOnly value={token} autoComplete="off" spellCheck={false}/></Field>}
      <div className="flex flex-wrap gap-2"><Button type="button" variant="outline" className="min-h-11" onClick={()=>setRevealed(v=>!v)}>{revealed?"Hide key":"Reveal key"}</Button><Button type="button" variant="outline" className="min-h-11" onClick={()=>{if(token&&navigator.clipboard)void navigator.clipboard.writeText(token).then(()=>setCopied("Copied.")).catch(()=>setCopied("Clipboard unavailable."));else setCopied("Clipboard unavailable.");}}>Copy official key</Button><span role="status" className="text-sm">{copied}</span></div>
      <DialogFooter><Button type="button" className="min-h-11" onClick={dismiss}>Done</Button></DialogFooter>
    </DialogContent></Dialog>
  </SettingsSection>;
}
