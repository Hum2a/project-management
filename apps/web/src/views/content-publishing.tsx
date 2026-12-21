/**
 * Publishing card on a content item (PRJ-1841): a caption per platform, the
 * export package to post by hand, and recording the post's link. Projects
 * never posts anything itself.
 */
import { Check, Copy, Send } from "@/components/animate-ui";
import { useState, type FormEvent } from "react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { agentOrAdminHeaders, api, useApi } from "@/lib/api";
import {
  PUBLISH_STATE_LABEL, TEXT_LIMIT, characterCount, parseHashtags, toLocalInput,
  type ExportPackage, type PublishingView,
} from "@/lib/content-publishing";
import { formatWhenTime } from "@/lib/format";
import { useRefresh } from "@/lib/refresh";

const PRESS = "h-11 transition-all hover:scale-[1.02] active:scale-95 sm:h-9";
type Target = PublishingView["targets"][number];

export function ContentPublishingPanel({ itemId }: { itemId: string }) {
  const query = useApi<PublishingView>(`/api/content/${encodeURIComponent(itemId)}/publishing`);
  const { refresh } = useRefresh();
  const [fresh, setFresh] = useState<PublishingView | null>(null);
  const view = fresh && fresh.item.contentVersion >= (query.data?.item.contentVersion ?? 0) ? fresh : query.data;
  if (!view) return <Card collapseKey="content-item-publishing"><CardHeader><CardTitle>Publishing</CardTitle><CardDescription>{query.error ?? "Loading…"}</CardDescription></CardHeader></Card>;
  return (
    <Card collapseKey="content-item-publishing">
      <CardHeader>
        <CardTitle className="flex items-center gap-2"><Send className="size-4" /> Publishing</CardTitle>
        <CardDescription>
          Projects never posts for you. Write each platform's caption, copy the package, post it yourself, then record the post's link here.
          Changing a caption means it needs approving again.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3 text-sm">
        {view.targets.length === 0 ? <p className="text-muted-foreground">Add a platform under "Where it goes" first.</p> : null}
        {view.targets.map((target) => (
          <TargetRow key={target.platformAccount} itemId={itemId} target={target} view0={view} onView={(next) => { setFresh(next); refresh(); }} />
        ))}
        {view.publications.length ? (
          <div>
            <p className="font-medium">Posts recorded</p>
            <ul className="mt-1 space-y-1 text-xs">
              {view.publications.map((p) => (
                <li key={p.id}>
                  {p.id}: <a className="underline" href={p.postUrl} target="_blank" rel="noreferrer">{p.platformAccount}</a>, version {p.itemVersion}, by {p.postedBy}
                  {p.postedAt ? `, ${formatWhenTime(p.postedAt)}` : ""} (approval {p.approvalId})
                </li>
              ))}
            </ul>
          </div>
        ) : null}
      </CardContent>
    </Card>
  );
}

