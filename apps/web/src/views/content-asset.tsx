import { Archive, ArrowLeft, CircleCheck, Download, ExternalLink, Link2, Plus, RotateCcw, Star, TriangleAlert } from "@/components/animate-ui";
import { useRef, useState, type FormEvent, type ReactNode } from "react";
import { Link, useParams } from "react-router";
import { toast } from "sonner";
import { IP_RISK_LEVELS, RIGHTS_ORIGINS, RIGHTS_STATUSES } from "@pm/core";
import { Page } from "@/components/page";
import { ErrorState, PageSkeleton } from "@/components/states";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { useConfirmDialog } from "@/components/ui/confirm-dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { agentOrAdminHeaders, api, useApi } from "@/lib/api";
import { VIA_LABEL } from "@/lib/content";
import {
  KIND_LABEL, ROLE_OPTIONS, describeAssetEvent, mediaLine, readMedia, roleLabel, uploadAsset, uploadProblem,
  type ContentAsset, type ContentAssetDetail, type ContentCollection, type ContentLibrary,
} from "@/lib/content-library";
import { assetEditBody } from "@/lib/content-library-edit";
import { formatWhenTime } from "@/lib/format";

const SELECT = "h-11 rounded-md border border-input bg-background px-3 text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:h-9";
const PRESS = "h-11 transition-all hover:scale-[1.02] active:scale-95 sm:h-9";

function Field({ label, hint, children, wide = false }: { label: string; hint?: string; children: ReactNode; wide?: boolean }) {
  return (
    <label className={`grid gap-1 text-sm ${wide ? "sm:col-span-2" : ""}`}>
      {label}{children}{hint ? <span className="text-xs text-muted-foreground">{hint}</span> : null}
    </label>
  );
}

function Player({ asset }: { asset: ContentAsset }) {
  if (asset.fileUrl && asset.kind === "video") {
    return <video key={asset.id} src={asset.fileUrl} controls preload="metadata" playsInline className="max-h-[70vh] w-full rounded-lg bg-black" aria-label={`Play ${asset.title}`} />;
  }
  if (asset.fileUrl && asset.kind === "audio") return <audio key={asset.id} src={asset.fileUrl} controls className="w-full" aria-label={`Play ${asset.title}`} />;
  if (asset.fileUrl && asset.kind === "image" && asset.contentType !== "image/svg+xml") {
    return <img src={asset.fileUrl} alt={asset.description ?? asset.title} className="max-h-[70vh] w-full rounded-lg bg-muted object-contain" />;
  }
  if (asset.storage === "link" && asset.url) {
    return (
      <div className="flex flex-col items-center gap-3 rounded-lg bg-muted p-8 text-center text-sm">
        <Link2 className="size-6 text-muted-foreground" />
        <p>This file lives on {asset.source ?? "another site"}. It is linked, not copied.</p>
        <Button asChild className={PRESS}><a href={asset.url} target="_blank" rel="noreferrer noopener"><ExternalLink className="size-4" /> Open on {asset.source ?? "the site"}</a></Button>
      </div>
    );
  }
  return <p className="rounded-lg bg-muted p-8 text-center text-sm text-muted-foreground">No preview for this kind of file. Download the original to open it.</p>;
}

