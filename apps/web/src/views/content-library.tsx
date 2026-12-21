import { CircleAlert, CircleCheck, FileText, FolderOpen, Layers, Link2, List, Plus, Search, Star, TriangleAlert, Users } from "@/components/animate-ui";
import { useRef, useState, type DragEvent, type FormEvent } from "react";
import { Link, useSearchParams } from "react-router";
import { toast } from "sonner";
import { Page } from "@/components/page";
import { EmptyState, ErrorState, PageSkeleton } from "@/components/states";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { agentOrAdminHeaders, api, useApi } from "@/lib/api";
import {
  KIND_LABEL, filesFromDrop, formatSize, libraryQuery, mediaLine, readMedia, roleLabel, uploadAsset, uploadProblem,
  type ContentAsset, type ContentAssetImport, type ContentCollection, type ContentLibrary, type LibraryStorage,
} from "@/lib/content-library";
import { cn } from "@/lib/utils";

const SELECT = "h-11 rounded-md border border-input bg-background px-3 text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:h-9";
const PRESS = "h-11 transition-all hover:scale-[1.02] active:scale-95 sm:h-9";

/** A still for the card: the image itself, or the video's first frame. Links show where they live. */
export function AssetPreview({ asset, className }: { asset: ContentAsset; className?: string }) {
  const box = cn("flex aspect-video w-full items-center justify-center overflow-hidden rounded-lg bg-muted text-muted-foreground", className);
  if (asset.fileUrl && asset.kind === "image" && asset.contentType !== "image/svg+xml") {
    return <div className={box}><img src={asset.fileUrl} alt="" loading="lazy" className="size-full object-cover transition-transform duration-300 group-hover:scale-[1.03]" /></div>;
  }
  if (asset.fileUrl && asset.kind === "video") {
    // #t asks the browser for a frame a moment in, which works as a poster without storing one.
    return <div className={box}><video src={`${asset.fileUrl}#t=0.5`} preload="metadata" muted playsInline aria-hidden="true" className="size-full object-cover" /></div>;
  }
  return (
    <div className={box}>
      {asset.storage === "link" ? <Link2 className="size-6" /> : <FileText className="size-6" />}
      <span className="ml-2 text-xs">{asset.storage === "link" ? asset.source ?? "Link" : KIND_LABEL[asset.kind] ?? asset.kind}</span>
    </div>
  );
}

function AssetCard({ asset }: { asset: ContentAsset }) {
  const line = mediaLine(asset);
  return (
    <Link to={`/content/library/${asset.id}`} data-motion-card
      className="group block rounded-xl border border-border/80 bg-card p-2 shadow-xs transition-all duration-200 hover:-translate-y-0.5 hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
      <AssetPreview asset={asset} />
      <div className="mt-2 min-w-0 px-1 pb-1">
        <p className="truncate font-medium leading-snug transition-colors group-hover:text-primary">{asset.title}</p>
        <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
          <span className="tabular-nums">{asset.id}</span>
          <Badge variant="secondary">{KIND_LABEL[asset.kind] ?? asset.kind}</Badge>
          {asset.isFinal ? <Badge><Star className="size-3" /> Final</Badge> : !asset.isCurrent ? <span>Older version</span> : null}
          {asset.role !== "other" ? <span>{roleLabel(asset.role)}</span> : null}
        </div>
        {line ? <p className="mt-1 text-xs text-muted-foreground">{line}</p> : null}
        {asset.characters.length ? <p className="mt-1 truncate text-xs">{asset.characters.join(", ")}</p> : null}
        {asset.qaFlags.length || asset.ipFlags.length ? (
          <p className="mt-1 flex items-center gap-1 text-xs text-amber-700 dark:text-amber-300">
            <TriangleAlert className="size-3.5" /> {asset.qaFlags.length + asset.ipFlags.length} flag{asset.qaFlags.length + asset.ipFlags.length === 1 ? "" : "s"} to check
          </p>
        ) : null}
      </div>
    </Link>
  );
}

