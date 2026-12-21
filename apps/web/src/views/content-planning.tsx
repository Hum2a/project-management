/**
 * Planning (PRJ-1842): a month calendar of due dates, planned posts and posts
 * made, plus series, campaigns and templates. Planning is never approval.
 */
import { ArrowLeft, ArrowRight, CalendarDays, Flag, Layers, Plus } from "@/components/animate-ui";
import { useState, type FormEvent } from "react";
import { Link, useNavigate, useSearchParams } from "react-router";
import { toast } from "sonner";
import { Page } from "@/components/page";
import { EmptyState, ErrorState, PageSkeleton } from "@/components/states";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { agentOrAdminHeaders, api, useApi } from "@/lib/api";
import { TYPE_OPTIONS, typeDef } from "@/lib/content";
import {
  KIND_LABEL, KIND_TONE, byDay, cadenceLine, monthRange, thisMonth,
  type Campaign, type CampaignDetail, type ContentCalendar, type Series, type Template,
} from "@/lib/content-planning";
import { useRefresh } from "@/lib/refresh";

const PRESS = "h-11 transition-all hover:scale-[1.02] active:scale-95 sm:h-9";
const SELECT = "h-11 rounded-md border border-input bg-background px-3 text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:h-9";

async function attempt<T>(run: () => Promise<T>): Promise<T | null> {
  try {
    return await run();
  } catch (error) {
    toast.error(error instanceof Error ? error.message : "That did not work");
    return null;
  }
}

export function ContentPlanningPage() {
  const [params, setParams] = useSearchParams();
  const month = /^\d{4}-\d{2}$/.test(params.get("month") ?? "") ? params.get("month")! : thisMonth();
  const range = monthRange(month);
  const calendar = useApi<ContentCalendar>(`/api/content/calendar?from=${range.from}&to=${range.to}`, { keepPrevious: true });
  const series = useApi<{ series: Series[] }>("/api/content/series");
  const campaigns = useApi<{ campaigns: Campaign[] }>("/api/content/campaigns");
  const templates = useApi<{ templates: Template[] }>("/api/content/templates");
  if (calendar.loading && !calendar.data) return <PageSkeleton />;
  if (!calendar.data) return <Page title="Planning"><ErrorState message={calendar.error ?? "No data"} /></Page>;
  const days = byDay(calendar.data.entries);
  const go = (m: string) => { const next = new URLSearchParams(params); next.set("month", m); setParams(next, { replace: true }); };
  return (
    <Page title="Planning" description="When things are due, planned to post and posted, plus series, campaigns and templates. A planned date is not an approval."
      breadcrumbs={[{ label: "Content", to: "/content" }]} currentCrumb="Planning">
      <div className="grid gap-4 xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <Card collapseKey="content-planning-calendar">
          <CardHeader>
            <CardTitle className="flex items-center gap-2"><CalendarDays className="size-4" /> {range.label}</CardTitle>
            <CardDescription>Due dates, planned posts, posts made and series that are due.</CardDescription>
            <div className="flex gap-2 pt-1">
              <Button size="sm" variant="outline" className={PRESS} onClick={() => go(range.prev)} aria-label="Previous month"><ArrowLeft className="size-4" /> Previous</Button>
              <Button size="sm" variant="outline" className={PRESS} onClick={() => go(thisMonth())}>This month</Button>
              <Button size="sm" variant="outline" className={PRESS} onClick={() => go(range.next)} aria-label="Next month">Next <ArrowRight className="size-4" /></Button>
            </div>
          </CardHeader>
          <CardContent>
            {days.length ? (
              <ol className="bits-stagger space-y-3" aria-label={`Calendar for ${range.label}`}>
                {days.map((d) => (
                  <li key={d.date} className="rounded-lg border p-3 transition-shadow hover:shadow-sm">
                    <p className="text-sm font-medium">{d.label}</p>
                    <ul className="mt-1 space-y-1">
                      {d.entries.map((e, i) => (
                        <li key={`${e.kind}-${e.itemId}-${e.platformAccount}-${i}`} className="flex flex-wrap items-center gap-2 text-sm">
                          <span className={`rounded px-1.5 py-0.5 text-xs ${KIND_TONE[e.kind]}`}>{KIND_LABEL[e.kind]}</span>
                          {e.itemId ? <Link className="min-w-0 truncate underline-offset-2 hover:underline" to={`/content/${e.itemId}`}>{e.title}</Link> : <span>{e.title}</span>}
                          {e.platformAccount ? <span className="text-xs text-muted-foreground">{e.platformAccount}</span> : null}
                          {e.at && e.kind !== "due" ? <span className="text-xs text-muted-foreground">{new Date(e.at).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}</span> : null}
                          {e.url ? <a className="text-xs underline" href={e.url} target="_blank" rel="noreferrer">View post</a> : null}
                        </li>
                      ))}
                    </ul>
                  </li>
                ))}
              </ol>
            ) : <EmptyState title="Nothing this month" description="Give items a due date, or plan a post on an item's platform." />}
          </CardContent>
        </Card>
        <div className="space-y-4">
          <SeriesCard rows={series.data?.series ?? []} />
          <TemplatesCard rows={templates.data?.templates ?? []} />
        </div>
      </div>
      <CampaignsCard rows={campaigns.data?.campaigns ?? []} />
    </Page>
  );
}

