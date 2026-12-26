import { useEffect, useRef, useState } from "react";
import { isTicketType, parseTicketDueDate, parseTicketEstimate, priorityLabel, ticketTypeLabel, TICKET_STATUSES, type TicketType } from "@pm/core";
import { SettingsSection } from "@/components/settings-shell";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";

type Membership = { id: string; name: string; role: "reader" | "editor" | "admin" };
type Project = { id: string; name: string | null; state: string | null };
type ViewState = "loading" | "ready" | "unavailable" | "denied" | "error";
type TicketSummary = { key: string; title: string | null; status: string; updatedAt: string | null };
type TicketBody = { key:string; body:string; truncated:boolean };
const relationLabels = { blocks: "Blocks", blockedBy: "Blocked by", related: "Related", duplicateOf: "Duplicate of", duplicates: "Duplicate" } as const;
type TicketRelation = { key: string; kind: keyof typeof relationLabels };
type TicketComment = { authorName: string | null; authorAgent: string | null; body: string; truncated: boolean; createdAt: string | null };
type TicketDetail = TicketSummary & { type: TicketType | null; priority: number | null; estimate: number | null; dueDate: string | null; createdAt: string | null; completedAt: string | null };
const selectClass = "min-h-11 w-full rounded-md border border-input bg-background px-3 text-sm outline-none transition-all duration-200 focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50";

async function read<T>(path: string, signal: AbortSignal): Promise<T> {
  const response = await fetch(path, { signal, credentials: "same-origin", cache: "no-store", headers: { accept: "application/json" } });
  if (!response.ok) throw new Error(response.status === 503 ? "unavailable" : response.status === 404 || response.status === 401 || response.status === 403 ? "denied" : "error");
  return await response.json() as T;
}

/** Only personal, explicit memberships are listed. Never use owner control-plane
 * space metadata to seed the content selector. Its selected account and space
 * are request paths, not authority: the Worker rechecks membership on every read. */
export function HumanSpaceContents({ account, user }: { account: string; user: string }) {
  const [state, setState] = useState<ViewState>("loading");
  const [memberships, setMemberships] = useState<Membership[]>([]);
  const [space, setSpace] = useState("");
  const [revision, setRevision] = useState(0);
  const base = "/api/v2/accounts/" + encodeURIComponent(account) + "/spaces";
  useEffect(() => {
    const ctl = new AbortController();
    void read<{ spaces: Membership[] }>(base, ctl.signal).then(result => {
      if (ctl.signal.aborted) return;
      setMemberships(result.spaces);
      setSpace(previous => result.spaces.some(item => item.id === previous) ? previous : result.spaces[0]?.id ?? "");
      setState("ready");
    }).catch(error => { if (!ctl.signal.aborted) setState(error instanceof Error && error.message === "unavailable" ? "unavailable" : "error"); });
    return () => ctl.abort();
  }, [base, user, revision]);
  function refresh() {
    setMemberships([]); setSpace(""); setState("loading"); setRevision(value => value + 1);
  }
  const selected = memberships.find(item => item.id === space);
  return <SettingsSection title="Your private space content" description="Read-only local rehearsal of your own explicit memberships and mapped project metadata and selected native ticket summaries. Account owner or admin status does not grant content access.">
    <div className="space-y-3">
      {state === "loading" && <p role="status">Checking your current space memberships…</p>}
      {state === "unavailable" && <p role="status">Private space content is disabled for this account and database.</p>}
      {state === "error" && <p role="alert">Could not verify your memberships. Refresh before reading any space content.</p>}
      {state === "ready" && <>
        <p className="text-sm text-muted-foreground">Active account: {account}. These are only spaces you currently belong to.</p>
        {memberships.length === 0 ? <p role="status" className="text-sm">No explicit private space memberships in this account.</p> : <>
          <div className="space-y-1.5"><Label htmlFor="human-content-space">Your space membership</Label>
            <select id="human-content-space" className={selectClass} value={space} onChange={event => setSpace(event.target.value)}>
              {memberships.map(item => <option key={item.id} value={item.id}>{item.name} · {item.role}</option>)}
            </select>
          </div>
          {selected && <p className="text-sm">Current role in this space: <strong>{selected.role}</strong></p>}
          {selected && <SpaceProjects key={account + ":" + user + ":" + selected.id} base={base} space={selected.id} />}
        </>}
      </>}
      <Button type="button" variant="outline" className="min-h-11" onClick={refresh} disabled={state === "loading"}>Refresh my memberships</Button>
    </div>
  </SettingsSection>;
}

