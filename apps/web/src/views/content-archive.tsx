import { ArrowLeft, CircleCheck, FolderOpen, Search, Trophy, TriangleAlert, Users } from "@/components/animate-ui";
import { Link, useParams, useSearchParams } from "react-router";
import { Page } from "@/components/page";
import { EmptyState, ErrorState, PageSkeleton } from "@/components/states";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { useApi } from "@/lib/api";
import { VIA_LABEL } from "@/lib/content";
import { archiveQuery, describeTakeEvent, verdictLabel, type ArchiveEntry, type ContentArchive } from "@/lib/content-takes";
import { formatWhenTime } from "@/lib/format";
import { AssetPreview } from "@/views/content-library";

const SELECT = "h-11 rounded-md border border-input bg-background px-3 text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:h-9";

export function ContentArchivePage() {
  const [params, setParams] = useSearchParams();
  const qs = archiveQuery(params);
  const query = useApi<ContentArchive>(`/api/content/archive${qs ? `?${qs}` : ""}`, { keepPrevious: true });
  const set = (key: string, value: string) => { const next = new URLSearchParams(params); if (value) next.set(key, value); else next.delete(key); setParams(next, { replace: true }); };
  if (query.loading && !query.data) return <PageSkeleton />;
  if (!query.data) return <Page title="Finished work"><ErrorState message={query.error ?? "No data"} /></Page>;
  const { entries, facets, total } = query.data;
  return (
    <Page title="Finished work" description="The animation archive: every final file, the takes tried and why the winner was chosen."
      breadcrumbs={[{ label: "Content", to: "/content" }]} currentCrumb="Finished work"
      actions={<Button asChild variant="outline" className="transition-all hover:scale-[1.03] active:scale-95"><Link to="/content/library"><FolderOpen className="size-4" /> Library</Link></Button>}>
      <form role="search" className="mb-4 flex flex-wrap gap-2" onSubmit={(e) => { e.preventDefault(); set("q", String(new FormData(e.currentTarget).get("q") ?? "").trim()); }}>
        <div className="relative min-w-0 flex-1 basis-56">
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input name="q" key={params.get("q") ?? ""} defaultValue={params.get("q") ?? ""} placeholder="Search titles and prompts" aria-label="Search finished work" className="h-11 pl-9 sm:h-9" />
        </div>
        <select aria-label="Year" className={SELECT} value={params.get("year") ?? ""} onChange={(e) => set("year", e.target.value)}>
          <option value="">Any year</option>{facets.years.map((y) => <option key={y.year} value={y.year}>{y.year} ({y.count})</option>)}
        </select>
        <select aria-label="Series" className={SELECT} value={params.get("series") ?? ""} onChange={(e) => set("series", e.target.value)}>
          <option value="">Any series</option>{facets.series.map((s) => <option key={s.name} value={s.name}>{s.name} ({s.count})</option>)}
        </select>
        <select aria-label="Character" className={SELECT} value={params.get("character") ?? ""} onChange={(e) => set("character", e.target.value)}>
          <option value="">Any character</option>{facets.characters.map((c) => <option key={c.name} value={c.name}>{c.name} ({c.count})</option>)}
        </select>
      </form>
      <p className="mb-2 text-sm text-muted-foreground" aria-live="polite">{total} finished {total === 1 ? "piece" : "pieces"}</p>
      {entries.length ? (
        <div className="bits-stagger grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3" role="list" aria-label="Finished work">
          {entries.map((e) => (
            <div role="listitem" key={e.asset.id}>
              <Link to={`/content/archive/${e.asset.id}`} data-motion-card
                className="group block rounded-xl border border-border/80 bg-card p-2 shadow-xs transition-all duration-200 hover:-translate-y-0.5 hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                <AssetPreview asset={e.asset} />
                <div className="mt-2 space-y-0.5 px-1 pb-1">
                  <p className="truncate font-medium transition-colors group-hover:text-primary">{e.asset.title}</p>
                  <p className="truncate text-xs text-muted-foreground">{e.asset.id}{e.item ? ` · ${e.item.title}` : ""}{e.asset.series ? ` · ${e.asset.series}` : ""}</p>
                  <p className="text-xs text-muted-foreground">{e.takesTried} {e.takesTried === 1 ? "take" : "takes"} tried{e.asset.createdAt ? ` · ${new Date(e.asset.createdAt).getFullYear()}` : ""}</p>
                  {e.chosenReason ? <p className="line-clamp-2 text-xs">“{e.chosenReason}”</p> : null}
                  {e.asset.qaFlags.length || e.asset.ipFlags.length ? <p className="flex items-center gap-1 text-xs text-amber-700 dark:text-amber-300"><TriangleAlert className="size-3.5" /> {e.asset.qaFlags.length + e.asset.ipFlags.length} to check</p> : null}
                </div>
              </Link>
            </div>
          ))}
        </div>
      ) : <EmptyState title={qs ? "Nothing matches" : "Nothing finished yet"} description={qs ? "Try other filters." : "Choose a take and mark it final, from Compare takes or a file's page, and it appears here."} />}
    </Page>
  );
}