function SeriesCard({ rows }: { rows: Series[] }) {
  const { refresh } = useRefresh();
  const [adding, setAdding] = useState(false);
  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const f = new FormData(event.currentTarget);
    const cadence = Number(f.get("cadenceDays"));
    const made = await attempt(() => api<Series>("/api/content/series", { method: "POST", headers: agentOrAdminHeaders(), body: JSON.stringify({ name: String(f.get("name") ?? ""), ...(cadence ? { cadenceDays: cadence } : {}) }) }));
    if (made) { toast.success(`Series ${made.name} added`); setAdding(false); refresh(); }
  }
  return (
    <Card collapseKey="content-planning-series">
      <CardHeader>
        <CardTitle className="flex items-center gap-2"><Layers className="size-4" /> Series</CardTitle>
        <CardDescription>Regular shows. Each one says when the next piece is due.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-2 text-sm">
        {rows.map((s) => (
          <div key={s.id} className="rounded-lg border p-2 transition-shadow hover:shadow-sm">
            <div className="flex items-center gap-2"><span className="font-medium">{s.name}</span>{s.overdue ? <Badge variant="destructive">Late</Badge> : null}</div>
            <p className="text-xs text-muted-foreground">{cadenceLine(s)} · {s.itemCount} {s.itemCount === 1 ? "item" : "items"}, {s.publishedCount} published</p>
          </div>
        ))}
        {!rows.length && !adding ? <p className="text-muted-foreground">No series yet.</p> : null}
        {adding ? (
          <form onSubmit={(e) => void create(e)} className="space-y-2 animate-in fade-in slide-in-from-top-1">
            <Input name="name" required aria-label="Series name" placeholder="Series name" className="h-11 sm:h-9" />
            <Input name="cadenceDays" type="number" min={1} max={365} aria-label="Days between pieces" placeholder="Days between pieces (optional)" className="h-11 sm:h-9" />
            <div className="flex gap-2"><Button type="submit" className={PRESS}>Add series</Button><Button type="button" variant="ghost" className={PRESS} onClick={() => setAdding(false)}>Cancel</Button></div>
          </form>
        ) : <Button size="sm" variant="outline" className={PRESS} onClick={() => setAdding(true)}><Plus className="size-4" /> New series</Button>}
      </CardContent>
    </Card>
  );
}