function SpaceProjects({ base, space }: { base: string; space: string }) {
  const [state, setState] = useState<ViewState>("loading");
  const [projects, setProjects] = useState<Project[]>([]);
  const [selectedProject, setSelectedProject] = useState("");
  const [nextOffset, setNextOffset] = useState<number | null>(null);
  const [revision, setRevision] = useState(0);
  const [busy, setBusy] = useState(false);
  const moreRef = useRef<AbortController | null>(null);
  const path = base + "/" + encodeURIComponent(space) + "/projects";
  useEffect(() => () => moreRef.current?.abort(), [path]);
  useEffect(() => {
    const ctl = new AbortController();
    void read<{ projects: Project[]; nextOffset: number | null }>(path + "?limit=50&offset=0", ctl.signal).then(result => {
      if (ctl.signal.aborted) return;
      setProjects(result.projects); setNextOffset(result.nextOffset); setState("ready");
    }).catch(error => { if (!ctl.signal.aborted) setState(error instanceof Error && error.message === "unavailable" ? "unavailable" : "error"); });
    return () => ctl.abort();
  }, [path, revision]);
  function refresh() { moreRef.current?.abort(); setBusy(false); setSelectedProject(""); setProjects([]); setNextOffset(null); setState("loading"); setRevision(value => value + 1); }
  async function more() {
    if (busy || nextOffset === null) return;
    const ctl = new AbortController();
    moreRef.current = ctl;
    setBusy(true);
    try {
      const result = await read<{ projects: Project[]; nextOffset: number | null }>(path + "?limit=50&offset=" + nextOffset, ctl.signal);
      if (ctl.signal.aborted) return;
      setProjects(current => [...current, ...result.projects]); setNextOffset(result.nextOffset);
    } catch { if (!ctl.signal.aborted) { setProjects([]); setSelectedProject(""); setNextOffset(null); setState("error"); } }
    finally { if (!ctl.signal.aborted) setBusy(false); if (moreRef.current === ctl) moreRef.current = null; }
  }
  return <section aria-label="Mapped projects in selected space" className="space-y-3 rounded-lg border border-border p-3 transition-all duration-200 focus-within:border-ring">
    <h3 className="font-medium">Mapped projects in this space</h3>
    {state === "loading" && <p role="status">Checking mapped projects…</p>}
    {state === "unavailable" && <p role="status">Space project reads are disabled.</p>}
    {state === "error" && <p role="alert">Could not verify project access. Refresh this space before reading projects.</p>}
    {state === "ready" && <>
      {projects.length === 0 && <p className="text-sm text-muted-foreground">No mapped projects visible in this space.</p>}
      <ul className="bits-stagger space-y-2">{projects.map(item => <li key={item.id} className="rounded-md border border-border p-3 transition-all duration-200 hover:border-ring">
        <p className="font-medium break-words">{item.name ?? "Unnamed project"}</p>
        <p className="text-xs text-muted-foreground break-all">Project ID: {item.id}</p>
        <p className="text-sm text-muted-foreground">{item.state ?? "No state"}</p>
        <Button type="button" size="sm" variant="outline" className="mt-2 min-h-11"
          aria-pressed={selectedProject === item.id}
          aria-label={"View ticket summaries for " + (item.name ?? "Unnamed project")}
          onClick={() => setSelectedProject(item.id)}>View ticket summaries</Button>
      </li>)}</ul>
      {projects.some(item => item.id === selectedProject) && <SpaceTicketSummaries key={path + ":" + selectedProject}
        path={path + "/" + encodeURIComponent(selectedProject) + "/tickets"}
        projectName={projects.find(item => item.id === selectedProject)?.name ?? "Unnamed project"} />}
      {nextOffset !== null && <Button type="button" variant="outline" className="min-h-11" disabled={busy} onClick={() => void more()}>{busy ? "Loading…" : "Load more mapped projects"}</Button>}
    </>}
    <Button type="button" variant="outline" className="min-h-11" onClick={refresh} disabled={state === "loading"}>Refresh selected space</Button>
  </section>;
}


