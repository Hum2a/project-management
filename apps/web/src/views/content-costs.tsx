/**
 * Prompts, providers and costs (PRJ-1846). Keys never appear here: a provider
 * names the Worker secret that holds its key. Free tier only unless Humza
 * approves spend, and spend over budget is shown, never hidden.
 */
import { ChartColumn, Copy, KeyRound, Plus, Search, Sparkles, TriangleAlert } from "@/components/animate-ui";
import { useState, type FormEvent } from "react";
import { Link } from "react-router";
import { toast } from "sonner";
import { Page } from "@/components/page";
import { ErrorState, PageSkeleton } from "@/components/states";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { agentOrAdminHeaders, api, useApi } from "@/lib/api";
import {
  PROMPT_KINDS, budgetLine, budgetPercent, parsePounds, pounds,
  type CostList, type Prompt, type PromptDetail, type Provider,
} from "@/lib/content-costs";
import { useRefresh } from "@/lib/refresh";

const PRESS = "h-11 transition-all hover:scale-[1.02] active:scale-95 sm:h-9";
const SELECT = "h-11 rounded-md border border-input bg-background px-3 text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:h-9";
const AREA = "min-h-24 w-full rounded-md border border-input bg-background px-3 py-2 text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

async function attempt<T>(run: () => Promise<T>): Promise<T | null> {
  try {
    return await run();
  } catch (error) {
    toast.error(error instanceof Error ? error.message : "That did not work");
    return null;
  }
}

export function ContentCostsPage() {
  const [q, setQ] = useState("");
  const providers = useApi<{ month: string; providers: Provider[] }>("/api/content/providers");
  const costs = useApi<CostList>("/api/content/costs");
  const prompts = useApi<{ prompts: Prompt[] }>(`/api/content/prompts${q.trim() ? `?q=${encodeURIComponent(q.trim())}` : ""}`, { keepPrevious: true });
  if (providers.loading && !providers.data) return <PageSkeleton />;
  if (!providers.data) return <Page title="Prompts and costs"><ErrorState message={providers.error ?? "No data"} /></Page>;
  const rows = providers.data.providers;
  return (
    <Page title="Prompts and costs" description="Saved prompts, the providers we use and what they cost. Free tier only unless Humza approves spending. Keys live in Worker secrets, never here."
      breadcrumbs={[{ label: "Content", to: "/content" }]} currentCrumb="Prompts and costs">
      <div className="grid gap-4 xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <PromptsCard rows={prompts.data?.prompts ?? []} q={q} setQ={setQ} providers={rows} />
        <div className="space-y-4">
          <ProvidersCard rows={rows} />
          <CostsCard data={costs.data} providers={rows} />
        </div>
      </div>
    </Page>
  );
}