function TemplatesCard({ rows }: { rows: Template[] }) {
  const navigate = useNavigate();
  const { refresh } = useRefresh();
  const [adding, setAdding] = useState(false);
  const [using, setUsing] = useState<string | null>(null);
  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const f = new FormData(event.currentTarget);
    const made = await attempt(() => api<Template>("/api/content/templates", { method: "POST", headers: agentOrAdminHeaders(), body: JSON.stringify({ name: String(f.get("name") ?? ""), type: String(f.get("type") ?? ""), series: String(f.get("series") ?? "") || null }) }));
    if (made) { toast.success(`Template ${made.name} added`); setAdding(false); refresh(); }
  }
  async function use(event: FormEvent<HTMLFormElement>, id: string) {
    event.preventDefault();
    const made = await attempt(() => api<{ item: { id: string } }>(`/api/content/templates/${id}/use`, { method: "POST", headers: agentOrAdminHeaders(), body: JSON.stringify({ title: String(new FormData(event.currentTarget).get("title") ?? "") }) }));
    if (made) { toast.success(`Created ${made.item.id}`); navigate(`/content/${made.item.id}`); }
  }
  return (
    <Card collapseKey="content-planning-templates">
      <CardHeader>
        <CardTitle>Templates</CardTitle>
        <CardDescription>Start a new item with the type, series, tags, platforms and draft captions already filled in.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-2 text-sm">
        {rows.map((t) => (
          <div key={t.id} className="rounded-lg border p-2 transition-shadow hover:shadow-sm">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-medium">{t.name}</span>
              <span className="text-xs text-muted-foreground">{typeDef(t.type)?.label ?? t.type}{t.series ? ` · ${t.series}` : ""}</span>
              <Button size="sm" variant="outline" className={`ml-auto ${PRESS}`} onClick={() => setUsing(using === t.id ? null : t.id)}>Use</Button>
            </div>
            {using === t.id ? (
              <form onSubmit={(e) => void use(e, t.id)} className="mt-2 flex flex-wrap gap-2 animate-in fade-in slide-in-from-top-1">
                <Input name="title" required aria-label="Title for the new item" placeholder="Title for the new item" className="h-11 min-w-0 flex-1 sm:h-9" />
                <Button type="submit" className={PRESS}>Create item</Button>
              </form>
            ) : null}
          </div>
        ))}
        {!rows.length && !adding ? <p className="text-muted-foreground">No templates yet.</p> : null}
        {adding ? (
          <form onSubmit={(e) => void create(e)} className="space-y-2 animate-in fade-in slide-in-from-top-1">
            <Input name="name" required aria-label="Template name" placeholder="Template name" className="h-11 sm:h-9" />
            <select name="type" aria-label="Type" className={`${SELECT} w-full`} required defaultValue="">
              <option value="" disabled>Choose a type</option>{TYPE_OPTIONS.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
            </select>
            <Input name="series" aria-label="Series" placeholder="Series (optional)" className="h-11 sm:h-9" />
            <div className="flex gap-2"><Button type="submit" className={PRESS}>Add template</Button><Button type="button" variant="ghost" className={PRESS} onClick={() => setAdding(false)}>Cancel</Button></div>
          </form>
        ) : <Button size="sm" variant="outline" className={PRESS} onClick={() => setAdding(true)}><Plus className="size-4" /> New template</Button>}
      </CardContent>
    </Card>
  );
}