function AssetRow({ asset }: { asset: ContentAsset }) {
  return (
    <li className="flex items-center gap-3 rounded-lg p-2 transition-colors hover:bg-muted/40">
      <AssetPreview asset={asset} className="w-24 shrink-0 sm:w-32" />
      <div className="min-w-0 flex-1">
        <Link to={`/content/library/${asset.id}`} className="block truncate font-medium transition-colors hover:text-primary hover:underline">{asset.title}</Link>
        <p className="truncate text-xs text-muted-foreground">
          {asset.id} · {KIND_LABEL[asset.kind] ?? asset.kind}{asset.role !== "other" ? ` · ${roleLabel(asset.role)}` : ""}{mediaLine(asset) ? ` · ${mediaLine(asset)}` : ""}
          {asset.storage === "link" ? ` · ${asset.source ?? "Link"}` : ""}
        </p>
        {asset.tags.length ? <p className="truncate text-xs">{asset.tags.join(", ")}</p> : null}
      </div>
      {asset.isFinal ? <Badge>Final</Badge> : null}
      {asset.qaFlags.length || asset.ipFlags.length ? <TriangleAlert className="size-4 shrink-0 text-amber-600" aria-label="Has flags to check" /> : null}
    </li>
  );
}

interface QueueEntry { key: string; name: string; state: "waiting" | "uploading" | "done" | "failed"; message?: string; assetId?: string }

