import { useState } from "react";
import { toast } from "sonner";
import { Page } from "@/components/page";
import { SourceBadge } from "@/components/source-badge";
import { ErrorState, PageSkeleton } from "@/components/states";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { api, useApi } from "@/lib/api";
import { formatWhenTime } from "@/lib/format";

interface SourceRow {
  id: string;
  kind: string | null;
  name: string | null;
  config: { archived?: boolean; mode?: string; owner?: string; repo?: string | null };
  phase: string;
  lastSyncAt: string | null;
  lastError: string | null;
  issues: number;
  pullRequests: number;
}

export function SourcesPage() {
  const { data, error, loading } = useApi<{ sources: SourceRow[] }>("/api/sources");
  const [busy, setBusy] = useState<string | null>(null);
  if (loading) return <PageSkeleton />;
  if (error || !data) return <Page title="Sources"><ErrorState message={error ?? "No data"} /></Page>;

  async function resync(id: string) {
    setBusy(id);
    try {
      const stored = sessionStorage.getItem("pm-admin-token");
      const headers: Record<string, string> = { "content-type": "application/json" };
      if (stored) headers.authorization = `Bearer ${stored}`;
      const result = await api<{ phase: string; error?: string | null }>(`/api/sources/${encodeURIComponent(id)}/sync`, {
        method: "POST",
        headers,
        body: "{}",
      });
      if (result.error) toast.error(result.error);
      else toast.success(`Sync for ${id} is at ${result.phase}`);
    } catch (caught) {
      toast.error(caught instanceof Error ? caught.message : "Sync failed");
    } finally {
      setBusy(null);
    }
  }

  return (
    <Page title="Sources" description="Each tracker syncs on its own cursor. Re-sync uses the admin token.">
      <div className="overflow-hidden rounded-xl border">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Source</TableHead>
              <TableHead>Phase</TableHead>
              <TableHead className="text-right">Issues</TableHead>
              <TableHead className="text-right">PRs</TableHead>
              <TableHead>Last sync</TableHead>
              <TableHead />
            </TableRow>
          </TableHeader>
          <TableBody>
            {data.sources.map((source) => (
              <TableRow key={source.id}>
                <TableCell>
                  <div className="flex items-center gap-2">
                    <SourceBadge kind={source.kind} />
                    <span className="font-medium">{source.name}</span>
                    {source.config.archived ? <Badge variant="outline">Archived</Badge> : null}
                  </div>
                  {source.lastError ? <p className="mt-1 text-xs text-destructive">{source.lastError}</p> : null}
                </TableCell>
                <TableCell className="text-muted-foreground">{source.phase}</TableCell>
                <TableCell className="text-right tabular-nums">{source.issues}</TableCell>
                <TableCell className="text-right tabular-nums">{source.pullRequests}</TableCell>
                <TableCell className="text-muted-foreground">{formatWhenTime(source.lastSyncAt)}</TableCell>
                <TableCell className="text-right">
                  <Button size="sm" variant="outline" disabled={busy === source.id} onClick={() => void resync(source.id)}>
                    {busy === source.id ? "Syncing…" : "Re-sync"}
                  </Button>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
      <RepoMap />
    </Page>
  );
}

function RepoMap() {
  const maps = useApi<{ maps: { repo: string; projectId: string | null; projectName: string | null; unmapped: boolean }[] }>("/api/repo-maps");
  const meta = useApi<{ projects: { id: string; name: string | null }[] }>("/api/meta");
  if (maps.loading) return null;
  if (maps.error || !maps.data) return <p className="text-sm text-destructive">{maps.error}</p>;
  async function assign(repo: string, projectId: string) {
    const stored = sessionStorage.getItem("pm-admin-token");
    const headers: Record<string, string> = { "content-type": "application/json" };
    if (stored) headers.authorization = `Bearer ${stored}`;
    await api("/api/repo-maps", { method: "POST", headers, body: JSON.stringify({ repo, projectId: projectId || null }) });
    window.location.reload();
  }
  const unmapped = maps.data.maps.filter((row) => row.unmapped);
  return (
    <div className="flex flex-col gap-3">
      <h2 className="text-sm font-medium">Repository to project</h2>
      {unmapped.length > 0 ? <p className="text-sm text-muted-foreground">{unmapped.length} unmapped {unmapped.length === 1 ? "repository needs" : "repositories need"} a project.</p> : null}
      {maps.data.maps.map((row) => (
        <div key={row.repo} className="flex flex-wrap items-center gap-2">
          <span className="min-w-48">{row.repo}</span>
          <select className="h-8 rounded-md border bg-transparent px-2 text-sm" value={row.projectId ?? ""} onChange={(event) => void assign(row.repo, event.target.value)}>
            <option value="">Unmapped</option>
            {(meta.data?.projects ?? []).map((project) => (
              <option key={project.id} value={project.id}>{project.name}</option>
            ))}
          </select>
        </div>
      ))}
    </div>
  );
}
