import { Layers, RefreshCw } from "@/components/animate-ui";
import { useState } from "react";
import { Database, GitPullRequest } from "lucide-react";
import { toast } from "sonner";
import { Page } from "@/components/page";
import { CollapsiblePanel } from "@/components/collapsible-section";
import { SourceBadge } from "@/components/source-badge";
import { KpiCard, StatusDot } from "@/components/ui-kit";
import { ErrorState, PageSkeleton } from "@/components/states";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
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

  const totalIssues = data.sources.reduce((sum, s) => sum + s.issues, 0);
  const totalPrs = data.sources.reduce((sum, s) => sum + s.pullRequests, 0);
  const errored = data.sources.filter((s) => Boolean(s.lastError)).length;

  return (
    <Page title="Sources" description="Connected trackers and repository mappings. Each source syncs on its own cursor.">
      <div className="bits-stagger grid grid-cols-2 gap-3 lg:grid-cols-4">
        <KpiCard compact label="Sources" value={data.sources.length} icon={<Database className="size-4" />} tone="info" />
        <KpiCard compact label="Synced issues" value={totalIssues} icon={<Layers className="size-4" />} />
        <KpiCard compact label="Synced PRs" value={totalPrs} icon={<GitPullRequest className="size-4" />} tone="success" />
        <KpiCard compact label="Errors" value={errored} icon={<RefreshCw className="size-4" />} tone={errored > 0 ? "danger" : "neutral"} />
      </div>

      <CollapsiblePanel label="Connected sources" className="surface-card overflow-hidden rounded-xl border bg-card">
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
              <TableRow key={source.id} className="hover:bg-muted/40">
                <TableCell>
                  <div className="flex items-center gap-2">
                    <StatusDot tone={source.lastError ? "danger" : "success"} />
                    <SourceBadge kind={source.kind} />
                    <span className="font-medium">{source.name}</span>
                    {source.config.archived ? <Badge variant="outline">Archived</Badge> : null}
                  </div>
                  {source.lastError ? <p className="mt-1 text-xs text-destructive">{source.lastError}</p> : null}
                </TableCell>
                <TableCell>
                  <Badge variant="outline">{source.phase}</Badge>
                </TableCell>
                <TableCell className="text-right tabular-nums">{source.issues}</TableCell>
                <TableCell className="text-right tabular-nums">{source.pullRequests}</TableCell>
                <TableCell className="text-muted-foreground tabular-nums">{formatWhenTime(source.lastSyncAt)}</TableCell>
                <TableCell className="text-right">
                  <Button size="sm" variant="outline" disabled={busy === source.id} onClick={() => void resync(source.id)}>
                    <RefreshCw className={`size-3.5 ${busy === source.id ? "animate-spin" : ""}`} />
                    {busy === source.id ? "Syncing…" : "Re-sync"}
                  </Button>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </CollapsiblePanel>
      <RepoMap />
    </Page>
  );
}

function RepoMap() {
  const maps = useApi<{ maps: { repo: string; projectId: string | null; projectName: string | null; unmapped: boolean }[] }>("/api/repo-maps");
  const meta = useApi<{ projects: { id: string; name: string | null }[] }>("/api/meta?include=projects");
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
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <span>Repository to project mapping</span>
          {unmapped.length > 0 ? <Badge variant="secondary">{unmapped.length} unmapped</Badge> : null}
        </CardTitle>
        <CardDescription>
          {unmapped.length > 0
            ? `${unmapped.length} unmapped ${unmapped.length === 1 ? "repository needs" : "repositories need"} a project.`
            : "All discovered repositories are mapped to a project."}
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col divide-y">
        {maps.data.maps.map((row) => (
          <div key={row.repo} className="flex flex-wrap items-center justify-between gap-2 py-2.5 first:pt-0 last:pb-0">
            <span className="min-w-48 font-mono text-xs font-medium">{row.repo}</span>
            <select aria-label={`Project for ${row.repo}`} value={row.projectId ?? ""} onChange={(event) => void assign(row.repo, event.target.value)}>
              <option value="">Unmapped</option>
              {(meta.data?.projects ?? []).map((project) => (
                <option key={project.id} value={project.id}>{project.name}</option>
              ))}
            </select>
          </div>
        ))}
      </CardContent>
    </Card>
  );
}