function Importer({ storage, itemId, collection }: { storage: LibraryStorage | null; itemId: string; collection: string }) {
  const [queue, setQueue] = useState<QueueEntry[]>([]);
  const [dragging, setDragging] = useState(false);
  const [linkBusy, setLinkBusy] = useState(false);
  const filesInput = useRef<HTMLInputElement>(null);
  const folderInput = useRef<HTMLInputElement>(null);
  const patch = (key: string, change: Partial<QueueEntry>) => setQueue((q) => q.map((e) => (e.key === key ? { ...e, ...change } : e)));

  async function importFiles(files: File[]) {
    if (!files.length) return;
    const entries = files.map((file, index) => ({ file, entry: { key: `${Date.now()}-${index}-${file.name}`, name: file.webkitRelativePath || file.name, state: "waiting" as const } }));
    setQueue((q) => [...entries.map((e) => e.entry), ...q].slice(0, 200));
    let next = 0;
    let done = 0;
    // Three at a time: quick for a folder, gentle on the Worker.
    async function worker() {
      while (next < entries.length) {
        const { file, entry } = entries[next++]!;
        const problem = uploadProblem(file, storage);
        if (problem) { patch(entry.key, { state: "failed", message: problem }); continue; }
        patch(entry.key, { state: "uploading" });
        try {
          const media = await readMedia(file);
          const meta: Record<string, unknown> = { media };
          if (itemId) meta.itemId = itemId;
          if (collection) meta.collection = collection;
          const result = await uploadAsset(file, meta, agentOrAdminHeaders());
          done += 1;
          patch(entry.key, { state: "done", assetId: result.asset.id, message: result.duplicates.length ? `Same file as ${result.duplicates.join(", ")}` : undefined });
        } catch (error) {
          patch(entry.key, { state: "failed", message: error instanceof Error ? error.message : "Upload failed" });
        }
      }
    }
    await Promise.all([worker(), worker(), worker()]);
    if (done) toast.success(`Imported ${done} file${done === 1 ? "" : "s"}`);
  }

  async function onDrop(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    setDragging(false);
    await importFiles(await filesFromDrop(event.dataTransfer.items, event.dataTransfer.files));
  }

  async function importLink(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const target = event.currentTarget;
    const form = new FormData(target);
    const body: Record<string, unknown> = { url: String(form.get("url") ?? "").trim() };
    const title = String(form.get("title") ?? "").trim();
    if (title) body.title = title;
    if (itemId) body.itemId = itemId;
    if (collection) body.collection = collection;
    setLinkBusy(true);
    try {
      const result = await api<ContentAssetImport>("/api/content/library", { method: "POST", headers: agentOrAdminHeaders(), body: JSON.stringify(body) });
      toast.success(`Imported ${result.asset.id}`, { description: result.duplicates.length ? `Same link as ${result.duplicates.join(", ")}` : undefined });
      target.reset();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not import the link");
    } finally {
      setLinkBusy(false);
    }
  }

  return (
    <Card collapseKey="content-library-import">
      <CardHeader>
        <CardTitle>Add to the library</CardTitle>
        <CardDescription>Drop files or a whole folder, or paste a link. Details can wait: everything is searchable straight away and can be filled in later.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        <div
          role="group" aria-label="Drop files here"
          onDragOver={(event) => { event.preventDefault(); setDragging(true); }}
          onDragLeave={() => setDragging(false)}
          onDrop={(event) => void onDrop(event)}
          className={cn("flex flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed p-6 text-center text-sm transition-all duration-200",
            dragging ? "scale-[1.01] border-primary bg-primary/5" : "border-border")}
        >
          <FolderOpen className="size-6 text-muted-foreground" />
          <p>Drop files or folders here</p>
          <div className="flex flex-wrap justify-center gap-2">
            <Button type="button" variant="outline" className={PRESS} onClick={() => filesInput.current?.click()}><Plus className="size-4" /> Choose files</Button>
            <Button type="button" variant="outline" className={PRESS} onClick={() => folderInput.current?.click()}><FolderOpen className="size-4" /> Choose a folder</Button>
          </div>
          <p className="text-xs text-muted-foreground">{storage?.note ?? "Files up to 5 MB, or import bigger ones as links."}</p>
          <input ref={filesInput} type="file" multiple hidden aria-label="Choose files" onChange={(e) => { void importFiles([...(e.target.files ?? [])]); e.target.value = ""; }} />
          <input ref={folderInput} type="file" multiple hidden aria-label="Choose a folder" {...{ webkitdirectory: "", directory: "" }}
            onChange={(e) => { void importFiles([...(e.target.files ?? [])].filter((f) => !f.name.startsWith("."))); e.target.value = ""; }} />
        </div>
        <form onSubmit={importLink} className="grid gap-2 sm:grid-cols-[2fr_1fr_auto]">
          <Input name="url" type="url" required placeholder="https://drive.google.com/…" aria-label="Link to import" className="h-11 sm:h-9" />
          <Input name="title" placeholder="Title (optional)" aria-label="Title for the link" className="h-11 sm:h-9" />
          <Button type="submit" disabled={linkBusy} className={PRESS}><Link2 className="size-4" /> Import link</Button>
        </form>
        {queue.length ? (
          <ul className="bits-stagger max-h-64 space-y-1 overflow-y-auto text-sm" aria-label="Import progress" aria-live="polite">
            {queue.map((e) => (
              <li key={e.key} className="flex items-start gap-2 rounded-md px-2 py-1 transition-colors hover:bg-muted/40">
                {e.state === "done" ? <CircleCheck className="mt-0.5 size-4 shrink-0 text-emerald-600" />
                  : e.state === "failed" ? <CircleAlert className="mt-0.5 size-4 shrink-0 text-red-600" />
                  : <span className="mt-1.5 size-2.5 shrink-0 animate-pulse rounded-full bg-primary" />}
                <div className="min-w-0 flex-1">
                  <p className="truncate">{e.assetId ? <Link className="hover:underline" to={`/content/library/${e.assetId}`}>{e.name}</Link> : e.name}</p>
                  <p className="text-xs text-muted-foreground">{e.state === "waiting" ? "Waiting" : e.state === "uploading" ? "Uploading" : e.message ?? (e.state === "done" ? `Imported as ${e.assetId}` : "")}</p>
                </div>
              </li>
            ))}
          </ul>
        ) : null}
      </CardContent>
    </Card>
  );
}

