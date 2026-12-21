import { FolderOpen, Plus, Search, TriangleAlert, Users } from "@/components/animate-ui";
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
import type { CharacterSummary, ContentCharacterDetail } from "@/lib/content-characters";

const PRESS = "h-11 transition-all hover:scale-[1.02] active:scale-95 sm:h-9";

function CharacterCard({ c }: { c: CharacterSummary }) {
  return (
    <Link to={`/content/characters/${c.id}`} data-motion-card
      className="group block rounded-xl border border-border/80 bg-card p-2 shadow-xs transition-all duration-200 hover:-translate-y-0.5 hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
      <div className="flex aspect-square w-full items-center justify-center overflow-hidden rounded-lg bg-muted text-muted-foreground">
        {c.cover?.kind === "image" ? <img src={c.cover.fileUrl} alt="" loading="lazy" className="size-full object-cover transition-transform duration-300 group-hover:scale-[1.03]" />
          : c.cover?.kind === "video" ? <video src={`${c.cover.fileUrl}#t=0.5`} preload="metadata" muted playsInline aria-hidden="true" className="size-full object-cover" />
          : <Users className="size-8" />}
      </div>
      <div className="mt-2 px-1 pb-1">
        <p className="truncate font-medium transition-colors group-hover:text-primary">{c.name}</p>
        <p className="truncate text-xs text-muted-foreground">{c.id}{c.series ? ` · ${c.series}` : ""} · {c.referenceCount} image{c.referenceCount === 1 ? "" : "s"}</p>
        {c.palette.length ? (
          <div className="mt-1.5 flex gap-1" aria-label={`Palette: ${c.palette.map((p) => p.name).join(", ")}`}>
            {c.palette.slice(0, 8).map((p) => <span key={p.hex + p.name} className="size-4 rounded-full border border-border" style={{ backgroundColor: p.hex }} />)}
          </div>
        ) : null}
        {c.flags.length ? <p className="mt-1 flex items-center gap-1 text-xs text-amber-700 dark:text-amber-300"><TriangleAlert className="size-3.5" /> {c.flags.length} to check</p> : null}
      </div>
    </Link>
  );
}

export function ContentCharactersPage() {
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const q = params.get("q") ?? "";
  const archived = params.get("archived") === "include" ? "include" : "hide";
  const listQuery = new URLSearchParams({ ...(q ? { q } : {}), ...(archived !== "hide" ? { archived } : {}) }).toString();
  const query = useApi<{ characters: CharacterSummary[] }>(`/api/content/characters${listQuery ? `?${listQuery}` : ""}`, { keepPrevious: true });
  const [busy, setBusy] = useState(false);

  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const name = String(form.get("name") ?? "").trim();
    if (!name) return;
    const series = String(form.get("series") ?? "").trim();
    setBusy(true);
    try {
      const detail = await api<ContentCharacterDetail>("/api/content/characters", { method: "POST", headers: agentOrAdminHeaders(), body: JSON.stringify({ name, ...(series ? { series } : {}) }) });
      toast.success(`${detail.character.name} added`);
      navigate(`/content/characters/${detail.character.id}`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not add the character");
    } finally {
      setBusy(false);
    }
  }

  if (query.loading && !query.data) return <PageSkeleton />;
  if (!query.data) return <Page title="Characters"><ErrorState message={query.error ?? "No data"} /></Page>;
  const characters = query.data.characters;
  return (
    <Page title="Characters" description="One sheet per character: how they look from every side, their expressions, colours, voice and who they know. The reference pack hands it all to a generator."
      breadcrumbs={[{ label: "Content", to: "/content" }]} currentCrumb="Characters"
      actions={<Button asChild variant="outline" className="transition-all hover:scale-[1.03] active:scale-95"><Link to="/content/library"><FolderOpen className="size-4" /> Library</Link></Button>}>
      <div className="grid gap-4 lg:grid-cols-[1fr_2fr]">
        <Card>
          <CardHeader><CardTitle>Add a character</CardTitle><CardDescription>Just a name to start. Images and details come next.</CardDescription></CardHeader>
          <CardContent>
            <form onSubmit={create} className="grid gap-2">
              <Input name="name" required maxLength={80} placeholder="Name" aria-label="Character name" className="h-11 sm:h-9" />
              <Input name="series" maxLength={120} placeholder="Series (optional)" aria-label="Series" className="h-11 sm:h-9" />
              <Button type="submit" disabled={busy} className={PRESS}><Plus className="size-4" /> Add character</Button>
            </form>
          </CardContent>
        </Card>
        <div>
          <form role="search" className="flex flex-wrap gap-2" onSubmit={(e) => { e.preventDefault(); const v = String(new FormData(e.currentTarget).get("q") ?? "").trim(); const next = new URLSearchParams(params); if (v) next.set("q", v); else next.delete("q"); setParams(next, { replace: true }); }}>
            <div className="relative min-w-0 flex-1">
              <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
              <Input name="q" key={q} defaultValue={q} placeholder="Search names and aliases" aria-label="Search characters" className="h-11 pl-9 sm:h-9" />
            </div>
            <label className="flex h-11 items-center gap-2 text-sm sm:h-9">
              <input type="checkbox" className="size-4" checked={archived === "include"} onChange={(e) => { const next = new URLSearchParams(params); if (e.target.checked) next.set("archived", "include"); else next.delete("archived"); setParams(next, { replace: true }); }} /> Show archived
            </label>
          </form>
          {characters.length ? (
            <div className="bits-stagger mt-4 grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-4" role="list" aria-label="Characters">
              {characters.map((c) => <div role="listitem" key={c.id}>{c.archivedAt ? <div className="opacity-60"><CharacterCard c={c} /><Badge variant="outline" className="mt-1">Archived</Badge></div> : <CharacterCard c={c} />}</div>)}
            </div>
          ) : <div className="mt-4"><EmptyState title={q ? "No characters match" : "No characters yet"} description={q ? "Try another name." : "Add the first one on the left."} /></div>}
        </div>
      </div>
    </Page>
  );
}
