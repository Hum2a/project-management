import { Activity, TriangleAlert as AlertTriangle, CircleCheckBig as CheckCircle2, Download, RefreshCw } from "@/components/animate-ui";
import { useState } from "react";
import { Link } from "react-router";
import { Webhook } from "lucide-react";
import { Page } from "@/components/page";
import { KpiCard, StatusDot, type StatusTone } from "@/components/ui-kit";
import { EmptyState, ErrorState, PageSkeleton } from "@/components/states";
import { Badge } from "@/components/ui/badge";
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

function freshnessTone(level: SyncHealth["freshness"]): StatusTone {
  if (level === "green") return "success";
  if (level === "amber") return "warning";
  return "danger";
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
  const tone = freshnessTone(data.freshness);

  return (
    <Page
      title="Sync"
      description="Archive freshness, webhook delivery, and recent sync runs. Errors are sanitized."
      actions={
        <>
          <Button type="button" size="sm" variant="outline" onClick={() => void downloadArchive()}>
            <Download className="size-3.5" />
            Download archive
          </Button>
          <Button size="sm" variant="outline" asChild>
            <Link to="/sources">Manage sources</Link>
          </Button>
        </>
      }
    >
      {empty ? <EmptyState title="No sync yet" description="The archive has no webhook or sync timestamp. Run a sync after the database is migrated." /> : null}

      <div className="bits-stagger grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <KpiCard
          compact
          label="Freshness"
          value={data.freshness}
          hint="Green <24h, amber <72h, red after or on error."
          icon={<StatusDot tone={tone} pulse={data.freshness === "green"} />}
          tone={tone}
        />
        <KpiCard
          compact
          label="Last webhook"
          value={formatWhenTime(data.lastWebhookAt)}
          hint={`${data.webhooksLast24h} in 24h · ${data.unappliedReceipts} unapplied`}
          icon={<Webhook className="size-4" />}
          tone="info"
        />
        <KpiCard
          compact
          label="Sync phase"
          value={data.done ? "done" : data.phase}
          hint={`Updated ${formatWhenTime(data.updatedAt)} · GitHub ${data.githubStatus}`}
          icon={<RefreshCw className="size-4" />}
        />
        <KpiCard
          compact
          label="Reconciliation"
          value={data.reconciliation?.archiveCount ?? "—"}
          hint={`Checked ${data.reconciliation ? formatWhenTime(data.reconciliation.checkedAt) : "not recorded yet"}`}
          icon={<CheckCircle2 className="size-4" />}
          tone="success"
        />
      </div>

      {data.lastError ? (
        <div className="flex items-center gap-2.5 rounded-xl border border-destructive/30 bg-destructive/10 px-4 py-3 text-sm text-destructive">
          <AlertTriangle className="size-4 shrink-0" />
          <span>Last error: {data.lastError}</span>
        </div>
      ) : null}

      {archiveError ? (
        <p className="text-sm text-destructive">{archiveError}</p>
      ) : null}

      <Card>
        <CardHeader className="flex flex-row items-center justify-between gap-2">
          <div>
            <CardTitle className="flex items-center gap-2">
              <Activity className="size-4 text-muted-foreground" />
              Recent runs
            </CardTitle>
            <CardDescription>Each scheduled or manual sync slice. Receipt replay stays behind the admin token.</CardDescription>
          </div>
          <Button size="sm" variant="ghost" asChild>
            <Link to="/issues">Back to issues</Link>
          </Button>
        </CardHeader>
        <CardContent className="flex flex-col divide-y text-sm">
          {data.runs.length === 0 ? <p className="text-muted-foreground">No run history yet.</p> : data.runs.map((run) => (
            <div key={run.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5 first:pt-0 last:pb-0">
              <div className="flex flex-wrap items-center gap-2">
                <StatusDot tone={run.error ? "danger" : "success"} />
                <Badge variant="outline">{run.trigger ?? "run"}</Badge>
                <span className="font-mono text-xs">{run.startPhase} → {run.endPhase ?? "…"}</span>
                <Badge variant="secondary" className="tabular-nums">{run.requests} reqs</Badge>
              </div>
              <span className="text-xs text-muted-foreground tabular-nums">
                {formatWhenTime(run.startedAt)}
                {run.error ? <span className="ml-1.5 text-destructive">· {run.error}</span> : null}
              </span>
            </div>
          ))}
        </CardContent>
      </Card>
    </Page>
  );
}