/** Reject malformed pages and retain only the four reviewed summary fields.
 * Membership, project assignment, source filtering and account isolation are
 * enforced by the existing restricted Worker query, never the client. */
async function readTickets(path: string, offset: number, signal: AbortSignal) {
  const result = await read<{ tickets: TicketSummary[]; nextOffset: number | null }>(
    path + "?rehearsal=human-summary&limit=50&offset=" + offset, signal);
  if (!Array.isArray(result.tickets) || result.tickets.length > 50 ||
    (result.nextOffset !== null && (!Number.isInteger(result.nextOffset) || result.nextOffset <= offset || result.nextOffset > 10000))) {
    throw new Error("invalid response");
  }
  const tickets = result.tickets.map(item => {
    if (!item || typeof item.key !== "string" || !/^PRJ-[1-9]\d{0,9}$/.test(item.key) ||
      (item.title !== null && typeof item.title !== "string") || typeof item.status !== "string" ||
      (item.updatedAt !== null && typeof item.updatedAt !== "string")) throw new Error("invalid response");
    return { key: item.key, title: item.title, status: item.status, updatedAt: item.updatedAt };
  });
  return { tickets, nextOffset: result.nextOffset };
}

function ticketError(error: unknown): ViewState {
  return error instanceof Error && (error.message === "unavailable" || error.message === "denied")
    ? error.message : "error";
}

