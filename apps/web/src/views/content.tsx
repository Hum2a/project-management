import { ArrowRight, CalendarDays, ChartColumn, CircleAlert, Clock, FolderOpen, Layers, Trophy, Users, Pause, Plus, ShieldCheck, Sparkles, TriangleAlert } from "@/components/animate-ui";
import { useMemo, useState, type FormEvent } from "react";
import { Link, useNavigate, useSearchParams } from "react-router";
import { toast } from "sonner";
import { Page } from "@/components/page";
import { EmptyState, ErrorState, PageSkeleton } from "@/components/states";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { KpiCard, StatusDot } from "@/components/ui-kit";
import { agentOrAdminHeaders, api, useApi } from "@/lib/api";
import {
  BOARD_COLUMNS, STAGE_LABEL, TYPE_OPTIONS, contentListQuery, groupByColumn, isGated, splitList, stageTone,
  type ContentDetail, type ContentItem, type ContentList, type ContentSummary, type PlatformAccounts,
} from "@/lib/content";
import { formatWhenTime } from "@/lib/format";
import { cn } from "@/lib/utils";

const SELECT = "h-11 rounded-md border border-input bg-background px-3 text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:h-9";

export function ContentCard({ item, onMove, moving }: { item: ContentItem; onMove: (item: ContentItem) => void; moving: boolean }) {
  const next = item.nextStage;
  const gated = isGated(next);
  return (
    <div data-motion-card className="rounded-xl border border-border/80 bg-card p-3 shadow-xs transition-all duration-200 hover:-translate-y-0.5 hover:shadow-md">
      <div className="flex items-start gap-2">
        <StatusDot tone={stageTone(item.stage)} pulse={item.stage === "blocked"} />
        <div className="min-w-0 flex-1">
          <Link to={`/content/${item.id}`} className="block font-medium leading-snug transition-colors hover:text-primary hover:underline">
            {item.title}
          </Link>
          <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
            <span className="tabular-nums">{item.id}</span>
            <Badge variant="secondary" className="transition-all">{item.typeLabel}</Badge>
            <span>{STAGE_LABEL(item.stage)}</span>
            {item.owner ? <span>· {item.owner}</span> : null}
            {item.series ? <span>· {item.series}</span> : null}
          </div>
          {item.blocker ? <p className="mt-1 text-xs text-red-600 dark:text-red-400">Blocked ({item.blocker.kind}): {item.blocker.note}</p> : null}
          {item.ipFlags.length ? (
            <p className="mt-1 flex items-center gap-1 text-xs text-amber-700 dark:text-amber-300"><TriangleAlert className="size-3.5" /> {item.ipFlags.length} rights or IP warning{item.ipFlags.length === 1 ? "" : "s"}</p>
          ) : null}
        </div>
      </div>
      {next && !item.archivedAt ? (
        <Button size="sm" variant="outline" disabled={moving || gated} title={gated ? "Needs a recorded approval first" : undefined}
          className="mt-2 h-10 w-full justify-between transition-all hover:scale-[1.01] active:scale-95 sm:h-8" onClick={() => onMove(item)}>
          <span className="truncate">{gated ? `${STAGE_LABEL(next)} needs approval` : `Move to ${STAGE_LABEL(next)}`}</span>
          <ArrowRight className="size-3.5 shrink-0" />
        </Button>
      ) : null}
    </div>
  );
}