export function ContentArchiveEntryPage() {
  const { id = "" } = useParams();
  const query = useApi<ArchiveEntry>(`/api/content/archive/${encodeURIComponent(id)}`);
  if (query.loading && !query.data) return <PageSkeleton />;
  if (!query.data) return <Page title="Finished work"><ErrorState message={query.error ?? "Not found"} /></Page>;
  const e = query.data;
  const a = e.asset;
  const playable = a.fileUrl && a.kind === "video";
  return (
    <Page title={a.title} description={`${a.id}${a.series ? ` · ${a.series}` : ""}${e.item ? ` · ${e.item.title}` : ""}`}
      breadcrumbs={[{ label: "Content", to: "/content" }, { label: "Finished work", to: "/content/archive" }]} currentCrumb={a.title}
      actions={<Button asChild variant="outline" className="transition-all hover:scale-[1.03] active:scale-95"><Link to="/content/archive"><ArrowLeft className="size-4" /> Finished work</Link></Button>}>
      <div className="grid gap-4 xl:grid-cols-[3fr_2fr]">
        <div className="space-y-4">
          <Card>
            <CardContent className="space-y-3 pt-4">
              {playable ? <video src={a.fileUrl!} controls playsInline preload="metadata" className="max-h-[70vh] w-full rounded-lg bg-black object-contain" /> : <AssetPreview asset={a} />}
              <div className="flex flex-wrap gap-2">
                {a.downloadUrl ? <Button asChild variant="outline" className="h-11 transition-all active:scale-95 sm:h-9"><a href={a.downloadUrl}>{a.storage === "link" ? "Open original" : "Download original"}</a></Button> : null}
                <Button asChild variant="ghost" className="h-11 transition-all active:scale-95 sm:h-9"><Link to={`/content/library/${a.id}`}>Open in the library</Link></Button>
                <Button asChild variant="ghost" className="h-11 transition-all active:scale-95 sm:h-9"><Link to={`/content/library/${a.id}/takes`}>Compare takes</Link></Button>
              </div>
            </CardContent>
          </Card>
          <Card>
            <CardHeader><CardTitle className="flex items-center gap-2"><Trophy className="size-4" /> The story</CardTitle><CardDescription>What was tried, what was chosen and why.</CardDescription></CardHeader>
            <CardContent className="space-y-3 text-sm">
              {e.choice ? <p><CircleCheck className="mr-1 inline size-4 text-primary" /><span className="font-medium">{e.choice.assetId}</span> chosen by {e.choice.chosenBy}: “{e.choice.reason}”</p>
                : <p className="text-muted-foreground">No reason was recorded; it was marked final directly.</p>}
              {a.prompt ? <div><p className="font-medium">Prompt</p><p className="whitespace-pre-wrap text-muted-foreground">{a.prompt}</p></div> : null}
              <ol className="bits-stagger space-y-1" aria-label="Takes tried">
                {e.takes.map((t) => (
                  <li key={t.asset.id} className="flex flex-wrap items-center gap-2 rounded-md px-2 py-1 transition-colors hover:bg-muted/40">
                    <Link className="hover:underline" to={`/content/library/${t.asset.id}`}>{t.asset.id} · {t.asset.title}</Link>
                    {t.chosen ? <Badge>Chosen</Badge> : <Badge variant="outline">{verdictLabel(t.review?.verdict)}</Badge>}
                    {t.review?.note ? <span className="text-muted-foreground">{t.review.note}</span> : null}
                  </li>
                ))}
              </ol>
            </CardContent>
          </Card>
        </div>
        <div className="space-y-4">
          <Card collapseKey="content-archive-about">
            <CardHeader><CardTitle>About</CardTitle></CardHeader>
            <CardContent className="space-y-2 text-sm">
              {e.item ? <p>Content item: <Link className="hover:underline" to={`/content/${e.item.id}`}>{e.item.id} · {e.item.title}</Link></p> : null}
              {e.characters.length ? <p className="flex flex-wrap items-center gap-1"><Users className="size-4" /> {e.characters.map((c) => <Link key={c.id} to={`/content/characters/${c.id}`} className="hover:underline">{c.name}</Link>)}</p>
                : a.characters.length ? <p>Characters: {a.characters.join(", ")}</p> : null}
              <p>Rights: {a.rightsOrigin.replaceAll("-", " ")} · {a.rightsStatus.replaceAll("-", " ")} · IP risk {a.ipRisk}</p>
              {[...a.qaFlags, ...a.ipFlags].length ? <ul className="list-disc pl-5 text-amber-700 dark:text-amber-300">{[...a.qaFlags, ...a.ipFlags].map((f) => <li key={f}>{f}</li>)}</ul> : null}
            </CardContent>
          </Card>
          <Card collapseKey="content-archive-history">
            <CardHeader><CardTitle>History</CardTitle></CardHeader>
            <CardContent>
              <ol className="bits-stagger space-y-2 text-sm">
                {e.events.map((ev) => (
                  <li key={ev.id} className="rounded-lg p-2 transition-colors hover:bg-muted/40">
                    <p><span className="font-medium">{ev.actor}</span> {describeTakeEvent(ev.action).toLowerCase()} {ev.assetId} <span className="text-muted-foreground">via {VIA_LABEL[ev.via] ?? ev.via}</span></p>
                    {ev.note ? <p className="text-xs text-muted-foreground">{ev.note}</p> : null}
                    <p className="text-xs text-muted-foreground">{ev.at ? formatWhenTime(ev.at) : ""}</p>
                  </li>
                ))}
              </ol>
            </CardContent>
          </Card>
        </div>
      </div>
    </Page>
  );
}
