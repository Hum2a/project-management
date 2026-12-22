/**
 * Analytics (PRJ-1847): how posts did, from numbers typed in by hand off each
 * platform's own dashboard. Nothing is scraped. Posts with no numbers yet are
 * listed so someone can fill them in.
 */
import { ChartColumn, Eye, TrendingUp, TriangleAlert } from "@/components/animate-ui";
import { useState, type FormEvent } from "react";
import { Link, useSearchParams } from "react-router";
import { toast } from "sonner";
import { Page } from "@/components/page";
import { ErrorState, PageSkeleton } from "@/components/states";
import { KpiCard } from "@/components/ui-kit";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { agentOrAdminHeaders, api, useApi } from "@/lib/api";
import { typeDef } from "@/lib/content";
import { METRIC_INPUTS, RANGES, compact, rangeFor, rate, readMetricForm, type Analytics, type PostRow, type Totals } from "@/lib/content-analytics";
import { useRefresh } from "@/lib/refresh";

const PRESS = "h-11 transition-all hover:scale-[1.02] active:scale-95 sm:h-9";

export function ContentAnalyticsPage() {
  const [params, setParams] = useSearchParams();
  const days = RANGES.find((r) => String(r.days) === params.get("days"))?.days ?? 30;
  const range = rangeFor(days);
  const data = useApi<Analytics>(`/api/content/analytics?from=${range.from}&to=${range.to}`, { keepPrevious: true });
  if (data.loading && !data.data) return <PageSkeleton />;
  if (!data.data) return <Page title="Analytics"><ErrorState message={data.error ?? "No data"} /></Page>;
  const a = data.data;
  const pick = (d: number) => { const next = new URLSearchParams(params); next.set("days", String(d)); setParams(next, { replace: true }); };
  return (
    <Page title="Analytics" description="How posts did, from numbers read off each platform's own dashboard and typed in. Nothing is scraped."
      breadcrumbs={[{ label: "Content", to: "/content" }]} currentCrumb="Analytics"
      actions={<div className="flex flex-wrap gap-2" role="group" aria-label="Date range">
        {RANGES.map((r) => <Button key={r.days} size="sm" variant={r.days === days ? "default" : "outline"} className={PRESS} aria-pressed={r.days === days} onClick={() => pick(r.days)}>{r.label}</Button>)}
      </div>}>
      <div className="bits-stagger grid grid-cols-2 gap-3 xl:grid-cols-4">
        <KpiCard compact label="Posts" value={a.posts} hint={`${a.measured} with numbers`} icon={<ChartColumn className="size-4" />} />
        <KpiCard compact label="Views" value={compact(a.totals.views)} hint="Newest numbers per post" icon={<Eye className="size-4" />} />
        <KpiCard compact label="Engagement" value={rate(a.totals.engagementRate)} hint="Likes, comments, shares and saves per view" icon={<TrendingUp className="size-4" />} />
        <KpiCard compact label="Need numbers" value={a.needsNumbers.length} hint="Posted, nothing typed in" icon={<TriangleAlert className="size-4" />} tone={a.needsNumbers.length ? "warning" : "neutral"} />
      </div>
      <div className="mt-4 grid gap-4 xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <div className="space-y-4">
          <TopPosts rows={a.top} />
          <NeedsNumbers rows={a.needsNumbers} />
        </div>
        <div className="space-y-4">
          <Breakdown title="By platform" rows={a.byPlatform} label={(l) => l} />
          <Breakdown title="By series" rows={a.bySeries} label={(l) => l} />
          <Breakdown title="By type" rows={a.byType} label={(l) => typeDef(l)?.label ?? l} />
        </div>
      </div>
    </Page>
  );
}