function QuickCreate({ accounts, onCreated }: { accounts: PlatformAccounts | null; onCreated: (detail: ContentDetail) => void }) {
  const [busy, setBusy] = useState(false);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const targets = form.getAll("targets").map(String);
    const body: Record<string, unknown> = { title: String(form.get("title") ?? ""), type: String(form.get("type") ?? "other") };
    for (const key of ["summary", "series", "owner"]) {
      const value = String(form.get(key) ?? "").trim();
      if (value) body[key] = value;
    }
    const characters = splitList(String(form.get("characters") ?? ""));
    if (characters.length) body.characters = characters;
    const tags = splitList(String(form.get("tags") ?? ""));
    if (tags.length) body.tags = tags;
    if (targets.length) body.targets = targets;
    setBusy(true);
    try {
      const detail = await api<ContentDetail>("/api/content", { method: "POST", headers: agentOrAdminHeaders(), body: JSON.stringify(body) });
      toast.success(`${detail.item.id} created`);
      event.currentTarget?.reset();
      onCreated(detail);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not create it");
    } finally { setBusy(false); }
  }
  return (
    <Card className="mt-4" collapseKey="content-new">
      <CardHeader>
        <CardTitle>New content</CardTitle>
        <CardDescription>Only a title and type are needed. Fill in the rest whenever you like.</CardDescription>
      </CardHeader>
      <CardContent>
        <form onSubmit={(e) => void submit(e)} className="grid gap-3 sm:grid-cols-2">
          <label className="grid gap-1 text-sm sm:col-span-2">Title
            <Input name="title" required maxLength={200} placeholder="Moonlit ruins duel" className="h-11 sm:h-9" />
          </label>
          <label className="grid gap-1 text-sm">Type
            <select name="type" aria-label="Type" className={SELECT} defaultValue="animation">
              {TYPE_OPTIONS.map((type) => <option key={type.value} value={type.value}>{type.label}</option>)}
            </select>
          </label>
          <label className="grid gap-1 text-sm">Owner (agent key)
            <Input name="owner" placeholder="humza" className="h-11 sm:h-9" />
          </label>
          <label className="grid gap-1 text-sm">Series
            <Input name="series" placeholder="Anime duels" className="h-11 sm:h-9" />
          </label>
          <label className="grid gap-1 text-sm">Characters (comma separated)
            <Input name="characters" placeholder="Water hero, Shadow beast" className="h-11 sm:h-9" />
          </label>
          <label className="grid gap-1 text-sm sm:col-span-2">Brief
            <Input name="summary" maxLength={4000} placeholder="What it is and why" className="h-11 sm:h-9" />
          </label>
          <label className="grid gap-1 text-sm">Tags (comma separated)
            <Input name="tags" placeholder="kling, duel" className="h-11 sm:h-9" />
          </label>
          {accounts?.accounts.length ? (
            <fieldset className="grid gap-1 text-sm">
              <legend>Where it should go</legend>
              <div className="flex flex-wrap gap-2">
                {accounts.accounts.map((account) => (
                  <label key={account.key} className="flex min-h-11 items-center gap-2 rounded-md border px-3 text-sm transition-colors hover:bg-muted sm:min-h-9">
                    <input type="checkbox" name="targets" value={account.key} /> {account.platform} @{account.handle}
                  </label>
                ))}
              </div>
            </fieldset>
          ) : null}
          <div className="sm:col-span-2">
            <Button type="submit" disabled={busy} className="h-11 w-full transition-all hover:scale-[1.01] active:scale-95 sm:h-9 sm:w-auto">
              <Plus className="size-4" /> {busy ? "Creating…" : "Create"}
            </Button>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}