function TargetRow({ itemId, target, view0, onView }: { itemId: string; target: Target; view0: PublishingView; onView: (view: PublishingView) => void }) {
  const [mode, setMode] = useState<null | "caption" | "package" | "record">(null);
  const [busy, setBusy] = useState(false);
  const [text, setText] = useState(target.caption?.text ?? "");
  const [pack, setPack] = useState<ExportPackage | null>(null);
  const [copied, setCopied] = useState(false);
  const limit = TEXT_LIMIT[target.platform];
  const posted = target.publishState === "published";

  async function saveCaption(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setBusy(true);
    try {
      const next = await api<PublishingView>(`/api/content/${encodeURIComponent(itemId)}/captions/${encodeURIComponent(target.platformAccount)}`, {
        method: "PUT", headers: agentOrAdminHeaders(), body: JSON.stringify({
          text, title: String(form.get("title") ?? "").trim() || undefined, hashtags: parseHashtags(String(form.get("hashtags") ?? "")),
          altText: String(form.get("altText") ?? "").trim() || undefined, aiLabel: form.get("aiLabel") === "on" }) });
      toast.success("Caption saved");
      setMode(null);
      onView(next);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "That did not work");
    } finally { setBusy(false); }
  }

  async function plan(value: string) {
    const next = value ? new Date(value).toISOString() : null;
    if ((target.plannedAt ?? null) === next) return;
    setBusy(true);
    try {
      await api(`/api/content/${encodeURIComponent(itemId)}/targets/${encodeURIComponent(target.platformAccount)}/plan`, {
        method: "PUT", headers: agentOrAdminHeaders(), body: JSON.stringify({ plannedAt: next }) });
      toast.success(next ? "Planned. It still needs approval before posting." : "Plan cleared");
      onView({ ...view0, targets: view0.targets.map((t) => (t.platformAccount === target.platformAccount ? { ...t, plannedAt: next } : t)) });
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "That did not work");
    } finally { setBusy(false); }
  }

  async function openPackage() {
    setMode(mode === "package" ? null : "package");
    if (mode === "package") return;
    try {
      setPack(await api<ExportPackage>(`/api/content/${encodeURIComponent(itemId)}/package/${encodeURIComponent(target.platformAccount)}`, { headers: agentOrAdminHeaders() }));
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not load the package");
    }
  }

  async function record(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const postUrl = String(new FormData(event.currentTarget).get("postUrl") ?? "").trim();
    setBusy(true);
    try {
      const result = await api<{ duplicate: boolean; view: PublishingView }>(`/api/content/${encodeURIComponent(itemId)}/publish`, {
        method: "POST", headers: agentOrAdminHeaders(), body: JSON.stringify({ platformAccount: target.platformAccount, postUrl }) });
      toast.success(result.duplicate ? "Already recorded" : "Post recorded");
      setMode(null);
      onView(result.view);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "That did not work");
    } finally { setBusy(false); }
  }

  return (
    <div className="rounded-lg border p-3 transition-all duration-200 hover:shadow-sm">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-medium">{target.platformAccount}</span>
        <Badge variant={posted ? "default" : "secondary"}>{PUBLISH_STATE_LABEL[target.publishState] ?? target.publishState}</Badge>
        {target.postUrl ? <a className="text-xs underline" href={target.postUrl} target="_blank" rel="noreferrer">View post</a> : null}
        <div className="ml-auto flex flex-wrap gap-2">
          <Button size="sm" variant="outline" disabled={busy} className={PRESS} onClick={() => setMode(mode === "caption" ? null : "caption")}>{target.caption ? "Edit caption" : "Write caption"}</Button>
          <Button size="sm" variant="outline" disabled={busy} className={PRESS} onClick={() => void openPackage()}>Export package</Button>
          {!posted ? <Button size="sm" disabled={busy} className={PRESS} onClick={() => setMode(mode === "record" ? null : "record")}>I posted it</Button> : null}
        </div>
      </div>
      {!posted ? (
        <label className="mt-2 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          <span>Planned for (a plan, not an approval)</span>
          <Input type="datetime-local" aria-label={`Planned time for ${target.platformAccount}`} defaultValue={toLocalInput(target.plannedAt)} disabled={busy}
            className="h-11 w-auto sm:h-8" onBlur={(e) => void plan(e.currentTarget.value)} />
        </label>
      ) : null}
      {target.problems.length ? <ul className="mt-2 list-disc pl-5 text-xs text-amber-700 dark:text-amber-300">{target.problems.map((p) => <li key={p}>{p}</li>)}</ul> : null}
      {target.caption && mode !== "caption" ? <p className="mt-2 line-clamp-3 whitespace-pre-wrap text-xs text-muted-foreground">{target.caption.fullText || "(empty caption)"}</p> : null}

      {mode === "caption" ? (
        <form onSubmit={(e) => void saveCaption(e)} className="mt-3 space-y-2 animate-in fade-in slide-in-from-top-1">
          <label className="block space-y-1">
            <span className="flex justify-between text-xs text-muted-foreground"><span>Caption</span>{limit ? <span className={characterCount(text) > limit ? "text-red-600" : undefined}>{characterCount(text)} / {limit}</span> : null}</span>
            <Textarea aria-label="Caption" value={text} onChange={(e) => setText(e.target.value)} rows={4} />
          </label>
          <div className="grid gap-2 sm:grid-cols-2">
            <label className="space-y-1"><span className="text-xs text-muted-foreground">Title (YouTube, Reddit, website)</span><Input name="title" defaultValue={target.caption?.title ?? ""} className="h-11 sm:h-9" /></label>
            <label className="space-y-1"><span className="text-xs text-muted-foreground">Hashtags</span><Input name="hashtags" defaultValue={target.caption?.hashtags.map((h) => `#${h}`).join(" ") ?? ""} className="h-11 sm:h-9" /></label>
            <label className="space-y-1 sm:col-span-2"><span className="text-xs text-muted-foreground">Alt text (describes the picture for people who cannot see it)</span><Input name="altText" defaultValue={target.caption?.altText ?? ""} className="h-11 sm:h-9" /></label>
          </div>
          <label className="flex items-center gap-2"><input type="checkbox" name="aiLabel" className="size-4" defaultChecked={target.caption?.aiLabel ?? false} /> Turn on the platform's AI-generated label</label>
          <div className="flex gap-2">
            <Button type="submit" disabled={busy} className={PRESS}>Save caption</Button>
            <Button type="button" variant="ghost" className={PRESS} onClick={() => setMode(null)}>Cancel</Button>
          </div>
        </form>
      ) : null}

      {mode === "package" ? (
        <div className="mt-3 space-y-2 animate-in fade-in slide-in-from-top-1">
          {!pack ? <p className="text-muted-foreground">Loading…</p> : (
            <>
              <p className={pack.ready ? "font-medium text-emerald-700 dark:text-emerald-300" : "font-medium text-amber-700 dark:text-amber-300"}>
                {pack.ready ? "Ready to post." : "Do not post yet."}
              </p>
              {pack.problems.length ? <ul className="list-disc pl-5 text-xs">{pack.problems.map((p) => <li key={p}>{p}</li>)}</ul> : null}
              <pre className="max-h-64 overflow-auto whitespace-pre-wrap rounded-md bg-muted p-2 text-xs">{pack.text}</pre>
              <div className="flex flex-wrap gap-2">
                <Button size="sm" variant="outline" className={PRESS} onClick={() => void navigator.clipboard.writeText(pack.text).then(() => { setCopied(true); toast.success("Copied"); setTimeout(() => setCopied(false), 1500); })}>
                  {copied ? <Check className="size-4" /> : <Copy className="size-4" />} Copy
                </Button>
                {pack.file?.downloadUrl ? <Button size="sm" variant="outline" asChild className={PRESS}><a href={pack.file.downloadUrl} target="_blank" rel="noreferrer">Download the file</a></Button> : null}
              </div>
            </>
          )}
        </div>
      ) : null}

      {mode === "record" ? (
        <form onSubmit={(e) => void record(e)} className="mt-3 flex flex-wrap gap-2 animate-in fade-in slide-in-from-top-1">
          <Input name="postUrl" type="url" required aria-label="Link to the live post" placeholder="Link to the live post" className="h-11 min-w-0 flex-1 sm:h-9" />
          <Button type="submit" disabled={busy} className={PRESS}>Record post</Button>
          <Button type="button" variant="ghost" className={PRESS} onClick={() => setMode(null)}>Cancel</Button>
        </form>
      ) : null}
    </div>
  );
}