function SpaceTicketSummaries({ path, projectName }: { path: string; projectName: string }) {
  const [state, setState] = useState<ViewState>("loading");
  const [tickets, setTickets] = useState<TicketSummary[]>([]);
  const [selectedKey, setSelectedKey] = useState("");
  const [nextOffset, setNextOffset] = useState<number | null>(null);
  const [revision, setRevision] = useState(0);
  const [busy, setBusy] = useState(false);
  const moreRef = useRef<AbortController | null>(null);
  const initialRef = useRef<AbortController | null>(null);
  useEffect(() => () => { initialRef.current?.abort(); moreRef.current?.abort(); }, [path]);
  useEffect(() => {
    const ctl = new AbortController();
    initialRef.current = ctl;
    void readTickets(path, 0, ctl.signal).then(result => {
      if (ctl.signal.aborted) return;
      setTickets(result.tickets); setNextOffset(result.nextOffset); setState("ready");
    }).catch(error => {
      if (!ctl.signal.aborted) { setTickets([]); setSelectedKey(""); setNextOffset(null); setState(ticketError(error)); }
    });
    return () => ctl.abort();
  }, [path, revision]);
  function refresh() {
    initialRef.current?.abort(); moreRef.current?.abort(); moreRef.current = null;
    setBusy(false); setTickets([]); setSelectedKey(""); setNextOffset(null); setState("loading"); setRevision(value => value + 1);
  }
  async function more() {
    if (moreRef.current || busy || nextOffset === null) return;
    const ctl = new AbortController();
    moreRef.current = ctl; setBusy(true);
    try {
      const result = await readTickets(path, nextOffset, ctl.signal);
      if (ctl.signal.aborted) return;
      setTickets(current => [...current, ...result.tickets]); setNextOffset(result.nextOffset);
    } catch (error) {
      if (!ctl.signal.aborted) { setTickets([]); setSelectedKey(""); setNextOffset(null); setState(ticketError(error)); }
    } finally {
      if (!ctl.signal.aborted) setBusy(false);
      if (moreRef.current === ctl) moreRef.current = null;
    }
  }
  return <section aria-label="Native ticket summaries in selected project" className="space-y-3 rounded-lg border border-border p-3">
    <h4 className="font-medium break-words">Native ticket summaries: {projectName}</h4>
    <p className="text-sm text-muted-foreground">Local rehearsal, read-only. Select a ticket for bounded metadata and explicitly requested native text; provider imports, links, attachments and history are not available here.</p>
    {state === "loading" && <p role="status">Checking native ticket access…</p>}
    {state === "unavailable" && <p role="status">Native ticket summaries are disabled for this database.</p>}
    {state === "denied" && <p role="alert">Ticket summaries are no longer available for this project. Refresh your memberships.</p>}
    {state === "error" && <p role="alert">Could not verify ticket access. Refresh this project before reading summaries.</p>}
    {state === "ready" && <>
      {tickets.length === 0 ? <p role="status">No native tickets visible in this project.</p> :
        <ul className="space-y-2">{tickets.map(item => <li key={item.key} className="rounded-md border border-border p-3">
          <p className="text-xs text-muted-foreground">{item.key} · {item.status}</p>
          <p className="font-medium break-words">{item.title ?? "Untitled ticket"}</p>
          {item.updatedAt && <p className="text-xs text-muted-foreground break-words">Updated: {item.updatedAt}</p>}
          <Button type="button" size="sm" variant="outline" className="mt-2 min-h-11"
            aria-label={"View details for " + item.key} aria-pressed={selectedKey === item.key}
            onClick={() => setSelectedKey(item.key)}>View details</Button>
        </li>)}</ul>}
      {tickets.some(item => item.key === selectedKey) && <NativeTicketDetails key={path + ":" + selectedKey}
        path={path + "/" + encodeURIComponent(selectedKey)} ticketKey={selectedKey} close={() => setSelectedKey("")} />}

      {nextOffset !== null && <Button type="button" variant="outline" className="min-h-11" disabled={busy}
        onClick={() => void more()}>{busy ? "Loading…" : "Load more ticket summaries"}</Button>}
    </>}
    <Button type="button" variant="outline" className="min-h-11" disabled={state === "loading"} onClick={refresh}>Refresh ticket summaries</Button>
  </section>;
}


function validTime(value: unknown): value is string | null {
  if (value === null) return true;
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value)) return false;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) && date.toISOString() === value;
}

async function readTicketDetail(path: string, expected: string, signal: AbortSignal): Promise<TicketDetail> {
  const result = await read<{ ticket: TicketDetail }>(path + "?rehearsal=human-detail", signal);
  const item = result.ticket;
  if (!item || item.key !== expected || !/^PRJ-[1-9]\d{0,9}$/.test(item.key) ||
    (item.title !== null && typeof item.title !== "string") || !TICKET_STATUSES.some(status => status === item.status) ||
    !validTime(item.updatedAt) ||
    (item.type !== null && !isTicketType(item.type)) ||
    (item.priority !== null && (typeof item.priority !== "number" || !Number.isInteger(item.priority) || item.priority < 0 || item.priority > 4)) ||
    (item.estimate !== null && (typeof item.estimate !== "number" || !parseTicketEstimate(item.estimate).ok)) ||
    (item.dueDate !== null && (typeof item.dueDate !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(item.dueDate) || !parseTicketDueDate(item.dueDate).ok)) ||
    !validTime(item.createdAt) || !validTime(item.completedAt)) throw new Error("invalid response");
  return { key:item.key,title:item.title,status:item.status,updatedAt:item.updatedAt,type:item.type,priority:item.priority,
    estimate:item.estimate,dueDate:item.dueDate,createdAt:item.createdAt,completedAt:item.completedAt };
}