function EditForm({ asset, onSaved }: { asset: ContentAsset; onSaved: (detail: ContentAssetDetail) => void }) {
  const [busy, setBusy] = useState(false);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const { body, error } = assetEditBody(asset, new FormData(event.currentTarget));
    if (error) { toast.error(error); return; }
    if (!body) { toast("Nothing changed"); return; }
    setBusy(true);
    try {
      const detail = await api<ContentAssetDetail>(`/api/content/library/${asset.id}`, { method: "PATCH", headers: agentOrAdminHeaders(), body: JSON.stringify(body) });
      toast.success("Saved");
      onSaved(detail);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not save");
    } finally {
      setBusy(false);
    }
  }
  const join = (list: string[]) => list.join(", ");
  return (
    <form key={`${asset.id}-${asset.version}`} onSubmit={submit} className="grid gap-3 sm:grid-cols-2">
      <Field label="Title" wide><Input name="title" defaultValue={asset.title} required maxLength={200} className="h-11 sm:h-9" /></Field>
      <Field label="What it is">
        <select name="role" defaultValue={asset.role} className={SELECT}>{ROLE_OPTIONS.map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select>
      </Field>
      <Field label="Kind">
        <select name="kind" defaultValue={asset.kind} className={SELECT}>{Object.entries(KIND_LABEL).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select>
      </Field>
      <Field label="Characters" hint="Separate with commas"><Input name="characters" defaultValue={join(asset.characters)} className="h-11 sm:h-9" /></Field>
      <Field label="Tags" hint="Separate with commas"><Input name="tags" defaultValue={join(asset.tags)} className="h-11 sm:h-9" /></Field>
      <Field label="Series"><Input name="series" defaultValue={asset.series ?? ""} className="h-11 sm:h-9" /></Field>
      <Field label="Content item" hint="CNT-12 links it both ways"><Input name="itemId" defaultValue={asset.itemId ?? ""} className="h-11 sm:h-9" /></Field>
      <Field label="Description" wide><Textarea name="description" defaultValue={asset.description ?? ""} rows={2} /></Field>
      <fieldset className="grid gap-3 rounded-lg border p-3 sm:col-span-2 sm:grid-cols-3">
        <legend className="px-1 text-sm font-medium">Frame rate</legend>
        <Field label="Claimed fps" hint="What the export settings say"><Input name="fpsClaimed" type="number" min={1} max={240} step="any" defaultValue={asset.media.fpsClaimed ?? ""} className="h-11 sm:h-9" /></Field>
        <Field label="Measured fps" hint="Only after checking the actual file"><Input name="fpsMeasured" type="number" min={1} max={240} step="any" defaultValue={asset.media.fpsMeasured ?? ""} className="h-11 sm:h-9" /></Field>
        <Field label="How it was measured" hint="For example: ffprobe on the exported mp4"><Input name="fpsMethod" defaultValue={asset.media.fpsMethod ?? ""} maxLength={200} className="h-11 sm:h-9" /></Field>
      </fieldset>
      <fieldset className="grid gap-3 rounded-lg border p-3 sm:col-span-2 sm:grid-cols-3">
        <legend className="px-1 text-sm font-medium">Rights and IP</legend>
        <Field label="Where it came from"><select name="rightsOrigin" defaultValue={asset.rightsOrigin} className={SELECT}>{RIGHTS_ORIGINS.map((v) => <option key={v} value={v}>{v.replaceAll("-", " ")}</option>)}</select></Field>
        <Field label="Rights check"><select name="rightsStatus" defaultValue={asset.rightsStatus} className={SELECT}>{RIGHTS_STATUSES.map((v) => <option key={v} value={v}>{v.replaceAll("-", " ")}</option>)}</select></Field>
        <Field label="IP risk"><select name="ipRisk" defaultValue={asset.ipRisk} className={SELECT}>{IP_RISK_LEVELS.map((v) => <option key={v} value={v}>{v}</option>)}</select></Field>
        <Field label="Franchises it draws on" hint="Separate with commas"><Input name="franchises" defaultValue={join(asset.franchises)} className="h-11 sm:h-9" /></Field>
        <Field label="AI generated">
          <select name="aiGenerated" defaultValue={asset.aiGenerated == null ? "" : asset.aiGenerated ? "yes" : "no"} className={SELECT}>
            <option value="">Not recorded</option><option value="yes">Yes</option><option value="no">No</option>
          </select>
        </Field>
      </fieldset>
      <Field label="Provider"><Input name="provider" defaultValue={asset.provider ?? ""} placeholder="Kling, Runway, Blender…" className="h-11 sm:h-9" /></Field>
      <Field label="Model"><Input name="model" defaultValue={asset.model ?? ""} className="h-11 sm:h-9" /></Field>
      <Field label="Prompt" wide><Textarea name="prompt" defaultValue={asset.prompt ?? ""} rows={3} /></Field>
      <Field label="Notes" wide><Textarea name="notes" defaultValue={asset.notes ?? ""} rows={2} /></Field>
      <div className="sm:col-span-2"><Button type="submit" disabled={busy} className={PRESS}>Save details</Button></div>
    </form>
  );
}

export function ContentAssetPage() {
  const { id = "" } = useParams();
  const query = useApi<ContentAssetDetail>(`/api/content/library/${encodeURIComponent(id)}`);
  const collections = useApi<{ collections: ContentCollection[] }>("/api/content/collections");
  const storage = useApi<ContentLibrary>("/api/content/library?limit=1");
  const [fresh, setFresh] = useState<ContentAssetDetail | null>(null);
  const [busy, setBusy] = useState(false);
  const versionInput = useRef<HTMLInputElement>(null);
  const { requestConfirm, confirmDialog } = useConfirmDialog();
  const detail = fresh && fresh.asset.id === query.data?.asset.id && fresh.asset.updatedAt! >= (query.data?.asset.updatedAt ?? "") ? fresh : query.data;

  async function run(label: string, call: () => Promise<ContentAssetDetail>) {
    setBusy(true);
    try {
      setFresh(await call());
      toast.success(label);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Something went wrong");
    } finally {
      setBusy(false);
    }
  }

  if (query.loading && !detail) return <PageSkeleton />;
  if (!detail) return <Page title="File"><ErrorState message={query.error ?? "Not found"} /></Page>;
  const { asset } = detail;
  const archived = Boolean(asset.archivedAt);
  const inCollections = new Set(detail.collections.map((c) => c.id));
  const otherCollections = (collections.data?.collections ?? []).filter((c) => !inCollections.has(c.id));

  async function addVersion(file: File | undefined) {
    if (!file) return;
    const problem = uploadProblem(file, storage.data?.facets.storage ?? null);
    if (problem) { toast.error(problem); return; }
    setBusy(true);
    try {
      const result = await uploadAsset(file, { familyId: asset.id, media: await readMedia(file), ...(asset.itemId ? { itemId: asset.itemId } : {}) }, agentOrAdminHeaders());
      toast.success(`Added ${result.asset.id} as the current version`);
      setFresh(await api<ContentAssetDetail>(`/api/content/library/${encodeURIComponent(result.asset.id)}`));
      window.history.replaceState(null, "", `/content/library/${result.asset.id}`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Upload failed");
    } finally {
      setBusy(false);
    }
  }

  async function changeCollection(collectionId: string, add: boolean) {
    setBusy(true);
    try {
      await api(`/api/content/collections/${collectionId}/assets`, { method: "PUT", headers: agentOrAdminHeaders(), body: JSON.stringify(add ? { add: [asset.id] } : { remove: [asset.id] }) });
      setFresh(await api<ContentAssetDetail>(`/api/content/library/${encodeURIComponent(asset.id)}`));
      toast.success(add ? "Added to the collection" : "Removed from the collection");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not change the collection");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Page title={asset.title} description={`${asset.id} · ${KIND_LABEL[asset.kind] ?? asset.kind}${asset.role !== "other" ? ` · ${roleLabel(asset.role)}` : ""}`}
      breadcrumbs={[{ label: "Content", to: "/content" }, { label: "Library", to: "/content/library" }]} currentCrumb={asset.id}
      actions={<Button asChild variant="outline" className="transition-all hover:scale-[1.03] active:scale-95"><Link to="/content/library"><ArrowLeft className="size-4" /> Library</Link></Button>}>
      {confirmDialog}
      <div className="sticky top-0 z-10 -mx-1 mb-4 flex flex-wrap gap-2 bg-background/90 px-1 py-2 backdrop-blur">
        {asset.downloadUrl ? (
          <Button asChild variant="outline" className={PRESS}>
            <a href={asset.downloadUrl} {...(asset.storage === "link" ? { target: "_blank", rel: "noreferrer noopener" } : { download: asset.filename ?? "" })}>
              <Download className="size-4" /> {asset.storage === "link" ? "Open original" : "Download original"}
            </a>
          </Button>
        ) : null}
        {!asset.isCurrent ? <Button variant="outline" disabled={busy} className={PRESS} onClick={() => void run("Made current", () => api<ContentAssetDetail>(`/api/content/library/${asset.id}/current`, { method: "POST", headers: agentOrAdminHeaders(), body: "{}" }))}><CircleCheck className="size-4" /> Make current</Button> : null}
        <Button variant={asset.isFinal ? "default" : "outline"} aria-pressed={asset.isFinal} disabled={busy} className={PRESS}
          onClick={() => void run(asset.isFinal ? "Unmarked final" : "Marked final", () => api<ContentAssetDetail>(`/api/content/library/${asset.id}/final`, { method: "POST", headers: agentOrAdminHeaders(), body: "{}" }))}>
          <Star className="size-4" /> {asset.isFinal ? "Final" : "Mark final"}
        </Button>
        <Button variant="outline" disabled={busy} className={PRESS} onClick={() => versionInput.current?.click()}><Plus className="size-4" /> Add new version</Button>
        <input ref={versionInput} type="file" hidden aria-label="Choose the new version" onChange={(e) => { void addVersion(e.target.files?.[0]); e.target.value = ""; }} />
        <Button variant="outline" disabled={busy} className={PRESS} onClick={async () => {
          if (!archived && !(await requestConfirm({ title: `Archive ${asset.id}?`, description: "It leaves the library views. The file and its history are kept, and you can restore it any time.", confirmLabel: "Archive" }))) return;
          if (archived) void run("Restored", () => api<ContentAssetDetail>(`/api/content/library/${asset.id}/restore`, { method: "POST", headers: agentOrAdminHeaders(), body: "{}" }));
          else void run("Archived", () => api<ContentAssetDetail>(`/api/content/library/${asset.id}/archive`, { method: "POST", headers: agentOrAdminHeaders(), body: "{}" }));
        }}>
          {archived ? <RotateCcw className="size-4" /> : <Archive className="size-4" />} {archived ? "Restore" : "Archive"}
        </Button>
      </div>

      <div className="grid gap-4 xl:grid-cols-[3fr_2fr]">
        <div className="space-y-4">
          <Card><CardContent className="pt-4">
            <Player asset={asset} />
            <div className="mt-3 flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
              {asset.isFinal ? <Badge><Star className="size-3" /> Final</Badge> : asset.isCurrent ? <Badge variant="secondary">Current version</Badge> : <Badge variant="outline">Older version</Badge>}
              {archived ? <Badge variant="outline">Archived</Badge> : null}
              <span>{mediaLine(asset) || "No size or length recorded"}</span>
              {asset.storage === "link" ? <span>· Linked from {asset.source}</span> : null}
            </div>
          </CardContent></Card>

          {asset.qaFlags.length || asset.ipFlags.length ? (
            <Card className="border-amber-500/40">
              <CardHeader><CardTitle className="flex items-center gap-2"><TriangleAlert className="size-4 text-amber-600" /> Things to check</CardTitle>
                <CardDescription>Reminders, not rejections. Frame rate counts only once it is measured on the actual file.</CardDescription></CardHeader>
              <CardContent><ul className="list-disc space-y-1 pl-5 text-sm">{[...asset.qaFlags, ...asset.ipFlags].map((f) => <li key={f}>{f}</li>)}</ul></CardContent>
            </Card>
          ) : null}

          <Card collapseKey="content-asset-details">
            <CardHeader><CardTitle>Details</CardTitle><CardDescription>Fill in what you know; nothing here is required.</CardDescription></CardHeader>
            <CardContent><EditForm asset={asset} onSaved={setFresh} /></CardContent>
          </Card>
        </div>

        <div className="space-y-4">
          <Card collapseKey="content-asset-versions">
            <CardHeader><CardTitle>Versions</CardTitle><CardDescription>Every take of this file, oldest first.</CardDescription></CardHeader>
            <CardContent className="space-y-2">
              <ol className="bits-stagger space-y-1 text-sm">
                {detail.versions.map((v) => (
                  <li key={v.id} className={`flex flex-wrap items-center gap-2 rounded-md px-2 py-1 transition-colors hover:bg-muted/40 ${v.id === asset.id ? "bg-muted/60" : ""}`}>
                    <Link className="hover:underline" to={`/content/library/${v.id}`} aria-current={v.id === asset.id ? "page" : undefined}>{v.id} · {v.title}</Link>
                    {v.isFinal ? <Badge>Final</Badge> : v.isCurrent ? <Badge variant="secondary">Current</Badge> : null}
                    {v.qaFlags.length ? <TriangleAlert className="size-3.5 text-amber-600" aria-label="Has flags" /> : null}
                  </li>
                ))}
              </ol>
              <div className="flex flex-wrap gap-2">
                {detail.versions.length > 1 ? <Button asChild variant="outline" size="sm" className="h-11 transition-all active:scale-95 sm:h-8"><Link to={`/content/library/${asset.id}/takes`}>Compare takes</Link></Button> : null}
                {asset.isFinal && !asset.archivedAt ? <Button asChild variant="ghost" size="sm" className="h-11 transition-all active:scale-95 sm:h-8"><Link to={`/content/archive/${asset.id}`}>See it in finished work</Link></Button> : null}
              </div>
            </CardContent>
          </Card>

          <Card collapseKey="content-asset-links">
            <CardHeader><CardTitle>Where it is used</CardTitle></CardHeader>
            <CardContent className="space-y-3 text-sm">
              {detail.item ? <p>Content item: <Link className="hover:underline" to={`/content/${detail.item.id}`}>{detail.item.id} · {detail.item.title}</Link></p>
                : <p className="text-muted-foreground">Not linked to a content item. Add one under Details.</p>}
              <div className="flex flex-wrap gap-2">
                {detail.collections.map((c) => (
                  <Badge key={c.id} variant="secondary" className="gap-1">
                    <Link to={`/content/library?collection=${c.id}`} className="hover:underline">{c.name}</Link>
                    <button type="button" aria-label={`Remove from ${c.name}`} disabled={busy} className="rounded px-1 transition-colors hover:bg-background" onClick={() => void changeCollection(c.id, false)}>×</button>
                  </Badge>
                ))}
              </div>
              {otherCollections.length ? (
                <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); const value = String(new FormData(e.currentTarget).get("collection") ?? ""); if (value) void changeCollection(value, true); }}>
                  <select name="collection" aria-label="Add to collection" className={SELECT} defaultValue="">
                    <option value="" disabled>Add to a collection…</option>
                    {otherCollections.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                  </select>
                  <Button type="submit" variant="outline" disabled={busy} className={PRESS}>Add</Button>
                </form>
              ) : null}
            </CardContent>
          </Card>

          <Card collapseKey="content-asset-history">
            <CardHeader><CardTitle>History</CardTitle><CardDescription>Who did what, and how.</CardDescription></CardHeader>
            <CardContent>
              <ol className="bits-stagger space-y-2 text-sm">
                {detail.events.map((e) => (
                  <li key={e.id} className="rounded-lg p-2 transition-colors hover:bg-muted/40">
                    <p><span className="font-medium">{e.actor}</span> {describeAssetEvent(e.action).toLowerCase()} <span className="text-muted-foreground">via {VIA_LABEL[e.via as keyof typeof VIA_LABEL] ?? e.via}</span></p>
                    {e.note ? <p className="text-xs text-muted-foreground">{e.note}</p> : null}
                    <p className="text-xs text-muted-foreground">{e.at ? formatWhenTime(e.at) : ""}</p>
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