function PromptsCard({ rows, q, setQ, providers }: { rows: Prompt[]; q: string; setQ: (v: string) => void; providers: Provider[] }) {
  const { refresh } = useRefresh();
  const [adding, setAdding] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const f = new FormData(event.currentTarget);
    const made = await attempt(() => api<Prompt>("/api/content/prompts", { method: "POST", headers: agentOrAdminHeaders(), body: JSON.stringify({
      title: String(f.get("title") ?? ""), body: String(f.get("body") ?? ""), kind: String(f.get("kind") ?? "other"),
      provider: String(f.get("provider") ?? "") || null, tags: String(f.get("tags") ?? "").split(",").map((t) => t.trim()).filter(Boolean) }) }));
    if (made) { toast.success(`Saved ${made.id}`); setAdding(false); refresh(); }
  }
  return (
    <Card collapseKey="content-costs-prompts">
      <CardHeader>
        <CardTitle className="flex items-center gap-2"><Sparkles className="size-4" /> Prompt library</CardTitle>
        <CardDescription>Prompts worth keeping. Editing the wording keeps the earlier versions.</CardDescription>
        <label className="relative block pt-1">
          <span className="sr-only">Search prompts</span>
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search wording or a tag" className="h-11 pl-9 sm:h-9" />
        </label>
      </CardHeader>
      <CardContent className="space-y-2 text-sm">
        <ul className="bits-stagger space-y-2" aria-label="Prompts">
          {rows.map((p) => (
            <li key={p.id} className="rounded-lg border p-3 transition-shadow hover:shadow-sm">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-medium">{p.title}</span>
                <Badge variant="outline">{PROMPT_KINDS.find((k) => k.value === p.kind)?.label ?? p.kind}</Badge>
                {p.version > 1 ? <span className="text-xs text-muted-foreground">Version {p.version}</span> : null}
                <span className="text-xs text-muted-foreground">{p.id}{p.provider ? ` · ${p.provider}` : ""}</span>
                <div className="ml-auto flex gap-2">
                  <Button size="sm" variant="outline" className={PRESS} aria-label={`Copy ${p.title}`}
                    onClick={() => void navigator.clipboard?.writeText(p.body).then(() => toast.success("Copied"), () => toast.error("Could not copy"))}><Copy className="size-4" /> Copy</Button>
                  <Button size="sm" variant="ghost" className={PRESS} aria-expanded={open === p.id} onClick={() => setOpen(open === p.id ? null : p.id)}>{open === p.id ? "Close" : "Open"}</Button>
                </div>
              </div>
              <p className="mt-1 line-clamp-2 whitespace-pre-wrap text-muted-foreground">{p.body}</p>
              {p.tags.length ? <div className="mt-1 flex flex-wrap gap-1">{p.tags.map((t) => <Badge key={t} variant="secondary">{t}</Badge>)}</div> : null}
              {open === p.id ? <PromptEditor id={p.id} /> : null}
            </li>
          ))}
        </ul>
        {!rows.length && !adding ? <p className="text-muted-foreground">{q ? "No prompts match." : "No prompts yet."}</p> : null}
        {adding ? (
          <form onSubmit={(e) => void create(e)} className="space-y-2 animate-in fade-in slide-in-from-top-1">
            <Input name="title" required aria-label="Prompt title" placeholder="Title" className="h-11 sm:h-9" />
            <textarea name="body" required aria-label="Prompt wording" placeholder="The prompt, word for word" className={AREA} />
            <div className="flex flex-wrap gap-2">
              <select name="kind" aria-label="Kind" className={SELECT} defaultValue="video">{PROMPT_KINDS.map((k) => <option key={k.value} value={k.value}>{k.label}</option>)}</select>
              <select name="provider" aria-label="Provider" className={SELECT} defaultValue=""><option value="">No provider</option>{providers.map((p) => <option key={p.key} value={p.key}>{p.name}</option>)}</select>
              <Input name="tags" aria-label="Tags" placeholder="Tags, separated by commas" className="h-11 min-w-0 flex-1 sm:h-9" />
            </div>
            <div className="flex gap-2"><Button type="submit" className={PRESS}>Save prompt</Button><Button type="button" variant="ghost" className={PRESS} onClick={() => setAdding(false)}>Cancel</Button></div>
          </form>
        ) : <Button size="sm" variant="outline" className={PRESS} onClick={() => setAdding(true)}><Plus className="size-4" /> New prompt</Button>}
      </CardContent>
    </Card>
  );
}

function PromptEditor({ id }: { id: string }) {
  const { refresh } = useRefresh();
  const detail = useApi<PromptDetail>(`/api/content/prompts/${id}`);
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const made = await attempt(() => api<Prompt>(`/api/content/prompts/${id}`, { method: "PATCH", headers: agentOrAdminHeaders(), body: JSON.stringify({ body: String(new FormData(event.currentTarget).get("body") ?? "") }) }));
    if (made) { toast.success(`Saved version ${made.version}`); refresh(); }
  }
  async function archive() {
    const made = await attempt(() => api<Prompt>(`/api/content/prompts/${id}`, { method: "PATCH", headers: agentOrAdminHeaders(), body: JSON.stringify({ archived: true }) }));
    if (made) { toast.success("Archived"); refresh(); }
  }
  if (!detail.data) return <p className="mt-2 text-muted-foreground">Loading…</p>;
  const d = detail.data;
  return (
    <div className="mt-3 space-y-3 border-t pt-3 animate-in fade-in slide-in-from-top-1">
      <form onSubmit={(e) => void save(e)} className="space-y-2">
        <textarea name="body" aria-label="Edit the wording" defaultValue={d.prompt.body} className={AREA} />
        <div className="flex flex-wrap gap-2">
          <Button type="submit" size="sm" className={PRESS}>Save as a new version</Button>
          <Button type="button" size="sm" variant="ghost" className={PRESS} onClick={() => void archive()}>Archive</Button>
          <span className="self-center text-xs text-muted-foreground">Spent with this prompt: {pounds(d.costs.totalPence)} over {d.costs.entries} {d.costs.entries === 1 ? "entry" : "entries"}</span>
        </div>
      </form>
      {d.versions.length > 1 ? (
        <details>
          <summary className="cursor-pointer text-xs text-muted-foreground">Earlier versions ({d.versions.length - 1})</summary>
          <ol className="mt-2 space-y-2">
            {d.versions.slice(1).map((v) => (
              <li key={v.version} className="rounded-md bg-muted/50 p-2 text-xs"><span className="font-medium">Version {v.version}</span> · {v.changedBy}<p className="mt-1 whitespace-pre-wrap">{v.body}</p></li>
            ))}
          </ol>
        </details>
      ) : null}
    </div>
  );
}

