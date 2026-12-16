import { useEffect, useRef, useState, type ReactNode } from "react";
import { Link } from "react-router";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { parseMagicFragment, type SignInMethods } from "@pm/core";

type Named = { id: string; name: string; role: string };
type Profile = { accounts: Named[]; invitations: Named[]; who: string };
type SiteInvite = { email: string; status: "invited" | "active" | "suspended"; admin: boolean; workspaces: number; expires: string };
type Site = { canCreate: boolean; workspaces: number; used: number; admin: boolean; invites?: SiteInvite[] };
type Account = {
  spaces: Named[];
  agents?: { id: string; name: string; active: boolean }[];
  people?: { person: string; role: string; email: string }[];
  pending?: { id: string; email: string }[];
  members?: { person: string; space: string; role: string }[];
  keys?: { id: string; agent: string; start: string; environment: string; task: string; revoked: boolean;
    cutoff: string; lastRequest: string | null; grants: {space:string;action:string}[] | null }[];
};
type RecordRow = { id: string; title: string; body: string };
const select = "block mt-1 w-full rounded-md border bg-background p-2";
const row = "flex flex-wrap items-center gap-3";
const card = "rounded-xl border bg-card p-5 space-y-4 min-w-0";
const messages: Record<number,string> = {
  401:"Sign in again or check your code.",403:"This action needs a different role.",
  404:"That item is unavailable.",409:"Conflicting change. Refresh and try again.",
  429:"Too many requests. Try again in a minute.",503:"Private access is unavailable. Contact the operator.",
};

async function call<T>(path: string, body?: object, signal?: AbortSignal): Promise<T> {
  const res = await fetch("/api/v2/"+path,{
    method:body ? "POST" : "GET", credentials:"same-origin", redirect:"error", cache:"no-store", signal,
    headers:body ? {"content-type":"application/json"} : {}, body:JSON.stringify(body),
  });
  if (!res.ok) {
    if (res.status === 503 && path === "me" && (await res.json().catch(()=>null))?.error === "disabled") {
      throw new Error("Private spaces are disabled on this site. The API guide is available for review.");
    }
    if (res.status === 401 && path !== "me" && !path.startsWith("auth/")) window.dispatchEvent(new Event("private-expired"));
    throw new Error(messages[res.status] ?? "Check your input and try again.");
  }
  return res.json();
}

function useRead<T>(path: string | null, revision: number) {
  const [data,set] = useState<T>();
  const [error,fail] = useState("");
  useEffect(()=>{
    const controller = new AbortController();
    set(undefined);
    fail("");
    if (path === null) return;
    call<T>(path,undefined,controller.signal).then(result=>{
      if (!controller.signal.aborted) set(result);
    }).catch(e=>{ if (!controller.signal.aborted) fail(e.message); });
    return ()=>controller.abort();
  },[path,revision]);
  return { data,error };
}

function Submit({ children, label, run }: { children?:ReactNode; label:string; run:(values:FormData)=>Promise<void> }) {
  const [busy,setBusy] = useState(false);
  const [error,fail] = useState("");
  return <form className="space-y-3" onSubmit={async event=>{
    event.preventDefault();
    setBusy(true);
    fail("");
    const form = event.currentTarget;
    try { await run(new FormData(form)); form.reset(); }
    catch (e) { fail(e instanceof Error ? e.message : "Request failed"); }
    finally { setBusy(false); }
  }}>
    {children}
    <Button type="submit" disabled={busy}>{label}</Button>
    {error && <p role="alert">{error}</p>}
  </form>;
}

/** Where to return after signing in: this page, without any fragment. */
const here = () => location.pathname + location.search.replace(/[?&]signin=failed/, "");