function NativeTicketDetails({ path, ticketKey, close }: {path:string;ticketKey:string;close:()=>void}) {
  const [state,setState] = useState<ViewState>("loading");
  const [detail,setDetail] = useState<TicketDetail|null>(null);
  const [showBody,setShowBody] = useState(false);
  const [showComments,setShowComments] = useState(false);
  const [showRelations,setShowRelations] = useState(false);
  const [revision,setRevision] = useState(0);
  const controller = useRef<AbortController|null>(null);
  useEffect(() => {
    const ctl = new AbortController();
    controller.current = ctl;
    void readTicketDetail(path,ticketKey,ctl.signal).then(result => {
      if (!ctl.signal.aborted) { setDetail(result); setState("ready"); }
    }).catch(error => {
      if (!ctl.signal.aborted) { setDetail(null); setShowBody(false); setShowComments(false); setShowRelations(false); setState(ticketError(error)); }
    });
    return () => ctl.abort();
  }, [path,ticketKey,revision]);
  function refresh() {
    controller.current?.abort(); setDetail(null); setShowBody(false); setShowComments(false); setShowRelations(false); setState("loading"); setRevision(value => value+1);
  }
  return <section aria-label="Selected native ticket details" className="space-y-3 rounded-lg border border-border p-3">
    <h5 className="font-medium">Ticket details: {ticketKey}</h5>
    {state === "loading" && <p role="status">Checking ticket detail access…</p>}
    {state === "unavailable" && <p role="status">Native ticket details are disabled for this database.</p>}
    {state === "denied" && <p role="alert">Ticket details are no longer available. Refresh your ticket summaries.</p>}
    {state === "error" && <p role="alert">Could not verify ticket detail access. Refresh to try again.</p>}
    {state === "ready" && detail && <>
      <p className="font-medium break-words">{detail.title ?? "Untitled ticket"}</p>
      <dl className="grid grid-cols-1 gap-2 text-sm sm:grid-cols-2">
        {[
          ["Status",detail.status],["Type",detail.type ? ticketTypeLabel(detail.type) : null],
          ["Priority",detail.priority === null ? null : priorityLabel(detail.priority)],["Estimate",detail.estimate],
          ["Due date",detail.dueDate],["Created",detail.createdAt],["Updated",detail.updatedAt],["Completed",detail.completedAt],
        ].map(([label,value])=><div key={label} className="min-w-0 rounded-md bg-muted/30 p-2">
          <dt className="text-muted-foreground">{label}</dt><dd className="break-words">{value ?? "Not set"}</dd>
        </div>)}
      </dl>
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="outline" className="min-h-11" aria-expanded={showBody}
          onClick={()=>setShowBody(value=>!value)}>{showBody ? "Hide native description" : "Show native description"}</Button>
        <Button type="button" variant="outline" className="min-h-11" aria-expanded={showComments}
          onClick={()=>setShowComments(value=>!value)}>{showComments ? "Hide native comments" : "Show native comments"}</Button>
        <Button type="button" variant="outline" className="min-h-11" aria-expanded={showRelations}
          onClick={()=>setShowRelations(value=>!value)}>{showRelations ? "Hide native relations" : "Show native relations"}</Button>
      </div>
      {showBody && <NativeTicketBody key={path+":"+ticketKey+":body"} path={path} ticketKey={ticketKey} />}
      {showComments && <NativeTicketComments key={path+":"+ticketKey+":comments"} path={path} ticketKey={ticketKey} />}
      {showRelations && <NativeTicketRelations key={path+":"+ticketKey+":relations"} path={path} ticketKey={ticketKey} />}
    </>}
    <div className="flex flex-wrap gap-2">
      <Button type="button" variant="outline" className="min-h-11" disabled={state === "loading"} onClick={refresh}>Refresh ticket details</Button>
      <Button type="button" variant="outline" className="min-h-11" onClick={close}>Close ticket details</Button>
    </div>
  </section>;
}


