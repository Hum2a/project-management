import { useState } from "react";
import { Link } from "react-router";
import { Page } from "@/components/page";
import { EmptyState, ErrorState, PageSkeleton } from "@/components/states";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { adminHeaders, useApi } from "@/lib/api";
import { formatWhenTime } from "@/lib/format";

interface SyncHealth {
  phase: string;
  done: boolean;
  githubStatus: string;
  lastError: string | null;
  updatedAt: string | null;
  lastWebhookAt: string | null;
  webhooksLast24h: number;
  unappliedReceipts: number;
  freshness: "green" | "amber" | "red";
  runs: {
    id: string;
    startedAt: string | null;
    finishedAt: string | null;
    trigger: string | null;
    startPhase: string | null;
    endPhase: string | null;
    requests: number;
    error: string | null;
  }[];
  reconciliation: {
    checkedAt: string | null;
    linearCount: number | null;
    archiveCount: number | null;
  } | null;
}

export function SyncPage() {
  const { data, error, loading } = useApi<SyncHealth>("/api/sync");
  const [archiveError, setArchiveError] = useState<string | null>(null);
  async function downloadArchive() {
    setArchiveError(null);
    const response = await fetch("/api/archive.jsonl", { headers: adminHeaders() });
    if (!response.ok) {
      setArchiveError(response.status === 401 ? "Admin token required." : "Archive download failed.");
      return;
    }
    const blob = await response.blob();
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "archive.jsonl";
    link.click();
    URL.revokeObjectURL(url);
  }
  if (loading) return <PageSkeleton />;
  if (error || !data) return <Page title="Sync"><ErrorState message={error ?? "No data"} /></Page>;
  const empty = !data.updatedAt && !data.lastWebhookAt;
  return (
    <Page title="Sync" description="How fresh the Linear archive is. Errors are shown with secrets removed.">
      {empty ? <EmptyState title="No sync yet" description="The archive has no webhook or sync timestamp. Run a sync after the database is migrated." /> : null}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Card>
          <CardHeader className="pb-2">
            <CardDescription>Freshness</CardDescription>
            <CardTitle className="text-xl capitalize">{data.freshness}</CardTitle>
          </CardHeader>
          <CardContent className="text-sm text-muted-foreground">Green within 24h, amber within 72h, red after that or when the last sync stored an error.</CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardDescription>Last webhook</CardDescription>
            <CardTitle className="text-xl">{formatWhenTime(data.lastWebhookAt)}</CardTitle>
          </CardHeader>
          <CardContent className="text-sm text-muted-foreground">{data.webhooksLast24h} in the last 24h · {data.unappliedReceipts} unapplied</CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardDescription>Sync phase</CardDescription>
            <CardTitle className="text-xl">{data.done ? "done" : data.phase}</CardTitle>
          </CardHeader>
          <CardContent className="text-sm text-muted-foreground">Updated {formatWhenTime(data.updatedAt)} · GitHub {data.githubStatus}</CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardDescription>Reconciliation</CardDescription>
            <CardTitle className="text-xl">{data.reconciliation?.archiveCount ?? "—"}</CardTitle>
          </CardHeader>
          <CardContent className="text-sm text-muted-foreground">
            Archive count {data.reconciliation ? formatWhenTime(data.reconciliation.checkedAt) : "not recorded yet"}.
          </CardContent>
        </Card>
      </div>
      {data.lastError ? <p className="text-sm text-destructive">Last error: {data.lastError}</p> : null}
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" variant="outline" onClick={() => void downloadArchive()}>Download archive</Button>
        {archiveError ? <p className="text-sm text-destructive">{archiveError}</p> : null}
      </div>
      <Card>
        <CardHeader>
          <CardTitle>Recent runs</CardTitle>
          <CardDescription>Each scheduled or manual slice. Admin replay of receipts stays behind the admin token.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-2 text-sm">
          {data.runs.length === 0 ? <p className="text-muted-foreground">No run history yet.</p> : data.runs.map((run) => (
            <div key={run.id} className="flex flex-wrap justify-between gap-2 border-b py-2 last:border-0">
              <span>{run.trigger} · {run.startPhase} → {run.endPhase ?? "…"} · {run.requests} requests</span>
              <span className="text-muted-foreground">{formatWhenTime(run.startedAt)}{run.error ? ` · ${run.error}` : ""}</span>
            </div>
          ))}
          <Link className="text-sm underline" to="/issues">Back to issues</Link>
        </CardContent>
      </Card>
    </Page>
  );
}