function CampaignsCard({ rows }: { rows: Campaign[] }) {
  const { refresh } = useRefresh();
  const [adding, setAdding] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const f = new FormData(event.currentTarget);
    const made = await attempt(() => api<Campaign>("/api/content/campaigns", { method: "POST", headers: agentOrAdminHeaders(), body: JSON.stringify({ name: String(f.get("name") ?? ""), goal: String(f.get("goal") ?? "") || null,
      startsOn: String(f.get("startsOn") ?? "") || null, endsOn: String(f.get("endsOn") ?? "") || null }) }));
    if (made) { toast.success(`Campaign ${made.name} added`); setAdding(false); refresh(); }
  }
  return (
    <Card collapseKey="content-planning-campaigns" className="mt-4">
      <CardHeader>
        <CardTitle className="flex items-center gap-2"><Flag className="size-4" /> Campaigns</CardTitle>
        <CardDescription>A push of several pieces towards one goal, with how far along it is.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-2 text-sm">
        <div className="bits-stagger grid gap-2 md:grid-cols-2">
          {rows.map((c) => (
            <div key={c.id} className="rounded-lg border p-3 transition-shadow hover:shadow-sm">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-medium">{c.name}</span>
                <span className="text-xs text-muted-foreground">{[c.startsOn, c.endsOn].filter(Boolean).join(" to ") || "No dates"}</span>
                <Button size="sm" variant="outline" className={`ml-auto ${PRESS}`} onClick={() => setOpen(open === c.id ? null : c.id)}>{open === c.id ? "Close" : "Open"}</Button>
              </div>
              {c.goal ? <p className="mt-1 text-xs">{c.goal}</p> : null}
              <div className="mt-2 h-2 overflow-hidden rounded-full bg-muted" role="progressbar" aria-label={`${c.name} progress`} aria-valuenow={c.progress.percent} aria-valuemin={0} aria-valuemax={100}>
                <div className="h-full rounded-full bg-primary transition-[width] duration-500" style={{ width: `${c.progress.percent}%` }} />
              </div>
              <p className="mt-1 text-xs text-muted-foreground">{c.progress.done} of {c.progress.total} published{c.progress.blocked ? ` · ${c.progress.blocked} blocked or on hold` : ""}</p>
              {open === c.id ? <CampaignItems id={c.id} /> : null}
            </div>
          ))}
        </div>
        {!rows.length && !adding ? <p className="text-muted-foreground">No campaigns yet.</p> : null}
        {adding ? (
          <form onSubmit={(e) => void create(e)} className="grid gap-2 sm:grid-cols-2 animate-in fade-in slide-in-from-top-1">
            <Input name="name" required aria-label="Campaign name" placeholder="Campaign name" className="h-11 sm:h-9" />
            <Input name="goal" aria-label="Goal" placeholder="Goal (optional)" className="h-11 sm:h-9" />
            <label className="space-y-1"><span className="text-xs text-muted-foreground">Starts</span><Input name="startsOn" type="date" className="h-11 sm:h-9" /></label>
            <label className="space-y-1"><span className="text-xs text-muted-foreground">Ends</span><Input name="endsOn" type="date" className="h-11 sm:h-9" /></label>
            <div className="flex gap-2 sm:col-span-2"><Button type="submit" className={PRESS}>Add campaign</Button><Button type="button" variant="ghost" className={PRESS} onClick={() => setAdding(false)}>Cancel</Button></div>
          </form>
        ) : <Button size="sm" variant="outline" className={PRESS} onClick={() => setAdding(true)}><Plus className="size-4" /> New campaign</Button>}
      </CardContent>
    </Card>
  );
}

function CampaignItems({ id }: { id: string }) {
  const detail = useApi<CampaignDetail>(`/api/content/campaigns/${id}`);
  const { refresh } = useRefresh();
  async function add(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const item = String(new FormData(form).get("item") ?? "").trim();
    const next = await attempt(() => api<CampaignDetail>(`/api/content/campaigns/${id}/items`, { method: "PUT", headers: agentOrAdminHeaders(), body: JSON.stringify({ add: [item] }) }));
    if (next) { toast.success(`Added ${item.toUpperCase()}`); form.reset(); refresh(); }
  }
  async function remove(item: string) {
    const next = await attempt(() => api<CampaignDetail>(`/api/content/campaigns/${id}/items`, { method: "PUT", headers: agentOrAdminHeaders(), body: JSON.stringify({ remove: [item] }) }));
    if (next) { toast.success(`Removed ${item}`); refresh(); }
  }
  return (
    <div className="mt-3 space-y-2 animate-in fade-in slide-in-from-top-1">
      {detail.data?.items.length ? (
        <ul className="space-y-1">
          {detail.data.items.map((i) => (
            <li key={i.id} className="flex flex-wrap items-center gap-2">
              <Link className="underline-offset-2 hover:underline" to={`/content/${i.id}`}>{i.id} {i.title}</Link>
              <Badge variant="secondary">{detail.data!.campaign.progress.byStage.find((s) => s.stage === i.stage)?.label ?? i.stage}</Badge>
              {i.posts.map((p) => <a key={p.postUrl} className="text-xs underline" href={p.postUrl} target="_blank" rel="noreferrer">{p.platformAccount}</a>)}
              <Button size="sm" variant="ghost" className={`ml-auto ${PRESS}`} onClick={() => void remove(i.id)} aria-label={`Remove ${i.id}`}>Remove</Button>
            </li>
          ))}
        </ul>
      ) : <p className="text-xs text-muted-foreground">{detail.loading ? "Loading…" : "No items yet."}</p>}
      <form onSubmit={(e) => void add(e)} className="flex gap-2">
        <Input name="item" required aria-label="Content id to add" placeholder="Content id, like CNT-12" className="h-11 min-w-0 flex-1 sm:h-9" />
        <Button type="submit" className={PRESS}>Add</Button>
      </form>
    </div>
  );
}