function TopPosts({ rows }: { rows: Analytics["top"] }) {
  return (
    <Card collapseKey="content-analytics-top">
      <CardHeader>
        <CardTitle>Top posts</CardTitle>
        <CardDescription>By views, from the newest numbers typed in for each post.</CardDescription>
      </CardHeader>
      <CardContent>
        {rows.length ? (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[34rem] text-sm">
              <caption className="sr-only">Top posts by views</caption>
              <thead><tr className="text-left text-xs text-muted-foreground"><th className="py-1 font-medium">Post</th><th className="font-medium">Platform</th><th className="text-right font-medium">Views</th><th className="text-right font-medium">Likes</th><th className="text-right font-medium">Engagement</th></tr></thead>
              <tbody className="bits-stagger">
                {rows.map((r) => (
                  <tr key={`${r.itemId}-${r.platformAccount}`} className="border-t transition-colors hover:bg-muted/40">
                    <td className="py-2"><Link to={`/content/${r.itemId}`} className="font-medium hover:underline">{r.title}</Link>{r.series ? <span className="block text-xs text-muted-foreground">{r.series}</span> : null}</td>
                    <td><a href={r.postUrl} target="_blank" rel="noreferrer" className="underline">{r.platformAccount}</a></td>
                    <td className="text-right tabular-nums">{compact(r.latest?.views ?? null)}</td>
                    <td className="text-right tabular-nums">{compact(r.latest?.likes ?? null)}</td>
                    <td className="text-right tabular-nums">{rate(r.latest?.engagementRate ?? null)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : <p className="text-sm text-muted-foreground">No numbers typed in for this period yet.</p>}
      </CardContent>
    </Card>
  );
}

function NeedsNumbers({ rows }: { rows: PostRow[] }) {
  const { refresh } = useRefresh();
  const [open, setOpen] = useState<string | null>(null);
  async function save(event: FormEvent<HTMLFormElement>, row: PostRow) {
    event.preventDefault();
    const values = Object.fromEntries([...new FormData(event.currentTarget)].map(([k, v]) => [k, String(v)]));
    const metrics = readMetricForm(values);
    if (!metrics) { toast.error("Numbers only, like 4200"); return; }
    if (!Object.keys(metrics).length) { toast.error("Fill in at least one number"); return; }
    try {
      await api(`/api/content/${row.itemId}/metrics/${row.platformAccount}`, { method: "PUT", headers: agentOrAdminHeaders(), body: JSON.stringify(metrics) });
      toast.success(`Saved numbers for ${row.title}`);
      setOpen(null);
      refresh();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "That did not work");
    }
  }
  return (
    <Card collapseKey="content-analytics-needs">
      <CardHeader>
        <CardTitle>Posts that need numbers</CardTitle>
        <CardDescription>Open the post on its platform, read the numbers off its own dashboard and type them in here.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-2 text-sm">
        {!rows.length ? <p className="text-muted-foreground">Every post in this period has numbers.</p> : null}
        <ul className="bits-stagger space-y-2" aria-label="Posts that need numbers">
          {rows.map((r) => {
            const id = `${r.itemId}-${r.platformAccount}`;
            return (
              <li key={id} className="rounded-lg border p-3">
                <div className="flex flex-wrap items-center gap-2">
                  <Link to={`/content/${r.itemId}`} className="font-medium hover:underline">{r.title}</Link>
                  <Badge variant="outline">{r.platformAccount}</Badge>
                  <a href={r.postUrl} target="_blank" rel="noreferrer" className="text-xs underline">Open the post</a>
                  <Button size="sm" variant="outline" className={`ml-auto ${PRESS}`} aria-expanded={open === id} onClick={() => setOpen(open === id ? null : id)}>Add numbers</Button>
                </div>
                {open === id ? (
                  <form onSubmit={(e) => void save(e, r)} className="mt-2 grid grid-cols-2 gap-2 animate-in fade-in slide-in-from-top-1 sm:grid-cols-3">
                    {METRIC_INPUTS.map((m) => (
                      <label key={m.key} className="space-y-1 text-xs text-muted-foreground">{m.label}<Input name={m.key} inputMode="numeric" className="h-11 sm:h-9" /></label>
                    ))}
                    <Button type="submit" className={`col-span-2 sm:col-span-3 ${PRESS}`}>Save numbers</Button>
                  </form>
                ) : null}
              </li>
            );
          })}
        </ul>
      </CardContent>
    </Card>
  );
}

function Breakdown({ title, rows, label }: { title: string; rows: { label: string; totals: Totals }[]; label: (l: string) => string }) {
  const max = Math.max(1, ...rows.map((r) => r.totals.views ?? 0));
  return (
    <Card collapseKey={`content-analytics-${title}`}>
      <CardHeader><CardTitle>{title}</CardTitle></CardHeader>
      <CardContent>
        {rows.length ? (
          <ul className="space-y-2 text-xs" aria-label={title}>
            {rows.map((r) => (
              <li key={r.label} className="grid grid-cols-[minmax(0,7rem)_1fr_auto] items-center gap-2">
                <span className="truncate">{label(r.label)}</span>
                <span className="h-2 rounded-full bg-muted"><span className="block h-full rounded-full bg-primary transition-[width] duration-700" style={{ width: `${Math.round(((r.totals.views ?? 0) / max) * 100)}%` }} /></span>
                <span className="tabular-nums">{compact(r.totals.views)} · {rate(r.totals.engagementRate)}</span>
              </li>
            ))}
          </ul>
        ) : <p className="text-sm text-muted-foreground">Nothing yet.</p>}
      </CardContent>
    </Card>
  );
}
