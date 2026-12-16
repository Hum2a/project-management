import { useEffect, useState, type ReactNode } from "react";
import { Link } from "react-router";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

type Named = { id: string; name: string; role: string };
type Profile = { accounts: Named[]; invitations: Named[]; who: string };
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
    if (res.status === 401 && path !== "me" && path !== "auth/verify") window.dispatchEvent(new Event("private-expired"));
    throw new Error(messages[res.status] ?? "Check your input and try again.");
  }
  return res.json();
}

function useRead<T>(path: string, revision: number) {
  const [data,set] = useState<T>();
  const [error,fail] = useState("");
  useEffect(()=>{
    const controller = new AbortController();
    set(undefined);
    fail("");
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

function Login({ refresh }: { refresh:()=>void }) {
  const [email,setEmail] = useState("");
  return <section className={card}>
    <h2 className="text-lg font-semibold">Sign in by invitation</h2>
    {email ? <Submit label="Verify code" run={async form=>{
      await call("auth/verify",{email,code:form.get("code")});
      refresh();
    }}>
      <label className="block">Eight-digit code for {email}<Input required name="code" autoComplete="one-time-code" inputMode="numeric" pattern="[0-9]{8}" /></label>
      <Button type="button" variant="ghost" onClick={()=>setEmail("")}>Start over</Button>
    </Submit> : <Submit label="Send code" run={async form=>{
      const address = String(form.get("email"));
      await call("auth/code",{email:address});
      setEmail(address);
    }}>
      <label className="block">Invited email<Input required name="email" autoComplete="email" type="email" /></label>
    </Submit>}
  </section>;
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

function Space({ path, space }: {path:string;space:Named}) {
  const [revision,refresh] = useState(0);
  const {data,error} = useRead<{records:RecordRow[]}>(path+"records",revision);
  return <section className={card}>
    <h2 className="text-lg font-semibold">{space.name} · {space.role}</h2>
    {error && <p role="alert">{error}</p>}
    {space.role !== "reader" && <Submit label="Create issue" run={async values=>{
      await call(path+"records",Object.fromEntries(values));
      refresh(n=>n+1);
    }}>
      <label className="block">Title<Input required name="title" maxLength={100}/></label>
      <label className="block">Description<textarea className={select} required name="body" maxLength={12000}/></label>
    </Submit>}
    {data?.records.length === 0 && <p>No records in this space.</p>}
    {data?.records.map(item=><article key={item.id} className="border-t pt-3">
      <h3 className="font-medium">{item.title}</h3><p className="whitespace-pre-wrap text-muted-foreground">{item.body}</p>
    </article>)}
    <Engineering path={path} admin={space.role==="admin"}/>
  </section>;
}

function AccountPanel({ account, who }: {account:Named;who:string}) {
  const path = "accounts/"+account.id+"/";
  const [revision,refresh] = useState(0);
  const [selected,choose] = useState("");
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
      {space?.role && <Space key={space.id} space={space} path={path+"spaces/"+space.id+"/"}/>}
      {data.people && <div className="grid gap-4 md:grid-cols-2">
        <section className={card}>
          <h2 className="text-lg font-semibold">Account access</h2>
          <Submit label="Create space" run={form=>change("spaces",Object.fromEntries(form))}>
            <label className="block">Space name<Input required name="name"/></label>
          </Submit>
          <Submit label="Invite" run={form=>change("invite",Object.fromEntries(form))}>
            <label className="block">Email<Input type="email" required name="email"/></label>
            <label className="block">Account role<select name="role" className={select}><option>member</option>{owner && <><option>admin</option><option>owner</option></>}</select></label>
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
            {owner && p.person!==who && <Submit label="Remove from account" run={()=>change("remove",{person:p.person})}/>}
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
      {owner && <Audit path={path} revision={revision}/>}
    </>}
  </>;
}

export default function SpacesPage() {
  const [revision,refresh] = useState(0);
  const [selected,choose] = useState("");
  const {data,error} = useRead<Profile>("me",revision);
  function reset() { choose(""); refresh(n=>n+1); }
  useEffect(()=>{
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
  return <main className="mx-auto max-w-4xl space-y-5 p-5 text-sm [overflow-wrap:anywhere]">
    <nav className={row}><Link className="underline" to="/help">Projects help</Link><a href="/api/v2/guide" className="underline">Private API guide</a></nav>
    <h1 className="text-2xl font-semibold">Private spaces</h1>
    {error===messages[401] ? <Login refresh={reset}/> : error && <p role="alert">{error}</p>}
    {data && <div className="space-y-4">
      <Submit label="Sign out" run={async()=>{
        await call("auth/logout",{});
        const channel = new BroadcastChannel("pm-private");
        channel.postMessage("logout");
        channel.close();
        reset();
      }}/>
      {data.invitations.map(invite=><div className={row} key={invite.id}>
        <span>{invite.name} · {invite.role}</span>
        <Submit label="Accept invitation" run={async()=>{ await call("accept",{invite:invite.id}); reset(); }}/>
      </div>)}
      <label className="block">Account<select className={select} value={selected} onChange={e=>choose(e.target.value)}>
        <option value="">Choose an account</option>
        {data.accounts.map(a=><option key={a.id} value={a.id}>{a.name}</option>)}
      </select></label>
      {data.accounts.filter(a=>a.id===selected).map(a=><AccountPanel key={a.id} account={a} who={data.who}/>)}
    </div>}
  </main>;
}
