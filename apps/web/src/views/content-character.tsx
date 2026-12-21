import { Archive, ArrowDown, ArrowLeft, ClipboardList, Copy, Plus, RotateCcw, Star, TriangleAlert, Users } from "@/components/animate-ui";
import { useState, type FormEvent, type ReactNode } from "react";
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
  NEEDS_LABEL, RELATIONSHIP_KINDS, SLOT_OPTIONS, TURNAROUND, characterEditBody, describeCharacterEvent, move, referencesBody, toDraft,
  type CharacterReference, type ContentCharacter, type ContentCharacterDetail, type DraftReference, type PaletteColour, type ReferencePack, type Relationship,
} from "@/lib/content-characters";
import type { ContentAsset } from "@/lib/content-library";
import { formatWhenTime } from "@/lib/format";
import { AssetPreview } from "@/views/content-library";

const SELECT = "h-11 rounded-md border border-input bg-background px-3 text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:h-9";
const PRESS = "h-11 transition-all hover:scale-[1.02] active:scale-95 sm:h-9";
const SLOT_NAME: Record<string, string> = Object.fromEntries(SLOT_OPTIONS);

function Field({ label, hint, children, wide = false }: { label: string; hint?: string; children: ReactNode; wide?: boolean }) {
  return <label className={`grid gap-1 text-sm ${wide ? "sm:col-span-2" : ""}`}>{label}{children}{hint ? <span className="text-xs text-muted-foreground">{hint}</span> : null}</label>;
}

function RefTile({ r, caption }: { r: CharacterReference; caption: string }) {
  return (
    <Link to={`/content/library/${r.asset.id}`} className="group block rounded-lg border border-border/80 p-1.5 transition-all hover:-translate-y-0.5 hover:shadow-md">
      <AssetPreview asset={r.asset} className="aspect-[3/4]" />
      <p className="mt-1 flex items-center gap-1 truncate px-0.5 text-xs">
        {r.primary ? <Star className="size-3 text-amber-500" aria-label="Main image" /> : null}{caption}
        {!r.asset.isCurrent ? <span className="text-amber-600"> · older version</span> : null}
      </p>
    </Link>
  );
}

