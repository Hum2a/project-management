import { useEffect, useState } from "react";
import { Link } from "react-router";
import { toast } from "sonner";
import { api, savedViewHeaders, useApi } from "@/lib/api";
import { mergeSavedViews } from "@/lib/saved-views";
import type { SavedView } from "@/lib/types";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

const PRESET_KEY = "pm-issue-presets";
const IMPORTED_KEY = "pm-issue-presets-imported";

interface Preset {
  name: string;
  search: string;
}

export function SavedViewsBar({ query }: { query: string }) {
  const remote = useApi<{ views: SavedView[] }>("/api/saved-views");
  const [views, setViews] = useState<SavedView[]>([]);
  const [name, setName] = useState("");
  const [pinned, setPinned] = useState(false);
  const [busy, setBusy] = useState(false);
  const [imported, setImported] = useState(() => localStorage.getItem(IMPORTED_KEY) === "1");
  const presets = readPresets();

  useEffect(() => {
    // Merge, never overwrite: a late fetch must not drop a view that
    // was just saved locally (PRJ-704 e2e race).
    const fetched = remote.data?.views;
    if (fetched) setViews((current) => mergeSavedViews(fetched, current));
  }, [remote.data]);

  function publish(next: SavedView[] | ((current: SavedView[]) => SavedView[])) {
    setViews((current) => (typeof next === "function" ? next(current) : next));
    window.dispatchEvent(new Event("pm-saved-views"));
  }

  async function save() {
    const trimmed = name.trim();
    if (!trimmed) return;
    setBusy(true);
    try {
      const created = await api<SavedView>("/api/saved-views", {
        method: "POST",
        headers: savedViewHeaders(),
        body: JSON.stringify({ name: trimmed, query, pinned }),
      });
      publish((current) => mergeSavedViews([...current, created], current));
      setName("");
      toast.success("Saved view");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not save the view");
    } finally {
      setBusy(false);
    }
  }

  async function patch(id: string, body: { pinned?: boolean }) {
    try {
      const updated = await api<SavedView>(`/api/saved-views/${id}`, {
        method: "PATCH",
        headers: savedViewHeaders(),
        body: JSON.stringify(body),
      });
      publish(views.map((view) => (view.id === id ? updated : view)));
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not update the view");
    }
  }

  async function remove(id: string) {
    try {
      await api(`/api/saved-views/${id}`, { method: "DELETE", headers: savedViewHeaders(), body: "{}" });
      publish(views.filter((view) => view.id !== id));
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not delete the view");
    }
  }

  async function move(id: string, direction: -1 | 1) {
    const index = views.findIndex((view) => view.id === id);
    const nextIndex = index + direction;
    if (index < 0 || nextIndex < 0 || nextIndex >= views.length) return;
    const next = views.slice();
    const [row] = next.splice(index, 1);
    if (!row) return;
    next.splice(nextIndex, 0, row);
    publish(next);
    try {
      const result = await api<{ views: SavedView[] }>("/api/saved-views/reorder", {
        method: "POST",
        headers: savedViewHeaders(),
        body: JSON.stringify({ ids: next.map((view) => view.id) }),
      });
      publish(result.views);
    } catch (error) {
      publish(views);
      toast.error(error instanceof Error ? error.message : "Could not reorder views");
    }
  }

  async function importPresets() {
    setBusy(true);
    try {
      const created: SavedView[] = [];
      for (const preset of presets) {
        created.push(await api<SavedView>("/api/saved-views", {
          method: "POST",
          headers: savedViewHeaders(),
          body: JSON.stringify({ name: preset.name, query: preset.search, pinned: false }),
        }));
      }
      localStorage.setItem(IMPORTED_KEY, "1");
      setImported(true);
      publish((current) => mergeSavedViews([...current, ...created], current));
      toast.success("Imported browser presets");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Import needs an admin token or an agent token");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <Input className="w-40" placeholder="View name" aria-label="View name" value={name} onChange={(event) => setName(event.target.value)} />
        <label className="flex items-center gap-1 text-xs text-muted-foreground">
          <input type="checkbox" checked={pinned} onChange={(event) => setPinned(event.target.checked)} />
          Pin
        </label>
        <Button size="sm" variant="outline" disabled={busy} onClick={() => void save()}>Save view</Button>
        {presets.length > 0 && !imported ? (
          <Button size="sm" variant="ghost" disabled={busy} onClick={() => void importPresets()}>Import browser presets</Button>
        ) : null}
      </div>
      {views.length > 0 ? (
        <div className="flex flex-wrap items-center gap-2">
          {views.map((view, index) => (
            <span key={view.id} className="inline-flex items-center gap-1 rounded-md border px-1 py-0.5">
              <Button size="sm" variant="ghost" asChild>
                <Link to={view.query ? `/issues?${view.query}` : "/issues"}>
                  {view.icon ? <span aria-hidden="true">{view.icon}</span> : null}
                  {view.name}
                </Link>
              </Button>
              <Button size="sm" variant="ghost" aria-label={view.pinned ? `Unpin ${view.name}` : `Pin ${view.name}`} onClick={() => void patch(view.id, { pinned: !view.pinned })}>
                {view.pinned ? "Unpin" : "Pin"}
              </Button>
              <Button size="sm" variant="ghost" aria-label={`Move ${view.name} up`} disabled={index === 0} onClick={() => void move(view.id, -1)}>Up</Button>
              <Button size="sm" variant="ghost" aria-label={`Move ${view.name} down`} disabled={index === views.length - 1} onClick={() => void move(view.id, 1)}>Down</Button>
              <Button size="sm" variant="ghost" aria-label={`Delete ${view.name}`} onClick={() => void remove(view.id)}>Delete</Button>
            </span>
          ))}
        </div>
      ) : null}
    </div>
  );
}

function readPresets(): Preset[] {
  try {
    const parsed = JSON.parse(localStorage.getItem(PRESET_KEY) ?? "[]") as Preset[];
    return Array.isArray(parsed) ? parsed.filter((preset) => preset && typeof preset.name === "string" && typeof preset.search === "string") : [];
  } catch {
    return [];
  }
}
