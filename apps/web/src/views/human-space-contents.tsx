import { useEffect, useRef, useState } from "react";
import { SettingsSection } from "@/components/settings-shell";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";

type Membership = { id: string; name: string; role: "reader" | "editor" | "admin" };
type Project = { id: string; name: string | null; state: string | null };
type ViewState = "loading" | "ready" | "unavailable" | "error";
const selectClass = "min-h-11 w-full rounded-md border border-input bg-background px-3 text-sm outline-none transition-all duration-200 focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50";

async function read<T>(path: string, signal: AbortSignal): Promise<T> {
  const response = await fetch(path, { signal, credentials: "same-origin", cache: "no-store", headers: { accept: "application/json" } });
  if (!response.ok) throw new Error(response.status === 503 ? "unavailable" : "error");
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
  return <SettingsSection title="Your private space content" description="Read-only local rehearsal of your own explicit memberships and mapped project metadata. Account owner or admin status does not grant content access.">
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
  function refresh() { moreRef.current?.abort(); setBusy(false); setProjects([]); setNextOffset(null); setState("loading"); setRevision(value => value + 1); }
  async function more() {
    if (busy || nextOffset === null) return;
    const ctl = new AbortController();
    moreRef.current = ctl;
    setBusy(true);
    try {
      const result = await read<{ projects: Project[]; nextOffset: number | null }>(path + "?limit=50&offset=" + nextOffset, ctl.signal);
      if (ctl.signal.aborted) return;
      setProjects(current => [...current, ...result.projects]); setNextOffset(result.nextOffset);
    } catch { if (!ctl.signal.aborted) { setProjects([]); setNextOffset(null); setState("error"); } }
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
      </li>)}</ul>
      {nextOffset !== null && <Button type="button" variant="outline" className="min-h-11" disabled={busy} onClick={() => void more()}>{busy ? "Loading…" : "Load more mapped projects"}</Button>}
    </>}
    <Button type="button" variant="outline" className="min-h-11" onClick={refresh} disabled={state === "loading"}>Refresh selected space</Button>
  </section>;
}
