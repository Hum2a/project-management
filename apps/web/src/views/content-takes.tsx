import { ArrowLeft, CircleCheck, Pause, Play, Star, TriangleAlert } from "@/components/animate-ui";
import { useRef, useState, type FormEvent } from "react";
import { Link, useParams } from "react-router";
import { toast } from "sonner";
import { compareTakes } from "@pm/core";
import { Page } from "@/components/page";
import { ErrorState, PageSkeleton } from "@/components/states";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { agentOrAdminHeaders, api, useApi } from "@/lib/api";
import { VERDICTS, defaultShown, verdictLabel, type ContentTakes, type Take, type Verdict } from "@/lib/content-takes";
import { AssetPreview } from "@/views/content-library";

const PRESS = "h-11 transition-all hover:scale-[1.02] active:scale-95 sm:h-9";

function TakeColumn({ take, onChange, registerVideo }: { take: Take; onChange: (next: ContentTakes) => void; registerVideo: (id: string, el: HTMLVideoElement | null) => void }) {
  const { asset, review } = take;
  const [busy, setBusy] = useState(false);
  const [choosing, setChoosing] = useState(false);
  async function send(path: "review" | "choose", body: unknown, done: string) {
    setBusy(true);
    try {
      onChange(path === "review"
        ? await api<ContentTakes>(`/api/content/library/${asset.id}/review`, { method: "POST", headers: agentOrAdminHeaders(), body: JSON.stringify(body) })
        : await api<ContentTakes>(`/api/content/library/${asset.id}/choose`, { method: "POST", headers: agentOrAdminHeaders(), body: JSON.stringify(body) }));
      toast.success(done);
      return true;
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not save");
      return false;
    } finally {
      setBusy(false);
    }
  }
  async function saveNote(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    await send("review", { note: String(new FormData(event.currentTarget).get("note") ?? "") }, "Note saved");
  }
  async function choose(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    if (await send("choose", { reason: String(form.get("reason") ?? ""), final: form.get("final") === "on" }, `${asset.id} chosen`)) setChoosing(false);
  }
  const playable = asset.fileUrl && asset.kind === "video";
  return (
    <article aria-label={`${asset.id} ${asset.title}`} data-motion-card
      className={`flex min-w-0 flex-col gap-2 rounded-xl border p-2 transition-all duration-200 ${take.chosen ? "border-primary shadow-md" : "border-border/80"} ${review?.verdict === "reject" ? "opacity-70" : ""}`}>
      {playable
        ? <video ref={(el) => registerVideo(asset.id, el)} src={asset.fileUrl!} controls muted playsInline preload="metadata" className="aspect-video w-full rounded-lg bg-black object-contain" />
        : <AssetPreview asset={asset} />}
      <div className="flex flex-wrap items-center gap-1.5 px-1">
        <Link to={`/content/library/${asset.id}`} className="truncate text-sm font-medium hover:underline">{asset.id} · {asset.title}</Link>
        {take.chosen ? <Badge><CircleCheck className="size-3" /> Chosen</Badge> : null}
        {asset.isFinal ? <Badge variant="secondary"><Star className="size-3" /> Final</Badge> : asset.isCurrent ? <Badge variant="outline">Current</Badge> : null}
        {asset.archivedAt ? <Badge variant="outline">Archived</Badge> : null}
      </div>
      {asset.qaFlags.length ? <p className="flex items-start gap-1 px-1 text-xs text-amber-700 dark:text-amber-300"><TriangleAlert className="mt-0.5 size-3.5 shrink-0" />{asset.qaFlags.join("; ")}</p> : null}
      <div role="group" aria-label={`Verdict for ${asset.id}`} className="flex gap-1 px-1">
        {VERDICTS.map((v) => (
          <Button key={v.value} type="button" size="sm" disabled={busy} aria-pressed={review?.verdict === v.value}
            variant={review?.verdict === v.value ? (v.value === "reject" ? "destructive" : "default") : "outline"} className="h-11 flex-1 transition-all active:scale-95 sm:h-8"
            onClick={() => void send("review", { verdict: review?.verdict === v.value ? null : (v.value as Verdict) }, `${verdictLabel(v.value)}: ${asset.id}`)}>
            {v.label}
          </Button>
        ))}
      </div>
      <form onSubmit={saveNote} className="flex gap-1 px-1">
        <Input name="note" key={review?.note ?? ""} defaultValue={review?.note ?? ""} maxLength={2000} placeholder="Note, e.g. laggy on the turn" aria-label={`Note for ${asset.id}`} className="h-11 sm:h-8" />
        <Button type="submit" size="sm" variant="ghost" disabled={busy} className="h-11 transition-all active:scale-95 sm:h-8">Save</Button>
      </form>
      {!asset.archivedAt ? (choosing ? (
        <form onSubmit={choose} className="grid gap-2 rounded-lg bg-muted/40 p-2 bits-fade-in">
          <label className="grid gap-1 text-sm">Why does this take win?
            <Input name="reason" required minLength={3} maxLength={2000} autoFocus placeholder="e.g. smoothest motion, measured 60 fps" className="h-11 sm:h-9" />
          </label>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="final" className="size-4" /> Also mark it final (adds it to finished work)</label>
          <div className="flex gap-2">
            <Button type="submit" disabled={busy} className={PRESS}>Choose {asset.id}</Button>
            <Button type="button" variant="ghost" className={PRESS} onClick={() => setChoosing(false)}>Cancel</Button>
          </div>
        </form>
      ) : (
        <Button type="button" variant={take.chosen ? "outline" : "secondary"} className={`${PRESS} mx-1`} onClick={() => setChoosing(true)}>
          {take.chosen ? "Choose again with a new reason" : "Choose this take"}
        </Button>
      )) : null}
    </article>
  );
}