function ProvidersCard({ rows }: { rows: Provider[] }) {
  const { refresh } = useRefresh();
  const [adding, setAdding] = useState(false);
  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const f = new FormData(event.currentTarget);
    const made = await attempt(() => api<Provider>("/api/content/providers", { method: "POST", headers: agentOrAdminHeaders(), body: JSON.stringify({
      key: String(f.get("key") ?? ""), name: String(f.get("name") ?? ""), kind: String(f.get("kind") ?? "other"),
      website: String(f.get("website") ?? "") || null, credentialRef: String(f.get("credentialRef") ?? "") || null }) }));
    if (made) { toast.success(`Added ${made.name} (free only)`); setAdding(false); refresh(); }
  }
  async function setBudget(event: FormEvent<HTMLFormElement>, key: string) {
    event.preventDefault();
    const pence = parsePounds(String(new FormData(event.currentTarget).get("budget") ?? ""));
    if (pence === null) { toast.error("Type an amount in pounds, like 10 or 12.50"); return; }
    const made = await attempt(() => api<Provider>(`/api/content/providers/${key}`, { method: "PATCH", headers: agentOrAdminHeaders(), body: JSON.stringify({ monthlyBudgetPence: pence, plan: pence > 0 ? "paid" : "free" }) }));
    if (made) { toast.success(pence > 0 ? `Budget set to ${pounds(pence)} a month` : "Back to free only"); refresh(); }
  }
  return (
    <Card collapseKey="content-costs-providers">
      <CardHeader>
        <CardTitle className="flex items-center gap-2"><KeyRound className="size-4" /> Providers</CardTitle>
        <CardDescription>Who we use and the Worker secret that holds each key. A budget above zero is a decision to spend, so only a signed-in person can set one.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-2 text-sm">
        <ul className="bits-stagger space-y-2" aria-label="Providers">
          {rows.map((p) => (
            <li key={p.key} className="rounded-lg border p-3">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-medium">{p.name}</span>
                <Badge variant={p.plan === "paid" ? "default" : "secondary"}>{p.plan === "paid" ? "Paid" : "Free only"}</Badge>
                {p.month.over ? <Badge variant="destructive">Over</Badge> : null}
              </div>
              <p className="text-xs text-muted-foreground">{budgetLine(p)} · Key: {p.credential}</p>
              <div className="mt-2 h-2 overflow-hidden rounded-full bg-muted" role="progressbar" aria-label={`${p.name} budget used`} aria-valuenow={budgetPercent(p.month)} aria-valuemin={0} aria-valuemax={100}>
                <div className={`h-full rounded-full transition-[width] duration-700 ${p.month.over ? "bg-destructive" : "bg-primary"}`} style={{ width: `${budgetPercent(p.month)}%` }} />
              </div>
              {p.month.warning ? <p className="mt-1 flex items-center gap-1 text-xs text-amber-700 dark:text-amber-300"><TriangleAlert className="size-3" /> {p.month.warning}</p> : null}
              <details className="mt-1">
                <summary className="cursor-pointer text-xs text-muted-foreground">Monthly budget</summary>
                <form onSubmit={(e) => void setBudget(e, p.key)} className="mt-2 flex gap-2">
                  <Input name="budget" inputMode="decimal" aria-label={`Monthly budget for ${p.name} in pounds`} defaultValue={(p.monthlyBudgetPence / 100).toFixed(2)} className="h-11 w-28 sm:h-9" />
                  <Button type="submit" size="sm" variant="outline" className={PRESS}>Save</Button>
                </form>
              </details>
            </li>
          ))}
        </ul>
        {!rows.length && !adding ? <p className="text-muted-foreground">No providers yet.</p> : null}
        {adding ? (
          <form onSubmit={(e) => void create(e)} className="space-y-2 animate-in fade-in slide-in-from-top-1">
            <div className="flex gap-2">
              <Input name="name" required aria-label="Provider name" placeholder="Name, like Kling" className="h-11 min-w-0 flex-1 sm:h-9" />
              <Input name="key" required aria-label="Short name" placeholder="Short name, like kling" className="h-11 min-w-0 flex-1 sm:h-9" />
            </div>
            <div className="flex gap-2">
              <select name="kind" aria-label="Kind" className={SELECT} defaultValue="video">{PROMPT_KINDS.map((k) => <option key={k.value} value={k.value}>{k.label}</option>)}</select>
              <Input name="website" type="url" aria-label="Website" placeholder="https://…" className="h-11 min-w-0 flex-1 sm:h-9" />
            </div>
            <Input name="credentialRef" aria-label="Worker secret name" placeholder="Worker secret name, like KLING_API_KEY (never the key)" className="h-11 sm:h-9" />
            <p className="text-xs text-muted-foreground">Set the key itself with <code>wrangler secret put</code>. Never paste a key here.</p>
            <div className="flex gap-2"><Button type="submit" className={PRESS}>Add provider</Button><Button type="button" variant="ghost" className={PRESS} onClick={() => setAdding(false)}>Cancel</Button></div>
          </form>
        ) : <Button size="sm" variant="outline" className={PRESS} onClick={() => setAdding(true)}><Plus className="size-4" /> New provider</Button>}
      </CardContent>
    </Card>
  );
}