function Collections({ collections, active, onPick }: { collections: ContentCollection[]; active: string; onPick: (id: string) => void }) {
  const [busy, setBusy] = useState(false);
  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const target = event.currentTarget;
    const name = String(new FormData(target).get("name") ?? "").trim();
    if (!name) return;
    setBusy(true);
    try {
      const created = await api<ContentCollection>("/api/content/collections", { method: "POST", headers: agentOrAdminHeaders(), body: JSON.stringify({ name }) });
      toast.success(`Collection ${created.name} made`);
      target.reset();
      onPick(created.id);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not make the collection");
    } finally {
      setBusy(false);
    }
  }
  return (
    <Card collapseKey="content-library-collections">
      <CardHeader><CardTitle>Collections</CardTitle><CardDescription>Hand-picked sets: a character's references, a series' finals.</CardDescription></CardHeader>
      <CardContent className="space-y-3">
        <div className="flex flex-wrap gap-2">
          {collections.map((c) => (
            <Button key={c.id} size="sm" variant={active === c.id ? "default" : "outline"} aria-pressed={active === c.id} className={PRESS}
              onClick={() => onPick(active === c.id ? "" : c.id)}>
              {c.name} <span className="tabular-nums opacity-70">{c.count}</span>
            </Button>
          ))}
          {!collections.length ? <p className="text-sm text-muted-foreground">None yet.</p> : null}
        </div>
        <form onSubmit={create} className="flex gap-2">
          <Input name="name" required maxLength={120} placeholder="New collection name" aria-label="New collection name" className="h-11 sm:h-9" />
          <Button type="submit" variant="outline" disabled={busy} className={PRESS}><Plus className="size-4" /> Make</Button>
        </form>
      </CardContent>
    </Card>
  );
}