function Login({ refresh }: { refresh:()=>void }) {
  const [email,setEmail] = useState("");
  const [sent,setSent] = useState("");
  const [problem,setProblem] = useState("");
  const {data:methods,error} = useRead<SignInMethods>("auth/methods",0);
  const failed = new URLSearchParams(location.search).get("signin") === "failed";
  return <section className={card}>
    <h2 className="text-lg font-semibold">Sign in by invitation</h2>
    <p className="text-muted-foreground">Projects is invite-only. Use the email address your invitation was sent to.</p>
    {failed && <p role="alert">That sign-in did not complete. The link may have expired or been used, or the address is not invited.</p>}
    {(error || problem) && <p role="alert">{error || problem}</p>}
    {sent && <p role="status">If {sent} is invited, a sign-in link is on its way. It works once within 15 minutes.</p>}
    {methods?.google && <Button type="button" variant="outline" className="w-full" onClick={async()=>{
      const {url} = await call<{url:string}>("auth/google",{next:here()});
      location.assign(url);
    }}>Continue with Google</Button>}
    {email ? <Submit label="Verify code" run={async form=>{
      await call("auth/verify",{email,code:form.get("code")});
      refresh();
    }}>
      <label className="block">Eight-digit code for {email}<Input required name="code" autoComplete="one-time-code" inputMode="numeric" pattern="[0-9]{8}" /></label>
      <Button type="button" variant="ghost" onClick={()=>setEmail("")}>Start over</Button>
    </Submit> : (methods?.link || methods?.code) && <form className="space-y-3" onSubmit={async event=>{
      event.preventDefault();
      const submitter = (event.nativeEvent as SubmitEvent).submitter as HTMLButtonElement | null;
      const address = String(new FormData(event.currentTarget).get("email"));
      const useLink = methods.link && submitter?.value !== "code";
      setProblem("");
      try {
        if (useLink) { await call("auth/link",{email:address,next:here()}); setSent(address); }
        else { await call("auth/code",{email:address}); setEmail(address); }
      } catch (e) { setSent(""); setProblem(e instanceof Error ? e.message : "Request failed"); }
    }}>
      <label className="block">Invited email<Input required name="email" autoComplete="email" type="email" /></label>
      <div className={row}>
        {methods.link && <Button type="submit" value="link">Email me a sign-in link</Button>}
        {methods.code && <Button type="submit" value="code" variant={methods.link ? "ghost" : "default"}>Send code</Button>}
      </div>
    </form>}
    {methods && !methods.link && !methods.code && !methods.google && <p>No sign-in method is configured yet.</p>}
  </section>;
}

/** Opened from an emailed link: the token is in the fragment, spent only when the person continues. */
function MagicLink({ token, next, done }: { token:string; next:string; done:()=>void }) {
  return <section className={card}>
    <h2 className="text-lg font-semibold">Finish signing in</h2>
    <p>Continue to sign in on this device. The link works once.</p>
    <Submit label="Continue" run={async()=>{
      try { await call("auth/magic",{token}); }
      catch { throw new Error("This sign-in link has expired or was already used. Request a new one."); }
      history.replaceState(null,"",next);
      done();
    }}/>
  </section>;
}

/** First run for an invited friend: a workspace, its first space and first project in one step. */
function CreateWorkspace({ first, done }: { first:boolean; done:(account:string)=>void }) {
  return <Submit label={first ? "Create workspace and project" : "Create workspace"} run={async form=>{
    const made = await call<{account:string;space:string}>("workspaces",{name:form.get("workspace"),space:form.get("space") || "Projects"});
    const title = String(form.get("project") ?? "").trim();
    if (title) await call("accounts/"+made.account+"/spaces/"+made.space+"/records",{title,body:"Created with the workspace.",kind:"project"});
    done(made.account);
  }}>
    <label className="block">Workspace name<Input required name="workspace" maxLength={100} placeholder="My studio"/></label>
    <label className="block">First space<Input name="space" maxLength={100} defaultValue="Projects"/></label>
    {first && <label className="block">First project<Input name="project" maxLength={200} placeholder="Website relaunch"/></label>}
  </Submit>;
}