export function ContentTakesPage() {
  const { id = "" } = useParams();
  const query = useApi<ContentTakes>(`/api/content/library/${encodeURIComponent(id)}/takes`);
  const [fresh, setFresh] = useState<ContentTakes | null>(null);
  const [picked, setPicked] = useState<string[] | null>(null);
  const videos = useRef(new Map<string, HTMLVideoElement>());
  const data = fresh ?? query.data;
  if (query.loading && !data) return <PageSkeleton />;
  if (!data) return <Page title="Compare takes"><ErrorState message={query.error ?? "Not found"} /></Page>;
  const shown = picked ?? defaultShown(data.takes);
  const visible = data.takes.filter((t) => shown.includes(t.asset.id));
  const rows = compareTakes(visible.map((t) => t.asset));
  const registerVideo = (assetId: string, el: HTMLVideoElement | null) => { if (el) videos.current.set(assetId, el); else videos.current.delete(assetId); };
  const playAll = (play: boolean) => {
    const list = visible.map((t) => videos.current.get(t.asset.id)).filter((v): v is HTMLVideoElement => Boolean(v));
    for (const v of list) { if (play) { v.currentTime = 0; void v.play().catch(() => undefined); } else v.pause(); }
  };
  const toggle = (assetId: string) => setPicked((current) => {
    const now = current ?? shown;
    return now.includes(assetId) ? now.filter((x) => x !== assetId) : [...now, assetId].slice(-6);
  });

  return (
    <Page title="Compare takes" description="Watch the takes side by side, mark each one keep, maybe or reject, and choose the winner with a reason. Rejecting never deletes anything."
      breadcrumbs={[{ label: "Content", to: "/content" }, { label: "Library", to: "/content/library" }, { label: data.familyId, to: `/content/library/${data.familyId}` }]} currentCrumb="Compare takes"
      actions={<Button asChild variant="outline" className="transition-all hover:scale-[1.03] active:scale-95"><Link to={`/content/library/${id}`}><ArrowLeft className="size-4" /> Back to the file</Link></Button>}>
      {data.choice ? (
        <Card className="mb-4 border-primary/40">
          <CardContent className="flex flex-wrap items-center gap-2 py-3 text-sm">
            <CircleCheck className="size-4 text-primary" /> <span className="font-medium">{data.choice.assetId} was chosen</span>
            <span className="text-muted-foreground">by {data.choice.chosenBy}: “{data.choice.reason}”</span>
          </CardContent>
        </Card>
      ) : null}
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <fieldset className="flex flex-wrap gap-x-3 gap-y-1 text-sm">
          <legend className="sr-only">Takes to show</legend>
          {data.takes.map((t) => (
            <label key={t.asset.id} className="flex h-11 items-center gap-1.5 sm:h-8">
              <input type="checkbox" className="size-4" checked={shown.includes(t.asset.id)} onChange={() => toggle(t.asset.id)} />
              {t.asset.id}{t.review?.verdict ? <span className="text-muted-foreground">({verdictLabel(t.review.verdict).toLowerCase()})</span> : null}
            </label>
          ))}
        </fieldset>
        {visible.some((t) => t.asset.kind === "video" && t.asset.fileUrl) ? (
          <div className="ml-auto flex gap-2">
            <Button type="button" variant="outline" className={PRESS} onClick={() => playAll(true)}><Play className="size-4" /> Play together</Button>
            <Button type="button" variant="ghost" className={PRESS} onClick={() => playAll(false)}><Pause className="size-4" /> Pause</Button>
          </div>
        ) : null}
      </div>
      {visible.length ? (
        <div className="bits-stagger grid gap-3 sm:grid-cols-2 xl:grid-cols-[repeat(auto-fit,minmax(16rem,1fr))]">
          {visible.map((t) => <TakeColumn key={t.asset.id} take={t} onChange={setFresh} registerVideo={registerVideo} />)}
        </div>
      ) : <p className="text-sm text-muted-foreground">Tick at least one take to see it.</p>}
      {visible.length ? (
        <Card className="mt-4">
          <CardHeader><CardTitle>Side by side</CardTitle><CardDescription>Rows that differ between the takes are highlighted.</CardDescription></CardHeader>
          <CardContent className="overflow-x-auto">
            <table className="w-full min-w-[32rem] text-sm">
              <thead><tr><th scope="col" className="py-1 pr-3 text-left font-medium">Fact</th>{visible.map((t) => <th key={t.asset.id} scope="col" className="py-1 pr-3 text-left font-medium">{t.asset.id}</th>)}</tr></thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.label} className={`border-t transition-colors ${row.differs ? "bg-amber-500/10" : ""}`}>
                    <th scope="row" className="py-1.5 pr-3 text-left font-normal text-muted-foreground">{row.label}{row.differs ? <span className="sr-only"> (differs)</span> : null}</th>
                    {row.values.map((v, i) => <td key={i} className="py-1.5 pr-3 align-top">{v}</td>)}
                  </tr>
                ))}
              </tbody>
            </table>
          </CardContent>
        </Card>
      ) : null}
    </Page>
  );
}