// This is a separate, explicitly selected read. Never use Markdown, HTML,
// link previews, external fetches, or local/session storage for private text.
async function readTicketBody(path:string, expected:string, signal:AbortSignal):Promise<TicketBody> {
  const result = await read<{ticket:TicketBody}>(path+"?rehearsal=human-body",signal);
  const item=result.ticket;
  if (!item || item.key!==expected || !/^PRJ-[1-9]\d{0,9}$/.test(item.key) || typeof item.body!=="string" ||
    item.body.length>8000 || Array.from(item.body).length>4000 || typeof item.truncated!=="boolean") throw new Error("invalid response");
  return {key:item.key,body:item.body,truncated:item.truncated};
}

function NativeTicketBody({path,ticketKey}:{path:string;ticketKey:string}) {
  const [state,setState]=useState<ViewState>("loading");
  const [body,setBody]=useState<TicketBody|null>(null);
  const [revision,setRevision]=useState(0);
  const controller=useRef<AbortController|null>(null);
  useEffect(()=>{
    const ctl=new AbortController();
    controller.current=ctl;
    void readTicketBody(path,ticketKey,ctl.signal).then(result=>{
      if (!ctl.signal.aborted) {setBody(result);setState("ready");}
    }).catch(error=>{
      if (!ctl.signal.aborted) {setBody(null);setState(ticketError(error));}
    });
    return ()=>ctl.abort();
  },[path,ticketKey,revision]);
  function refresh() {
    controller.current?.abort();setBody(null);setState("loading");setRevision(value=>value+1);
  }
  return <section aria-label="Selected native ticket description" className="space-y-3 rounded-lg border border-border p-3">
    <h6 className="font-medium">Native description</h6>
    <p className="text-sm text-muted-foreground">Confidential text for this explicitly assigned project only. Links and formatting are not activated.</p>
    {state==="loading" && <p role="status">Checking native description access…</p>}
    {state==="unavailable" && <p role="status">Native descriptions are disabled for this database.</p>}
    {state==="denied" && <p role="alert">Native description is no longer available. Refresh your ticket summaries.</p>}
    {state==="error" && <p role="alert">Could not verify native description access. Refresh to try again.</p>}
    {state==="ready" && body && <>
      {body.body.length>0?<p className="whitespace-pre-wrap break-words [overflow-wrap:anywhere]">{body.body}</p>:<p role="status">This native ticket has no description.</p>}
      {body.truncated && <p role="status" className="text-sm text-muted-foreground">Showing the first 4,000 characters. The remainder is not available in this read-only rehearsal.</p>}
    </>}
    <Button type="button" variant="outline" className="min-h-11" disabled={state==="loading"} onClick={refresh}>Refresh native description</Button>
  </section>;
}

// Comments are a separate explicit read. Keep the projection inert and bounded;
// never render Markdown/HTML, link previews or persist private comment text.
async function readTicketComments(path:string,offset:number,signal:AbortSignal):Promise<{comments:TicketComment[];nextOffset:number|null}> {
  const result=await read<{comments:TicketComment[];nextOffset:number|null}>(path+"/comments?rehearsal=human-comments&limit=20&offset="+offset,signal);
  if (!Array.isArray(result.comments) || result.comments.length>20 ||
    (result.nextOffset!==null && (!Number.isInteger(result.nextOffset) || result.nextOffset<=offset || result.nextOffset>10000))) {
    throw new Error("invalid response");
  }
  const comments=result.comments.map(item=>{
    if (!item || typeof item.body!=="string" || item.body.length>4000 || Array.from(item.body).length>2000 ||
      typeof item.truncated!=="boolean" || !validTime(item.createdAt) ||
      (item.authorName!==null && (typeof item.authorName!=="string" || item.authorName.length>200)) ||
      (item.authorAgent!==null && (typeof item.authorAgent!=="string" || item.authorAgent.length>200))) throw new Error("invalid response");
    return {authorName:item.authorName,authorAgent:item.authorAgent,body:item.body,truncated:item.truncated,createdAt:item.createdAt};
  });
  return {comments,nextOffset:result.nextOffset};
}