export function ContentLibraryPage() {
  const [params, setParams] = useSearchParams();
  const filters = {
    q: params.get("q") ?? "", kind: params.get("kind") ?? "", tag: params.get("tag") ?? "", character: params.get("character") ?? "",
    collection: params.get("collection") ?? "", item: params.get("item") ?? "", current: params.get("current") === "1", archived: params.get("archived") ?? "hide",
  };
  const view = params.get("view") === "list" ? "list" : "grid";
  const listQuery = libraryQuery(filters);
  const library = useApi<ContentLibrary>(`/api/content/library${listQuery ? `?${listQuery}` : ""}`, { keepPrevious: true });
  const set = (key: string, value: string) => {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value); else next.delete(key);
    setParams(next, { replace: true });
  };

  if (library.loading && !library.data) return <PageSkeleton />;
  if (!library.data) return <Page title="Library"><ErrorState message={library.error ?? "No data"} /></Page>;
  const { assets, total, facets } = library.data;
  const filtered = Boolean(filters.q || filters.kind || filters.tag || filters.character || filters.collection || filters.item || filters.current || filters.archived !== "hide");

  return (
    <Page title="Library" description="Every animation, take, character sheet and reference in one place. Flags are reminders to check, never rejections."
      breadcrumbs={[{ label: "Content", to: "/content" }]} currentCrumb="Library"
      actions={<div className="flex flex-wrap gap-2"><Button asChild variant="outline" className="transition-all hover:scale-[1.03] active:scale-95"><Link to="/content/characters"><Users className="size-4" /> Characters</Link></Button><Button asChild variant="outline" className="transition-all hover:scale-[1.03] active:scale-95"><Link to="/content"><Layers className="size-4" /> Pipeline</Link></Button></div>}>
      <div className="grid gap-4 xl:grid-cols-[2fr_1fr]">
        <Importer storage={facets.storage} itemId={filters.item} collection={filters.collection} />
        <Collections collections={facets.collections} active={filters.collection} onPick={(id) => set("collection", id)} />
      </div>

      <form role="search" className="mt-4 flex flex-wrap items-center gap-2" onSubmit={(e) => { e.preventDefault(); set("q", String(new FormData(e.currentTarget).get("q") ?? "").trim()); }}>
        <div className="relative min-w-0 flex-1 basis-56">
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input name="q" defaultValue={filters.q} key={filters.q} placeholder="Search titles, tags, characters, prompts" aria-label="Search the library" className="h-11 pl-9 sm:h-9" />
        </div>
        <select aria-label="Kind" className={SELECT} value={filters.kind} onChange={(e) => set("kind", e.target.value)}>
          <option value="">Any kind</option>
          {Object.entries(KIND_LABEL).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
        </select>
        <select aria-label="Character" className={SELECT} value={filters.character} onChange={(e) => set("character", e.target.value)}>
          <option value="">Any character</option>
          {facets.characters.map((f) => <option key={f.name} value={f.name}>{f.name} ({f.count})</option>)}
        </select>
        <select aria-label="Tag" className={SELECT} value={filters.tag} onChange={(e) => set("tag", e.target.value)}>
          <option value="">Any tag</option>
          {facets.tags.map((f) => <option key={f.name} value={f.name}>{f.name} ({f.count})</option>)}
        </select>
        <select aria-label="Archived" className={SELECT} value={filters.archived} onChange={(e) => set("archived", e.target.value === "hide" ? "" : e.target.value)}>
          <option value="hide">Hide archived</option>
          <option value="include">Include archived</option>
          <option value="only">Only archived</option>
        </select>
        <label className="flex h-11 items-center gap-2 text-sm sm:h-9">
          <input type="checkbox" checked={filters.current} onChange={(e) => set("current", e.target.checked ? "1" : "")} className="size-4" /> Current versions only
        </label>
        <div className="flex gap-1" role="group" aria-label="Layout">
          <Button type="button" size="sm" variant={view === "grid" ? "default" : "outline"} aria-pressed={view === "grid"} className={PRESS} onClick={() => set("view", "")}><Layers className="size-4" /> Grid</Button>
          <Button type="button" size="sm" variant={view === "list" ? "default" : "outline"} aria-pressed={view === "list"} className={PRESS} onClick={() => set("view", "list")}><List className="size-4" /> List</Button>
        </div>
      </form>

      <div className="mt-3 flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
        <span aria-live="polite">{total} file{total === 1 ? "" : "s"}{filtered ? " match" : ""}</span>
        {filters.item ? <Badge variant="secondary">Linked to {filters.item}</Badge> : null}
        {filtered ? <Button size="sm" variant="ghost" className={PRESS} onClick={() => setParams(new URLSearchParams(view === "list" ? { view } : {}), { replace: true })}>Clear filters</Button> : null}
        <span className="ml-auto text-xs">{facets.storage.mode === "postgres" ? `${formatSize(facets.storage.postgresUsedBytes)} of ${formatSize(facets.storage.postgresQuotaBytes)} used` : "Stored in R2"}</span>
      </div>

      {assets.length === 0 ? (
        <div className="mt-4"><EmptyState title={filtered ? "Nothing matches" : "The library is empty"} description={filtered ? "Try fewer filters." : "Drop some files above, or import a link."} /></div>
      ) : view === "grid" ? (
        <div className="bits-stagger mt-4 grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5" role="list" aria-label="Library files">
          {assets.map((asset) => <div role="listitem" key={asset.id}><AssetCard asset={asset} /></div>)}
        </div>
      ) : (
        <ul className="bits-stagger mt-4 space-y-1" aria-label="Library files">{assets.map((asset) => <AssetRow key={asset.id} asset={asset} />)}</ul>
      )}
    </Page>
  );
}