export function ContentPage() {
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const filters = {
    stage: params.get("stage") ?? "all", type: params.get("type") ?? "all", q: params.get("q") ?? "",
    owner: params.get("owner") ?? "", archived: (params.get("archived") ?? "hide") as "hide" | "only" | "include",
  };
  const view = params.get("view") === "list" ? "list" : "board";
  const summary = useApi<ContentSummary>("/api/content/summary");
  const listQuery = contentListQuery(filters);
  const list = useApi<ContentList>(`/api/content${listQuery ? `?${listQuery}` : ""}`, { keepPrevious: true });
  const accounts = useApi<PlatformAccounts>("/api/content/platform-accounts");
  const [moving, setMoving] = useState<string | null>(null);
  const columns = useMemo(() => groupByColumn(list.data?.items ?? []), [list.data]);
  const set = (key: string, value: string) => {
    const next = new URLSearchParams(params);
    if (!value || value === "all" || (key === "archived" && value === "hide") || (key === "view" && value === "board")) next.delete(key);
    else next.set(key, value);
    setParams(next, { replace: true });
  };

  async function move(item: ContentItem) {
    if (!item.nextStage) return;
    setMoving(item.id);
    try {
      await api<ContentDetail>(`/api/content/${item.id}/stage`, { method: "POST", headers: agentOrAdminHeaders(), body: JSON.stringify({ to: item.nextStage, expectedVersion: item.version }) });
      toast.success(`${item.id} moved to ${STAGE_LABEL(item.nextStage)}`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not move it");
    } finally { setMoving(null); }
  }

  if (summary.loading && !summary.data) return <PageSkeleton />;
  if (!summary.data) return <Page title="Content"><ErrorState message={summary.error ?? "No data"} /></Page>;
  const s = summary.data;
  const items = list.data?.items ?? [];
  return (
    <Page title="Content" description="Everything being made, what stage it is at and who owns it. Nothing publishes without a recorded approval."
      actions={<div className="flex flex-wrap gap-2">
        <Button asChild variant="outline" className="transition-all hover:scale-[1.03] active:scale-95"><Link to="/content/library"><FolderOpen className="size-4" /> Library</Link></Button>
        <Button asChild variant="outline" className="transition-all hover:scale-[1.03] active:scale-95"><Link to="/content/characters"><Users className="size-4" /> Characters</Link></Button>
        <Button asChild variant="outline" className="transition-all hover:scale-[1.03] active:scale-95"><Link to="/content/archive"><Trophy className="size-4" /> Finished work</Link></Button>
        <Button asChild variant="outline" className="transition-all hover:scale-[1.03] active:scale-95"><Link to="/content/plan"><CalendarDays className="size-4" /> Planning</Link></Button>
        <Button asChild variant="outline" className="transition-all hover:scale-[1.03] active:scale-95"><Link to="/content/costs"><Sparkles className="size-4" /> Prompts and costs</Link></Button>
        <Button asChild variant="outline" className="transition-all hover:scale-[1.03] active:scale-95"><Link to="/content/analytics"><ChartColumn className="size-4" /> Analytics</Link></Button>
        <Button asChild variant="outline" className="transition-all hover:scale-[1.03] active:scale-95"><Link to="/content/accounts"><ShieldCheck className="size-4" /> Platform accounts</Link></Button>
      </div>}>
      <div className="bits-stagger grid grid-cols-2 gap-3 xl:grid-cols-5">
        <KpiCard compact label="In progress" value={s.total} hint="Not archived" icon={<Layers className="size-4" />} href="/content" />
        <KpiCard compact label="Waiting for approval" value={s.needsApproval} hint="Tap to review" icon={<ShieldCheck className="size-4" />} tone="warning" href="/content?stage=approval&view=list" />
        <KpiCard compact label="Blocked" value={s.blocked} hint="Named blockers" icon={<CircleAlert className="size-4" />} tone="danger" href="/content?stage=blocked&view=list" />
        <KpiCard compact label="On hold" value={s.onHold} icon={<Pause className="size-4" />} href="/content?stage=on_hold&view=list" />
        <KpiCard compact label="Due within a week" value={s.dueWithinWeek} icon={<Clock className="size-4" />} />
      </div>
      <p className="mt-2 text-xs text-muted-foreground">
        Scheduled this week, publish failures and cost appear once scheduling, publishing and cost tracking exist. Until then they show as not tracked, never as zero.
      </p>

      <div className="mt-4 flex flex-wrap items-center gap-2">
        <Input aria-label="Search content" placeholder="Search titles, briefs and tags…" defaultValue={filters.q}
          onKeyDown={(e) => { if (e.key === "Enter") set("q", (e.target as HTMLInputElement).value); }}
          onBlur={(e) => set("q", e.target.value)} className="h-11 w-full transition-all sm:h-9 sm:w-64" />
        <select aria-label="Type" className={SELECT} value={filters.type} onChange={(e) => set("type", e.target.value)}>
          <option value="all">All types</option>
          {TYPE_OPTIONS.map((type) => <option key={type.value} value={type.value}>{type.label}</option>)}
        </select>
        <select aria-label="Stage" className={SELECT} value={filters.stage} onChange={(e) => set("stage", e.target.value)}>
          <option value="all">All stages</option>
          {BOARD_COLUMNS.flatMap((column) => column.stages).map((stage) => <option key={stage} value={stage}>{STAGE_LABEL(stage)}</option>)}
        </select>
        <select aria-label="Archived" className={SELECT} value={filters.archived} onChange={(e) => set("archived", e.target.value)}>
          <option value="hide">Hide archived</option>
          <option value="only">Only archived</option>
          <option value="include">Include archived</option>
        </select>
        <div className="flex gap-1">
          <Button size="sm" variant={view === "board" ? "default" : "outline"} className="hidden h-9 transition-all active:scale-95 md:inline-flex" onClick={() => set("view", "board")}>Board</Button>
          <Button size="sm" variant={view === "list" ? "default" : "outline"} className="hidden h-9 transition-all active:scale-95 md:inline-flex" onClick={() => set("view", "list")}>List</Button>
        </div>
      </div>

      {list.error ? <div className="mt-4"><ErrorState message={list.error} /></div> : null}
      {!list.loading && items.length === 0 ? (
        <div className="mt-4">
          <EmptyState title="No content here yet" description="Create the first piece below, or clear the filters." />
        </div>
      ) : null}

      {items.length ? (
        <>
          {/* Phones and list view: one column, grouped by stage. Desktop board: stages as columns. */}
          <div className={cn("mt-4 space-y-4", view === "board" && "md:hidden")}>
            {columns.filter((column) => column.items.length).map((column) => (
              <section key={column.key} aria-label={column.label}>
                <h2 className="mb-2 text-sm font-semibold">{column.label} <span className="text-muted-foreground tabular-nums">{column.items.length}</span></h2>
                <div className="bits-stagger grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
                  {column.items.map((item) => <ContentCard key={item.id} item={item} moving={moving === item.id} onMove={(i) => void move(i)} />)}
                </div>
              </section>
            ))}
          </div>
          {view === "board" ? (
            <div className="mt-4 hidden gap-3 overflow-x-auto pb-2 md:flex" role="list" aria-label="Pipeline board">
              {columns.filter((column) => column.items.length || ["idea", "brief", "production", "review", "approval"].includes(column.key)).map((column) => (
                <section key={column.key} role="listitem" aria-label={column.label} className="w-72 shrink-0 rounded-xl bg-muted/40 p-2 transition-colors">
                  <h2 className="mb-2 px-1 text-sm font-semibold">{column.label} <span className="text-muted-foreground tabular-nums">{column.items.length}</span></h2>
                  <div className="bits-stagger space-y-2">
                    {column.items.map((item) => <ContentCard key={item.id} item={item} moving={moving === item.id} onMove={(i) => void move(i)} />)}
                  </div>
                </section>
              ))}
            </div>
          ) : null}
        </>
      ) : null}

      <QuickCreate accounts={accounts.data} onCreated={(detail) => navigate(`/content/${detail.item.id}`)} />

      <Card className="mt-4" collapseKey="content-recent">
        <CardHeader><CardTitle>Latest changes</CardTitle><CardDescription>Every change is recorded with who made it and how.</CardDescription></CardHeader>
        <CardContent>
          {s.recent.length === 0 ? <p className="text-sm text-muted-foreground">Nothing yet.</p> : (
            <ul className="bits-stagger divide-y divide-border/70">
              {s.recent.map((row, i) => (
                <li key={`${row.itemId}-${row.at}-${i}`} className="flex flex-wrap items-center gap-2 py-2 text-sm transition-colors hover:bg-muted/40">
                  {row.itemId ? <Link to={`/content/${row.itemId}`} className="font-medium hover:underline">{row.title ?? row.itemId}</Link> : <span className="font-medium">Platform accounts</span>}
                  <span className="text-muted-foreground">{row.action.replace(/_/g, " ")} by {row.actor}</span>
                  <span className="ml-auto text-xs tabular-nums text-muted-foreground">{formatWhenTime(row.at)}</span>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
    </Page>
  );
}