function NativeTicketComments({path,ticketKey}:{path:string;ticketKey:string}) {
  const [state,setState]=useState<ViewState>("loading");
  const [comments,setComments]=useState<TicketComment[]>([]);
  const [nextOffset,setNextOffset]=useState<number|null>(null);
  const [busy,setBusy]=useState(false);
  const [revision,setRevision]=useState(0);
  const initial=useRef<AbortController|null>(null);
  const more=useRef<AbortController|null>(null);
  useEffect(()=>()=>{initial.current?.abort();more.current?.abort();},[path,ticketKey]);
  useEffect(()=>{
    const ctl=new AbortController();
    initial.current=ctl;
    void readTicketComments(path,0,ctl.signal).then(result=>{
      if (!ctl.signal.aborted) {setComments(result.comments);setNextOffset(result.nextOffset);setState("ready");}
    }).catch(error=>{
      if (!ctl.signal.aborted) {setComments([]);setNextOffset(null);setState(ticketError(error));}
    });
    return ()=>ctl.abort();
  },[path,ticketKey,revision]);
  function refresh() {
    initial.current?.abort();more.current?.abort();more.current=null;
    setBusy(false);setComments([]);setNextOffset(null);setState("loading");setRevision(value=>value+1);
  }
  async function loadMore() {
    if (busy || nextOffset===null) return;
    const ctl=new AbortController();
    more.current=ctl;setBusy(true);
    try {
      const result=await readTicketComments(path,nextOffset,ctl.signal);
      if (!ctl.signal.aborted) {setComments(current=>[...current,...result.comments]);setNextOffset(result.nextOffset);}
    } catch (error) {
      if (!ctl.signal.aborted) {setComments([]);setNextOffset(null);setState(ticketError(error));}
    } finally {
      if (!ctl.signal.aborted) setBusy(false);
      if (more.current===ctl) more.current=null;
    }
  }
  return <section aria-label="Selected native ticket comments" className="space-y-3 rounded-lg border border-border p-3">
    <h6 className="font-medium">Native comments</h6>
    <p className="text-sm text-muted-foreground">Confidential comment text for this explicitly assigned project only. Plain text; links and formatting are not activated.</p>
    {state==="loading" && <p role="status">Checking native comment access…</p>}
    {state==="unavailable" && <p role="status">Native comments are disabled for this database.</p>}
    {state==="denied" && <p role="alert">Native comments are no longer available. Refresh your ticket summaries.</p>}
    {state==="error" && <p role="alert">Could not verify native comment access. Refresh to try again.</p>}
    {state==="ready" && <>
      {comments.length===0 ? <p role="status">This native ticket has no comments.</p> :
        <ul className="bits-stagger space-y-2">{comments.map((comment,index)=><li key={(comment.createdAt??"unknown")+"-"+index} className="min-w-0 rounded-md border border-border p-3">
          <p className="text-xs text-muted-foreground break-words">{comment.authorName ?? (comment.authorAgent ? comment.authorAgent : "Unknown author")} · {comment.createdAt ?? "Unknown time"}</p>
          {comment.body.length>0 ? <p className="whitespace-pre-wrap break-words [overflow-wrap:anywhere]">{comment.body}</p> : <p className="text-sm text-muted-foreground">Empty comment.</p>}
          {comment.truncated && <p className="text-xs text-muted-foreground">Showing the first 2,000 characters of this comment.</p>}
        </li>)}</ul>}
      {nextOffset!==null && <Button type="button" variant="outline" className="min-h-11" disabled={busy} onClick={()=>void loadMore()}>{busy ? "Loading…" : "Load more native comments"}</Button>}
    </>}
    <Button type="button" variant="outline" className="min-h-11" disabled={state==="loading"} onClick={refresh}>Refresh native comments</Button>
  </section>;
}