function SiteAdmin({ site, refresh }: { site:Site; refresh:()=>void }) {
  return <details className={card}>
    <summary className="cursor-pointer font-semibold">Invite friends to Projects</summary>
    <p className="text-muted-foreground">An invited friend can sign in and create their own workspaces. This never gives them access to yours.</p>
    <Submit label="Invite friend" run={async form=>{
      await call("site/invitations",{email:form.get("email"),workspaces:Number(form.get("workspaces"))});
      refresh();
    }}>
      <label className="block">Friend's email<Input type="email" required name="email"/></label>
      <label className="block">Workspaces they may create<Input type="number" name="workspaces" min={0} max={20} defaultValue={1}/></label>
    </Submit>
    {site.invites?.map(invite=><div key={invite.email} className={row}>
      <span>{invite.email} · {invite.status}{invite.admin ? " · site admin" : ""} · {invite.workspaces} workspace{invite.workspaces===1?"":"s"}</span>
      {invite.status==="suspended"
        ? <Submit label="Restore" run={async()=>{ await call("site/restore",{email:invite.email}); refresh(); }}/>
        : !invite.admin && <Submit label="Suspend and sign out" run={async()=>{ await call("site/suspend",{email:invite.email}); refresh(); }}/>}
    </div>)}
  </details>;
}

function Engineering({ path, admin }: {path:string;admin:boolean}) {
  const [revision,refresh] = useState(0);
  const {data,error} = useRead<{items:RecordRow[]}>(path+"queue",revision);
  const [submitted,setSubmitted] = useState("");
  return <details className="border-t pt-3 space-y-3">
    <summary>Engineering queue</summary>
    {error && <p role="alert">{error}</p>}
    {admin && <Submit label="Approve queue item" run={async form=>{
      await call(path+"queue",{...Object.fromEntries(form),approved:true});
      refresh(n=>n+1);
    }}>
      <label className="block">Queue title<Input required name="title" maxLength={100}/></label>
      <label className="block">Sanitized task<textarea required name="body" className={select} maxLength={12000}/></label>
      <label className="block"><input type="checkbox" required/> I approve sharing this task with all queue readers in this space.</label>
    </Submit>}
    {data?.items.map(item=><article key={item.id} className="space-y-2">
      <h3 className="font-medium">{item.title}</h3>
      <p className="whitespace-pre-wrap">{item.body}</p>
      <Submit label="Send private proposal" run={async form=>{
        await call(path+"proposals",{...Object.fromEntries(form),parent:item.id});
        setSubmitted(item.id);
        refresh(n=>n+1);
      }}>
        <label className="block">Proposal title<Input required name="title" maxLength={100}/></label>
        <label className="block">Proposed change<textarea required name="body" className={select} maxLength={12000}/></label>
      </Submit>
      {submitted===item.id && <p role="status">Sent to space admins.</p>}
    </article>)}
    {admin && <Review path={path} revision={revision}/>}
  </details>;
}

function Review({ path,revision }: {path:string;revision:number}) {
  const { data,error } = useRead<{items:(RecordRow & {parent:string})[]}>(path+"proposals",revision);
  return <>
    <h3 className="font-medium">Private proposals</h3>
    {error && <p role="alert">{error}</p>}
    {data?.items.map(item=><article key={item.id}>
      <strong>{item.title}</strong> · Task {item.parent}
      <p className="whitespace-pre-wrap">{item.body}</p>
    </article>)}
  </>;
}

function Audit({ path, revision }: {path:string;revision:number}) {
  const { data,error } = useRead<{events:{occurred:string;actor:string;operation:string;target:string|null}[]}>(path+"audit",revision);
  return <details className={card}>
    <summary>Recent account activity</summary>
    {error && <p role="alert">{error}</p>}
    <ol>{data?.events.map((event,index)=><li className="border-t py-2" key={index}>
      <time>{event.occurred}</time> · {event.actor} · {event.operation} {event.target}
    </li>)}</ol>
  </details>;
}

const issueCount = (n:number) => n+" direct "+(n===1?"issue":"issues");