function Sheet({ detail }: { detail: ContentCharacterDetail }) {
  const { character: c, references } = detail;
  const turnaround = TURNAROUND.map((slot) => ({ slot, ref: references.find((r) => r.slot === slot) }));
  const rest = references.filter((r) => !(TURNAROUND as readonly string[]).includes(r.slot));
  return (
    <div className="space-y-4">
      <div>
        <h2 className="mb-2 text-sm font-medium">Turnaround</h2>
        <div className="bits-stagger grid grid-cols-2 gap-2 sm:grid-cols-4">
          {turnaround.map(({ slot, ref }) => ref ? <RefTile key={slot} r={ref} caption={SLOT_NAME[slot]!.replace("Turnaround: ", "")} />
            : <div key={slot} className="flex aspect-[3/4] items-center justify-center rounded-lg border border-dashed text-xs text-muted-foreground">{SLOT_NAME[slot]!.replace("Turnaround: ", "")}: not added</div>)}
        </div>
      </div>
      {rest.length ? (
        <div>
          <h2 className="mb-2 text-sm font-medium">Expressions, poses and more</h2>
          <div className="bits-stagger grid grid-cols-3 gap-2 sm:grid-cols-5">{rest.map((r) => <RefTile key={`${r.asset.id}-${r.slot}-${r.label}`} r={r} caption={r.label ?? SLOT_NAME[r.slot] ?? r.slot} />)}</div>
        </div>
      ) : null}
      {c.palette.length ? (
        <div>
          <h2 className="mb-2 text-sm font-medium">Palette</h2>
          <ul className="flex flex-wrap gap-2">
            {c.palette.map((p) => (
              <li key={p.hex + p.name}>
                <button type="button" className="flex items-center gap-2 rounded-full border px-2 py-1 text-xs transition-all hover:scale-[1.03] active:scale-95"
                  onClick={() => { void navigator.clipboard?.writeText(p.hex); toast.success(`Copied ${p.hex}`); }} aria-label={`Copy ${p.name} ${p.hex}`}>
                  <span className="size-5 rounded-full border border-border" style={{ backgroundColor: p.hex }} />{p.name} <span className="font-mono text-muted-foreground">{p.hex}</span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      <dl className="grid gap-3 text-sm sm:grid-cols-2">
        {c.description ? <div><dt className="font-medium">Look</dt><dd className="whitespace-pre-wrap text-muted-foreground">{c.description}</dd></div> : null}
        {c.personality ? <div><dt className="font-medium">Personality</dt><dd className="whitespace-pre-wrap text-muted-foreground">{c.personality}</dd></div> : null}
        {c.voice ? <div><dt className="font-medium">Voice</dt><dd className="whitespace-pre-wrap text-muted-foreground">{c.voice}</dd></div> : null}
        {c.relationships.length ? (
          <div><dt className="font-medium">Relationships</dt><dd><ul className="text-muted-foreground">{c.relationships.map((r) => <li key={r.character + r.kind}>{r.kind} of {r.character}{r.note ? ` (${r.note})` : ""}</li>)}</ul></dd></div>
        ) : null}
      </dl>
    </div>
  );
}

function ReferencesEditor({ detail, onSaved }: { detail: ContentCharacterDetail; onSaved: (d: ContentCharacterDetail) => void }) {
  const [draft, setDraft] = useState<DraftReference[]>(() => toDraft(detail.references));
  const [busy, setBusy] = useState(false);
  const pool: ContentAsset[] = [...detail.references.map((r) => r.asset), ...detail.featured].filter((a, i, all) => all.findIndex((b) => b.id === a.id) === i);
  const update = (index: number, change: Partial<DraftReference>) => setDraft((d) => d.map((r, i) => (i === index ? { ...r, ...change } : change.primary ? { ...r, primary: false } : r)));

  function add(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const assetId = String(form.get("assetId") ?? "").trim().toUpperCase();
    if (!/^ASSET-\d+$/.test(assetId)) { toast.error("Pick a file, or type its id like ASSET-12."); return; }
    const slot = String(form.get("slot") ?? "other");
    setDraft((d) => [...d, { assetId, slot, label: String(form.get("label") ?? "").trim(), primary: false, title: pool.find((a) => a.id === assetId)?.title ?? assetId }]);
    event.currentTarget.reset();
  }
  async function save() {
    const { body, error } = referencesBody(draft);
    if (error) { toast.error(error); return; }
    setBusy(true);
    try {
      const saved = await api<ContentCharacterDetail>(`/api/content/characters/${detail.character.id}/references`, { method: "PUT", headers: agentOrAdminHeaders(), body: JSON.stringify(body) });
      onSaved(saved);
      setDraft(toDraft(saved.references));
      toast.success("Reference images saved");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not save");
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="space-y-3">
      <ol className="space-y-2" aria-label="Reference images">
        {draft.map((r, i) => (
          <li key={`${r.assetId}-${i}`} className="grid gap-2 rounded-lg border p-2 transition-colors hover:bg-muted/30 sm:grid-cols-[1fr_auto]">
            <div className="grid gap-2 sm:grid-cols-[1.4fr_1fr_1fr]">
              <p className="self-center truncate text-sm"><span className="tabular-nums text-muted-foreground">{r.assetId}</span> · {r.title}</p>
              <select aria-label={`Where ${r.assetId} goes`} className={SELECT} value={r.slot} onChange={(e) => update(i, { slot: e.target.value })}>
                {SLOT_OPTIONS.map(([key, label]) => <option key={key} value={key}>{label}</option>)}
              </select>
              <Input aria-label={`Label for ${r.assetId}`} value={r.label} placeholder={NEEDS_LABEL.has(r.slot) ? "Label, e.g. angry" : "Label (optional)"} onChange={(e) => update(i, { label: e.target.value })} className="h-11 sm:h-9" />
            </div>
            <div className="flex items-center gap-1">
              <label className="flex items-center gap-1 text-xs"><input type="radio" name="primary" className="size-4" checked={r.primary} onChange={() => update(i, { primary: true })} /> Main</label>
              <Button type="button" size="icon" variant="ghost" aria-label={`Move ${r.assetId} up`} disabled={i === 0} className="transition-all active:scale-90" onClick={() => setDraft((d) => move(d, i, -1))}><ArrowDown className="size-4 rotate-180" /></Button>
              <Button type="button" size="icon" variant="ghost" aria-label={`Move ${r.assetId} down`} disabled={i === draft.length - 1} className="transition-all active:scale-90" onClick={() => setDraft((d) => move(d, i, 1))}><ArrowDown className="size-4" /></Button>
              <Button type="button" size="sm" variant="ghost" aria-label={`Remove ${r.assetId}`} className="transition-all active:scale-95" onClick={() => setDraft((d) => d.filter((_, j) => j !== i))}>Remove</Button>
            </div>
          </li>
        ))}
        {!draft.length ? <li className="text-sm text-muted-foreground">No images yet. Add files from the library below.</li> : null}
      </ol>
      <form onSubmit={add} className="grid gap-2 sm:grid-cols-[1.4fr_1fr_1fr_auto]">
        <Input name="assetId" list="character-asset-pool" placeholder="File, e.g. ASSET-12" aria-label="File to add" className="h-11 sm:h-9" />
        <datalist id="character-asset-pool">{pool.map((a) => <option key={a.id} value={a.id}>{a.title}</option>)}</datalist>
        <select name="slot" aria-label="Where it goes" className={SELECT} defaultValue="other">{SLOT_OPTIONS.map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select>
        <Input name="label" placeholder="Label" aria-label="Label for the new image" className="h-11 sm:h-9" />
        <Button type="submit" variant="outline" className={PRESS}><Plus className="size-4" /> Add</Button>
      </form>
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" disabled={busy} className={PRESS} onClick={() => void save()}>Save reference images</Button>
        <Button asChild variant="ghost" className={PRESS}><Link to={`/content/library?character=${encodeURIComponent(detail.character.name)}`}>Find files in the library</Link></Button>
      </div>
    </div>
  );
}

function EditSheet({ c, onSaved }: { c: ContentCharacter; onSaved: (d: ContentCharacterDetail) => void }) {
  const [palette, setPalette] = useState<PaletteColour[]>(c.palette);
  const [relationships, setRelationships] = useState<Relationship[]>(c.relationships);
  const [busy, setBusy] = useState(false);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const body = characterEditBody(c, new FormData(event.currentTarget), palette, relationships);
    if (!body) { toast("Nothing changed"); return; }
    setBusy(true);
    try {
      onSaved(await api<ContentCharacterDetail>(`/api/content/characters/${c.id}`, { method: "PATCH", headers: agentOrAdminHeaders(), body: JSON.stringify(body) }));
      toast.success("Saved");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not save");
    } finally {
      setBusy(false);
    }
  }
  return (
    <form key={`${c.id}-${c.version}`} onSubmit={submit} className="grid gap-3 sm:grid-cols-2">
      <Field label="Name" hint="Renaming also renames them on library files and content items"><Input name="name" defaultValue={c.name} required maxLength={80} className="h-11 sm:h-9" /></Field>
      <Field label="Also known as" hint="Separate with commas"><Input name="aliases" defaultValue={c.aliases.join(", ")} className="h-11 sm:h-9" /></Field>
      <Field label="Series"><Input name="series" defaultValue={c.series ?? ""} className="h-11 sm:h-9" /></Field>
      <Field label="Look" wide><Textarea name="description" defaultValue={c.description ?? ""} rows={2} placeholder="Hair, clothes, build, what makes them recognisable" /></Field>
      <Field label="Personality"><Textarea name="personality" defaultValue={c.personality ?? ""} rows={2} /></Field>
      <Field label="Voice"><Textarea name="voice" defaultValue={c.voice ?? ""} rows={2} placeholder="How they sound and speak" /></Field>
      <fieldset className="grid gap-2 rounded-lg border p-3 sm:col-span-2">
        <legend className="px-1 text-sm font-medium">Palette</legend>
        {palette.map((p, i) => (
          <div key={i} className="flex items-center gap-2">
            <input type="color" aria-label={`Colour ${i + 1}`} value={p.hex || "#000000"} onChange={(e) => setPalette((list) => list.map((x, j) => (j === i ? { ...x, hex: e.target.value } : x)))} className="h-11 w-12 rounded border sm:h-9" />
            <Input aria-label={`Colour ${i + 1} name`} value={p.name} placeholder="Name, e.g. coat blue" onChange={(e) => setPalette((list) => list.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))} className="h-11 sm:h-9" />
            <Button type="button" variant="ghost" size="sm" aria-label={`Remove colour ${i + 1}`} onClick={() => setPalette((list) => list.filter((_, j) => j !== i))}>Remove</Button>
          </div>
        ))}
        <Button type="button" variant="outline" size="sm" className={`${PRESS} w-fit`} onClick={() => setPalette((list) => [...list, { name: "", hex: "#3366cc" }])}><Plus className="size-4" /> Add colour</Button>
      </fieldset>
      <fieldset className="grid gap-2 rounded-lg border p-3 sm:col-span-2">
        <legend className="px-1 text-sm font-medium">Relationships</legend>
        {relationships.map((r, i) => (
          <div key={i} className="grid gap-2 sm:grid-cols-[1fr_auto_1fr_auto]">
            <Input aria-label={`Relationship ${i + 1} character`} value={r.character} placeholder="Character" onChange={(e) => setRelationships((l) => l.map((x, j) => (j === i ? { ...x, character: e.target.value } : x)))} className="h-11 sm:h-9" />
            <select aria-label={`Relationship ${i + 1} kind`} className={SELECT} value={r.kind} onChange={(e) => setRelationships((l) => l.map((x, j) => (j === i ? { ...x, kind: e.target.value } : x)))}>
              {RELATIONSHIP_KINDS.map((k) => <option key={k} value={k}>{k}</option>)}
            </select>
            <Input aria-label={`Relationship ${i + 1} note`} value={r.note ?? ""} placeholder="Note (optional)" onChange={(e) => setRelationships((l) => l.map((x, j) => (j === i ? { ...x, note: e.target.value } : x)))} className="h-11 sm:h-9" />
            <Button type="button" variant="ghost" size="sm" aria-label={`Remove relationship ${i + 1}`} onClick={() => setRelationships((l) => l.filter((_, j) => j !== i))}>Remove</Button>
          </div>
        ))}
        <Button type="button" variant="outline" size="sm" className={`${PRESS} w-fit`} onClick={() => setRelationships((l) => [...l, { character: "", kind: "friend", note: null }])}><Plus className="size-4" /> Add relationship</Button>
      </fieldset>
      <fieldset className="grid gap-3 rounded-lg border p-3 sm:col-span-2 sm:grid-cols-3">
        <legend className="px-1 text-sm font-medium">Rights and IP</legend>
        <Field label="Where they came from"><select name="rightsOrigin" defaultValue={c.rightsOrigin} className={SELECT}>{RIGHTS_ORIGINS.map((v) => <option key={v} value={v}>{v.replaceAll("-", " ")}</option>)}</select></Field>
        <Field label="Rights check"><select name="rightsStatus" defaultValue={c.rightsStatus} className={SELECT}>{RIGHTS_STATUSES.map((v) => <option key={v} value={v}>{v.replaceAll("-", " ")}</option>)}</select></Field>
        <Field label="IP risk"><select name="ipRisk" defaultValue={c.ipRisk} className={SELECT}>{IP_RISK_LEVELS.map((v) => <option key={v} value={v}>{v}</option>)}</select></Field>
        <Field label="Franchises they draw on" hint="Separate with commas" wide><Input name="franchises" defaultValue={c.franchises.join(", ")} className="h-11 sm:h-9" /></Field>
      </fieldset>
      <Field label="Notes" wide><Textarea name="notes" defaultValue={c.notes ?? ""} rows={2} /></Field>
      <div className="sm:col-span-2"><Button type="submit" disabled={busy} className={PRESS}>Save sheet</Button></div>
    </form>
  );
}

export function ContentCharacterPage() {
  const { id = "" } = useParams();
  const query = useApi<ContentCharacterDetail>(`/api/content/characters/${encodeURIComponent(id)}`);
  const [fresh, setFresh] = useState<ContentCharacterDetail | null>(null);
  const [pack, setPack] = useState<ReferencePack | null>(null);
  const [busy, setBusy] = useState(false);
  const { requestConfirm, confirmDialog } = useConfirmDialog();
  const detail = fresh && fresh.character.id === query.data?.character.id ? fresh : query.data;
  if (query.loading && !detail) return <PageSkeleton />;
  if (!detail) return <Page title="Character"><ErrorState message={query.error ?? "Not found"} /></Page>;
  const c = detail.character;
  const archived = Boolean(c.archivedAt);

  async function loadPack() {
    setBusy(true);
    try {
      const result = await api<ReferencePack>(`/api/content/characters/${c.id}/pack`);
      setPack(result);
      await navigator.clipboard?.writeText(result.text).catch(() => undefined);
      toast.success(result.ready ? "Reference pack copied" : "Reference pack copied, with things to check first");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not build the pack");
    } finally {
      setBusy(false);
    }
  }
  async function toggleArchive() {
    if (!archived && !(await requestConfirm({ title: `Archive ${c.name}?`, description: "The sheet leaves the list. Its images stay in the library, and you can restore it any time.", confirmLabel: "Archive" }))) return;
    setBusy(true);
    try {
      setFresh(archived
        ? await api<ContentCharacterDetail>(`/api/content/characters/${c.id}/restore`, { method: "POST", headers: agentOrAdminHeaders(), body: "{}" })
        : await api<ContentCharacterDetail>(`/api/content/characters/${c.id}/archive`, { method: "POST", headers: agentOrAdminHeaders(), body: "{}" }));
      toast.success(archived ? "Restored" : "Archived");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Something went wrong");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Page title={c.name} description={`${c.id}${c.series ? ` · ${c.series}` : ""}${c.aliases.length ? ` · also ${c.aliases.join(", ")}` : ""}`}
      breadcrumbs={[{ label: "Content", to: "/content" }, { label: "Characters", to: "/content/characters" }]} currentCrumb={c.name}
      actions={<Button asChild variant="outline" className="transition-all hover:scale-[1.03] active:scale-95"><Link to="/content/characters"><ArrowLeft className="size-4" /> Characters</Link></Button>}>
      {confirmDialog}
      <div className="mb-4 flex flex-wrap gap-2">
        <Button disabled={busy} className={PRESS} onClick={() => void loadPack()}><Copy className="size-4" /> Copy reference pack</Button>
        <Button variant="outline" disabled={busy} className={PRESS} onClick={() => void toggleArchive()}>
          {archived ? <RotateCcw className="size-4" /> : <Archive className="size-4" />} {archived ? "Restore" : "Archive"}
        </Button>
        {archived ? <Badge variant="outline" className="self-center">Archived</Badge> : null}
      </div>

      {detail.flags.length ? (
        <Card className="mb-4 border-amber-500/40">
          <CardHeader><CardTitle className="flex items-center gap-2"><TriangleAlert className="size-4 text-amber-600" /> Things to check</CardTitle></CardHeader>
          <CardContent><ul className="list-disc space-y-1 pl-5 text-sm">{detail.flags.map((f) => <li key={f}>{f}</li>)}</ul></CardContent>
        </Card>
      ) : null}

      {pack ? (
        <Card className="mb-4">
          <CardHeader><CardTitle className="flex items-center gap-2"><ClipboardList className="size-4" /> Reference pack {pack.ready ? <Badge>Ready</Badge> : <Badge variant="outline">Check first</Badge>}</CardTitle>
            <CardDescription>Only current versions of live images. Paste it into a prompt, or hand the API link to an agent.</CardDescription></CardHeader>
          <CardContent className="space-y-2 text-sm">
            <pre className="max-h-64 overflow-auto whitespace-pre-wrap rounded-md bg-muted p-3 text-xs">{pack.text}</pre>
            {pack.skipped.length ? <ul className="list-disc pl-5 text-amber-700 dark:text-amber-300">{pack.skipped.map((s) => <li key={s.assetId + s.slot}>Left out {s.assetId}: {s.reason}</li>)}</ul> : null}
          </CardContent>
        </Card>
      ) : null}

      <div className="grid gap-4 xl:grid-cols-[3fr_2fr]">
        <div className="space-y-4">
          <Card><CardHeader><CardTitle>Sheet</CardTitle></CardHeader><CardContent><Sheet detail={detail} /></CardContent></Card>
          <Card collapseKey="content-character-references">
            <CardHeader><CardTitle>Reference images</CardTitle><CardDescription>Pick library files for each view. The first in the list comes first in the pack.</CardDescription></CardHeader>
            <CardContent><ReferencesEditor key={detail.character.updatedAt ?? ""} detail={detail} onSaved={setFresh} /></CardContent>
          </Card>
          <Card collapseKey="content-character-edit">
            <CardHeader><CardTitle>Details</CardTitle><CardDescription>Only the name is required.</CardDescription></CardHeader>
            <CardContent><EditSheet c={c} onSaved={setFresh} /></CardContent>
          </Card>
        </div>
        <div className="space-y-4">
          <Card collapseKey="content-character-featured">
            <CardHeader><CardTitle className="flex items-center gap-2"><Users className="size-4" /> Where they appear</CardTitle></CardHeader>
            <CardContent className="space-y-3 text-sm">
              {detail.items.length ? <ul className="space-y-1">{detail.items.map((i) => <li key={i.id}><Link className="hover:underline" to={`/content/${i.id}`}>{i.id} · {i.title}</Link></li>)}</ul>
                : <p className="text-muted-foreground">No content items name them yet.</p>}
              {detail.featured.length ? (
                <div className="bits-stagger grid grid-cols-3 gap-2">
                  {detail.featured.slice(0, 12).map((a) => <Link key={a.id} to={`/content/library/${a.id}`} title={a.title} className="transition-transform hover:scale-[1.03]"><AssetPreview asset={a} /></Link>)}
                </div>
              ) : <p className="text-muted-foreground">No library files are tagged with them yet.</p>}
            </CardContent>
          </Card>
          <Card collapseKey="content-character-history">
            <CardHeader><CardTitle>History</CardTitle></CardHeader>
            <CardContent>
              <ol className="bits-stagger space-y-2 text-sm">
                {detail.events.map((e) => (
                  <li key={e.id} className="rounded-lg p-2 transition-colors hover:bg-muted/40">
                    <p><span className="font-medium">{e.actor}</span> {describeCharacterEvent(e.action).toLowerCase()} <span className="text-muted-foreground">via {VIA_LABEL[e.via] ?? e.via}</span></p>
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