async function readTicketRelations(path:string,expected:string,offset:number,signal:AbortSignal):Promise<{relations:TicketRelation[];nextOffset:number|null}> {
  const result=await read<{key:string;relations:TicketRelation[];nextOffset:number|null}>(path+"/relations?rehearsal=human-relations&limit=20&offset="+offset,signal);
  if (result.key!==expected || !Array.isArray(result.relations) || result.relations.length>20 ||
    (result.nextOffset!==null && (!Number.isInteger(result.nextOffset) || result.nextOffset!==offset+20 || result.nextOffset>10000))) {
    throw new Error("invalid response");
  }
  const relations=result.relations.map(item=>{
    if (!item || typeof item.key!=="string" || !/^PRJ-[1-9]\d{0,9}$/.test(item.key) || item.key===expected || !Object.hasOwn(relationLabels,item.kind)) throw new Error("invalid response");
    return {key:item.key,kind:item.kind};
  });
  return {relations,nextOffset:result.nextOffset};
}

function NativeTicketRelations({path,ticketKey}:{path:string;ticketKey:string}) {
  const [state,setState]=useState<ViewState>("loading");
  const [relations,setRelations]=useState<TicketRelation[]>([]);
  const [nextOffset,setNextOffset]=useState<number|null>(null);
  const [busy,setBusy]=useState(false);
  const [revision,setRevision]=useState(0);
  const initial=useRef<AbortController|null>(null);
  const more=useRef<AbortController|null>(null);
  useEffect(()=>()=>{initial.current?.abort();more.current?.abort();},[path,ticketKey]);
  useEffect(()=>{
    const ctl=new AbortController();
    initial.current=ctl;
    void readTicketRelations(path,ticketKey,0,ctl.signal).then(result=>{
      if (!ctl.signal.aborted) {setRelations(result.relations);setNextOffset(result.nextOffset);setState("ready");}
    }).catch(error=>{
      if (!ctl.signal.aborted) {setRelations([]);setNextOffset(null);setState(ticketError(error));}
    });
    return ()=>ctl.abort();
  },[path,ticketKey,revision]);
  function refresh() {
    initial.current?.abort();more.current?.abort();more.current=null;
    setBusy(false);setRelations([]);setNextOffset(null);setState("loading");setRevision(value=>value+1);
  }
  async function loadMore() {
    if (busy || more.current || nextOffset===null) return;
    const ctl=new AbortController();
    more.current=ctl;setBusy(true);
    try {
      const result=await readTicketRelations(path,ticketKey,nextOffset,ctl.signal);
      if (!ctl.signal.aborted) {setRelations(current=>[...current,...result.relations]);setNextOffset(result.nextOffset);}
    } catch (error) {
      if (!ctl.signal.aborted) {setRelations([]);setNextOffset(null);setState(ticketError(error));}
    } finally {
      if (!ctl.signal.aborted) setBusy(false);
      if (more.current===ctl) more.current=null;
    }
  }
  return <section aria-label="Selected native ticket relations" className="space-y-3 rounded-lg border border-border p-3">
    <h6 className="font-medium">Native relations</h6>
    <p className="text-sm text-muted-foreground">Only native ticket references in this explicitly assigned project. References are not links.</p>
    {state==="loading" && <p role="status">Checking native relation access…</p>}
    {state==="unavailable" && <p role="status">Native relations are disabled for this database.</p>}
    {state==="denied" && <p role="alert">Native relations are no longer available. Refresh your ticket summaries.</p>}
    {state==="error" && <p role="alert">Could not verify native relation access. Refresh to try again.</p>}
    {state==="ready" && <>
      {relations.length===0 ? <p role="status">This native ticket has no visible relations.</p> :
        <ul className="bits-stagger space-y-2">{relations.map((relation,index)=><li key={relation.key+":"+relation.kind+":"+index} className="min-w-0 rounded-md border border-border p-3">
          <p className="text-sm break-words">{relationLabels[relation.kind]} · <strong>{relation.key}</strong></p>
        </li>)}</ul>}
      {nextOffset!==null && <Button type="button" variant="outline" className="min-h-11" disabled={busy} onClick={()=>void loadMore()}>{busy ? "Loading…" : "Load more native relations"}</Button>}
    </>}
    <Button type="button" variant="outline" className="min-h-11" disabled={state==="loading"} onClick={refresh}>Refresh native relations</Button>
  </section>;
}