type Preview = {checkpoint:string;issues:number;related:number;links:number;imported:boolean;blockers:string[]};
function MoveProject({path,project,source,done}:{
  path:string;project:RecordRow;source:Named;done:(message:string)=>void;
}) {
  const [open,setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  return <div className="mt-3">
    <Button ref={trigger} variant="outline" aria-expanded={open} aria-disabled={open} onClick={()=>setOpen(true)}>Move project</Button>
    {open && <MovePanel path={path} project={project} source={source} done={done}
      cancel={()=>{setOpen(false);trigger.current?.focus();}}/>}
  </div>;
}

function MovePanel({path,project,source,done,cancel}:{
  path:string;project:RecordRow;source:Named;done:(message:string)=>void;cancel:()=>void;
}) {
  const {data,error} = useRead<{spaces:Named[]}>(path+"destinations",0);
  const [destination,choose] = useState("");
  const [preview,review] = useState<Preview>();
  const [busy,setBusy] = useState(false);
  const [failure,fail] = useState("");
  const target = data?.spaces.find(s=>s.id===destination);
  const input = {id:project.id,destination};
  async function submit() {
    if (!target || busy) return;
    setBusy(true);
    fail("");
    try {
      if (!preview) review(await call<Preview>(path+"previewMove",input));
      else if (!preview.blockers.length) {
        const result = await call<{issues:number}>(path+"move",{...input,checkpoint:preview.checkpoint,approved:true});
        done(`Moved “${project.title}” and ${issueCount(result.issues)} to ${target.name}. Select that space to view them.`);
      }
    } catch (e) {
      review(undefined);
      fail(e instanceof Error ? e.message : "Check the current space before retrying.");
    } finally { setBusy(false); }
  }
  return <section className="mt-3 space-y-3 rounded-lg border p-3" aria-label={"Move "+project.title}>
    <p>From {source.name} · {source.id}</p>
    <p>Only spaces you administer in this account are available.</p>
    {error && <p role="alert">{error}</p>}
    {data?.spaces.length===0 && <p role="status">No other eligible spaces.</p>}
    <label className="block">Destination space
      <select autoFocus className={select} value={destination} disabled={busy}
        onChange={event=>{choose(event.target.value);review(undefined);fail("");}}>
        <option value="">Choose a destination</option>
        {data?.spaces.map(s=><option key={s.id} value={s.id}>{s.name} · {s.id}</option>)}
      </select>
    </label>
    {preview && target && <div role="status" className="space-y-2">
      {preview.blockers.length ? <>
        <strong>Move blocked. Nothing will change.</strong>
        <ul className="list-disc pl-5">{preview.blockers.map(reason=><li key={reason}>{reason}</li>)}</ul>
      </> : <p>Move “{project.title}” and {issueCount(preview.issues)} to <strong>{target.name}</strong>?
        Existing detail links still require access to both spaces.</p>}
      {preview.imported && <p>Imported snapshot · {preview.related} comments and history entries · {preview.links} internal references.
        Only a complete, verified snapshot can move. Source permissions stay where they are.</p>}
      <p>Other records, memberships, keys, provider connections and public summaries stay in place.</p>
    </div>}
    <div className={row}>
      {!preview?.blockers.length && <Button key={preview ? "confirm" : "preview"} disabled={!target || busy} onClick={submit}>
        {preview ? "Confirm move" : "Preview move"}
      </Button>}
      <Button variant="ghost" disabled={busy} onClick={cancel}>Cancel</Button>
    </div>
    {failure && <p role="alert">{failure}</p>}
  </section>;
}

function Space({ path, space, owner, onMove }: {path:string;space:Named;owner:boolean;onMove:()=>void}) {
  const [revision,refresh] = useState(0);
  const [kind,setKind] = useState("issue");
  const [result,report] = useState("");
  const [after,page] = useState("");
  const [projectsOnly,filter] = useState(false);
  const message = useRef<HTMLParagraphElement>(null);
  useEffect(()=>{ if (result) message.current?.focus(); },[result]);
  const {data,error} = useRead<{records:(RecordRow & {kind:string})[];next:string|null}>(
    path+"records?"+new URLSearchParams({...(after ? {after} : {}),...(projectsOnly ? {kind:"project"} : {})}),revision);
  return <section className={card}>
    <h2 className="text-lg font-semibold">{space.name} · {space.role}</h2>
    {error && <p role="alert">{error}</p>}
    {result && <p ref={message} tabIndex={-1} role="status">{result}</p>}
    {space.role !== "reader" && <Submit label={"Create "+kind} run={async values=>{
      await call(path+"records",{...Object.fromEntries(values),kind});
      setKind("issue");
      report("");
      page("");
      refresh(n=>n+1);
    }}>
      <label className="block">Record type<select className={select} value={kind} onChange={e=>setKind(e.target.value)}>
        <option value="issue">Issue</option><option value="project">Project</option>
      </select></label>
      {kind==="issue" && data?.records.some(r=>r.kind==="project") && <label className="block">
        Project on this page<select name="parent" className={select}>
          <option value="">No project</option>
          {data.records.filter(r=>r.kind==="project").map(r=><option key={r.id} value={r.id}>{r.title} · {r.id}</option>)}
        </select>
      </label>}
      <label className="block">Title<Input required name="title" maxLength={100}/></label>
      <label className="block">Description<textarea className={select} required name="body" maxLength={12000}/></label>
    </Submit>}
    <label className="block"><input type="checkbox" checked={projectsOnly}
      onChange={e=>{page("");filter(e.target.checked);}}/> Show projects only</label>
    {data?.records.length === 0 && <p>{projectsOnly ? "No projects in this space." : "No records in this space."}</p>}
    {data?.records.map(item=><article key={item.id} className="border-t pt-3 [overflow-wrap:anywhere]" aria-label={item.title}>
      <p className="text-xs uppercase text-muted-foreground">{item.kind}</p>
      <h3 className="font-medium">{item.title}</h3><p className="whitespace-pre-wrap text-muted-foreground">{item.body}</p>
      {item.kind==="project" && <>
        <p className="text-xs text-muted-foreground">{item.id}</p>
        {owner && space.role==="admin" && <MoveProject path={path} source={space} project={item} done={text=>{
          report(text);page("");refresh(n=>n+1);onMove();
        }}/>}
      </>}
    </article>)}
    <div className={row}>
      {after && <Button variant="outline" onClick={()=>page("")}>First records</Button>}
      {data?.next && <Button variant="outline" onClick={()=>page(data.next!)}>Next records</Button>}
    </div>
    <Engineering path={path} admin={space.role==="admin"}/>
  </section>;
}

function AccountPanel({ account, who }: {account:Named;who:string}) {
  const path = "accounts/"+account.id+"/";
  const [revision,refresh] = useState(0);
  const [selected,choose] = useState("");
  const [moves,moved] = useState(0);
  const [secret,reveal] = useState("");
  const {data,error} = useRead<Account>(path+"account",revision);
  const owner = account.role === "owner";
  async function change(op:string,input:object) {
    const result = await call<{secret?:string}>(path+op,input);
    reveal(result.secret ?? "");
    refresh(n=>n+1);
  }
  const space = data?.spaces.find(s=>s.id===selected);
  return <>
    {error && <p role="alert">{error}</p>}
    {secret && <section className={card} role="status">
      <p>Save this key now. It is shown once.</p><code className="block break-all">{secret}</code>
      <Button onClick={()=>reveal("")}>Hide key</Button>
    </section>}
    {data && <>
      <label>Space<select className={select} value={selected} onChange={event=>{ reveal(""); choose(event.target.value); }}>
        <option value="">Choose a space</option>
        {data.spaces.map(s=><option key={s.id} value={s.id}>{s.name}</option>)}
      </select></label>
      {space?.role && <Space owner={owner} onMove={()=>moved(n=>n+1)} key={space.id} space={space} path={path+"spaces/"+space.id+"/"}/>}
      {data.people && <div className="grid gap-4 md:grid-cols-2">
        <section className={card}>
          <h2 className="text-lg font-semibold">Workspace access</h2>
          <Submit label="Create space" run={form=>change("spaces",Object.fromEntries(form))}>
            <label className="block">Space name<Input required name="name"/></label>
          </Submit>
          <Submit label="Invite" run={form=>{
            const input = Object.fromEntries(form) as Record<string,string>;
            const [space,access] = (input.grant ?? "").split(":");
            return change("invite",{email:input.email,role:input.role,...(space && access ? {space,access} : {})});
          }}>
            <label className="block">Email<Input type="email" required name="email"/></label>
            <label className="block">Workspace role<select name="role" className={select}><option>member</option>{owner && <><option>admin</option><option>owner</option></>}</select></label>
            <label className="block">Space access when they accept<select name="grant" className={select} defaultValue="">
              <option value="">None yet</option>
              {data.spaces.filter(s=>s.role==="admin").flatMap(s=>["reader","editor",...(owner ? ["admin"] : [])].map(access=>
                <option key={s.id+access} value={s.id+":"+access}>{s.name} · {access}</option>))}
            </select></label>
          </Submit>
          {data.pending?.map(invite=><div key={invite.id} className={row}>{invite.email} · pending
            {owner && <Submit label="Cancel invite" run={()=>change("cancel",{invite:invite.id})}/>}
          </div>)}
          {data.people.map(p=><div key={p.person} className="border-t pt-3 space-y-2">
            <p>{p.email} · {p.role}</p>
            {space && owner && <Submit label="Set space access" run={form=>change("membership",{person:p.person,space:space.id,role:form.get("role")})}>
              <label className="block">Access for {p.email}<select name="role" className={select}
                defaultValue={data.members?.find(m=>m.space===space.id && m.person===p.person)?.role ?? "none"}>
                <option>none</option><option>reader</option><option>editor</option><option>admin</option>
              </select></label>
            </Submit>}
            {owner && p.person!==who && <Submit label="Remove from workspace" run={()=>change("remove",{person:p.person})}/>}
          </div>)}
        </section>
        <section className={card}>
          <h2 className="text-lg font-semibold">Agents and keys</h2>
          <Submit label="Add agent" run={form=>change("agents",Object.fromEntries(form))}>
            <label className="block">Agent name<Input required name="name"/></label>
          </Submit>
          {data.agents?.map(agent=><div key={agent.id} className="space-y-3 border-t pt-3">
            <h3 className="font-semibold">{agent.name}{!agent.active && " · Disabled"}</h3>
            {agent.active && owner && <Submit label="Issue key" run={form=>{
              const grants = form.getAll("grant").map(value=>{
                const [space,action] = String(value).split("/");
                return {space,action};
              });
              if (!grants.length) throw Error("Select at least one action.");
              return change("keys",{agent:agent.id,environment:form.get("environment"),task:form.get("task"),grants});
            }}>
              <label className="block">Environment<Input required name="environment"/></label>
              <label className="block">Task<Input required name="task"/></label>
              {data.spaces.filter(s=>s.role==="admin").map(s=><fieldset key={s.id}>
                <legend>{s.name}</legend>
                <div className={row}>{["read","write","queue","propose","export","source","files","digest"].map(action=>
                  <label key={action}><input type="checkbox" name="grant" value={s.id+"/"+action}/> {action}</label>)}</div>
              </fieldset>)}
            </Submit>}
            {data.keys?.filter(k=>k.agent===agent.id).map(k=><div key={k.id} className="space-y-2">
              <p>{k.start}… · {k.environment} · {k.task}</p>
              <p>{k.grants?.map(g=>data.spaces.find(s=>s.id===g.space)?.name+" / "+g.action).join(", ")}</p>
              <p>Last use {k.lastRequest ?? "never"} · Expires {k.cutoff}</p>
              {k.revoked ? <p role="status">Revoked</p> : <div className={row}>
                {owner && <Submit label="Rotate" run={()=>change("rotate",{agent:agent.id,key:k.id})}/>}
                <Submit label="Revoke" run={()=>change("revoke",{key:k.id})}/>
              </div>}
            </div>)}
            {owner && space && agent.active && data.keys?.some(k=>k.agent===agent.id && k.grants?.some(g=>g.space===space.id)) &&
              <Submit label={"Remove all grants in "+space.name} run={()=>change("ungrant",{agent:agent.id,space:space.id})}/>}
            {agent.active && <Submit label="Disable agent" run={()=>change("disable",{agent:agent.id})}/>}
          </div>)}
        </section>
      </div>}
      {owner && <Audit path={path} revision={revision+moves}/>}
    </>}
  </>;
}

export default function SpacesPage() {
  const [revision,refresh] = useState(0);
  const [selected,choose] = useState("");
  const [magic,setMagic] = useState(()=>parseMagicFragment(location.hash));
  const {data,error} = useRead<Profile>("me",revision);
  const {data:site} = useRead<Site>(data ? "site" : null,revision);
  function reset() { choose(""); refresh(n=>n+1); }
  function broadcast() {
    const channel = new BroadcastChannel("pm-private");
    channel.postMessage("logout");
    channel.close();
    reset();
  }
  useEffect(()=>{
    // Keep the one-use token out of history and away from anything else on the page.
    if (location.hash) history.replaceState(null,"",location.pathname + location.search);
    const channel = new BroadcastChannel("pm-private");
    channel.onmessage = reset;
    window.addEventListener("private-expired",reset);
    window.addEventListener("pageshow",reset);
    return ()=>{
      channel.close();
      window.removeEventListener("private-expired",reset);
      window.removeEventListener("pageshow",reset);
    };
  },[]);
  const workspace = site;
  return <main className="mx-auto max-w-4xl space-y-5 p-5 text-sm [overflow-wrap:anywhere]">
    <nav className={row}><Link className="underline" to="/help">Projects help</Link><a href="/api/v2/guide" className="underline">Private API guide</a></nav>
    <h1 className="text-2xl font-semibold">Workspaces</h1>
    {magic && !data ? <MagicLink token={magic.token} next={magic.next} done={()=>{ setMagic(null); reset(); }}/>
      : error===messages[401] ? <Login refresh={reset}/> : error && <p role="alert">{error}</p>}
    {data && <div className="space-y-4">
      <div className={row}>
        <Submit label="Sign out" run={async()=>{ await call("auth/logout",{}); broadcast(); }}/>
        <Submit label="Sign out everywhere" run={async()=>{ await call("auth/logout-all",{}); broadcast(); }}/>
      </div>
      {data.invitations.map(invite=><div className={row} key={invite.id}>
        <span>Invitation to {invite.name} · {invite.role}</span>
        <Submit label="Accept invitation" run={async()=>{ await call("accept",{invite:invite.id}); reset(); }}/>
      </div>)}
      {workspace?.admin && <SiteAdmin site={workspace} refresh={reset}/>}
      {data.accounts.length===0 && workspace && (workspace.canCreate
        ? <section className={card}>
            <h2 className="text-lg font-semibold">Create your workspace</h2>
            <p className="text-muted-foreground">Your workspace is private to you until you invite collaborators.</p>
            <CreateWorkspace first done={account=>{ refresh(n=>n+1); choose(account); }}/>
          </section>
        : data.invitations.length===0 && <p role="status">No workspace yet. Ask a workspace owner to invite this email address.</p>)}
      {data.accounts.length>0 && <label className="block">Workspace<select className={select} value={selected} onChange={e=>choose(e.target.value)}>
        <option value="">Choose a workspace</option>
        {data.accounts.map(a=><option key={a.id} value={a.id}>{a.name}</option>)}
      </select></label>}
      {data.accounts.length>0 && workspace?.canCreate && <details className={card}>
        <summary className="cursor-pointer font-semibold">New workspace</summary>
        <CreateWorkspace first={false} done={account=>{ refresh(n=>n+1); choose(account); }}/>
      </details>}
      {data.accounts.filter(a=>a.id===selected).map(a=><AccountPanel key={a.id} account={a} who={data.who}/>)}
    </div>}
  </main>;
}