function CostsCard({ data, providers }: { data: CostList | null | undefined; providers: Provider[] }) {
  const { refresh } = useRefresh();
  const [adding, setAdding] = useState(false);
  async function record(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const f = new FormData(event.currentTarget);
    const pence = parsePounds(String(f.get("amount") ?? ""));
    if (pence === null) { toast.error("Type an amount in pounds, like 0.40"); return; }
    const made = await attempt(() => api<{ month: { warning: string | null } }>("/api/content/costs", { method: "POST", headers: agentOrAdminHeaders(), body: JSON.stringify({
      provider: String(f.get("provider") ?? ""), amountPence: pence, itemId: String(f.get("itemId") ?? "") || null, note: String(f.get("note") ?? "") || null }) }));
    if (made) {
      if (made.month.warning) toast.warning(made.month.warning); else toast.success(`Recorded ${pounds(pence)}`);
      setAdding(false); refresh();
    }
  }
  const max = Math.max(1, ...(data?.byProvider ?? []).map((b) => b.pence));
  return (
    <Card collapseKey="content-costs-costs">
      <CardHeader>
        <CardTitle className="flex items-center gap-2"><ChartColumn className="size-4" /> This month</CardTitle>
        <CardDescription>Money already spent. Recording a cost spends nothing.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3 text-sm">
        <p className="text-2xl font-semibold tabular-nums">{pounds(data?.totalPence ?? 0)}</p>
        {data?.byProvider.length ? (
          <ul className="space-y-1" aria-label="Spend by provider">
            {data.byProvider.map((b) => (
              <li key={b.provider} className="grid grid-cols-[6rem_1fr_auto] items-center gap-2 text-xs">
                <span className="truncate">{providers.find((p) => p.key === b.provider)?.name ?? b.provider}</span>
                <span className="h-2 rounded-full bg-muted"><span className="block h-full rounded-full bg-primary transition-[width] duration-700" style={{ width: `${Math.round((b.pence / max) * 100)}%` }} /></span>
                <span className="tabular-nums">{pounds(b.pence)}</span>
              </li>
            ))}
          </ul>
        ) : <p className="text-muted-foreground">Nothing recorded this month.</p>}
        {data?.onAssets.assets ? <p className="text-xs text-muted-foreground">Also typed on {data.onAssets.assets} library files: {pounds(data.onAssets.totalPence)}</p> : null}
        {data?.entries.length ? (
          <ul className="space-y-1 border-t pt-2 text-xs" aria-label="Recent costs">
            {data.entries.slice(0, 8).map((e) => (
              <li key={e.id} className="flex flex-wrap gap-x-2">
                <span className="tabular-nums">{e.spentOn}</span><span className="font-medium tabular-nums">{pounds(e.amountPence)}</span><span>{e.provider}</span>
                {e.itemId ? <Link to={`/content/${e.itemId}`} className="underline">{e.itemId}</Link> : null}
                {e.note ? <span className="text-muted-foreground">{e.note}</span> : null}
              </li>
            ))}
          </ul>
        ) : null}
        {adding ? (
          <form onSubmit={(e) => void record(e)} className="space-y-2 animate-in fade-in slide-in-from-top-1">
            <div className="flex gap-2">
              <select name="provider" aria-label="Provider" className={`${SELECT} min-w-0 flex-1`} required defaultValue="">
                <option value="" disabled>Choose a provider</option>{providers.map((p) => <option key={p.key} value={p.key}>{p.name}</option>)}
              </select>
              <Input name="amount" required inputMode="decimal" aria-label="Amount in pounds" placeholder="£0.00" className="h-11 w-24 sm:h-9" />
            </div>
            <div className="flex gap-2">
              <Input name="itemId" aria-label="Content id" placeholder="CNT-12 (optional)" className="h-11 w-36 sm:h-9" />
              <Input name="note" aria-label="Note" placeholder="Note (optional)" className="h-11 min-w-0 flex-1 sm:h-9" />
            </div>
            <div className="flex gap-2"><Button type="submit" className={PRESS}>Record cost</Button><Button type="button" variant="ghost" className={PRESS} onClick={() => setAdding(false)}>Cancel</Button></div>
          </form>
        ) : <Button size="sm" variant="outline" className={PRESS} onClick={() => setAdding(true)} disabled={!providers.length}><Plus className="size-4" /> Record a cost</Button>}
      </CardContent>
    </Card>
  );
}
