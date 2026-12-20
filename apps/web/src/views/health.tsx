import { Activity, CircleCheckBig, Play, RefreshCw, TriangleAlert } from "@/components/animate-ui";
import { CircleX } from "lucide-react";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { Page } from "@/components/page";
import { ErrorState, PageSkeleton } from "@/components/states";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { KpiCard, StatusDot, type StatusTone } from "@/components/ui-kit";
import { agentOrAdminHeaders, api, useApi } from "@/lib/api";
import { formatWhenTime } from "@/lib/format";
import { filterHealthChecks, groupHealthChecks, mergeHealthRun, type HealthCheck, type HealthChecksResponse, type HealthRunResponse, type HealthStatus } from "@/lib/health-checks";
import { cn } from "@/lib/utils";

const tone = (s: HealthStatus): StatusTone => s === "green" ? "success" : s === "amber" ? "warning" : s === "red" ? "danger" : "neutral";
const badgeClass = (s: HealthStatus) => s === "green" ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
  : s === "amber" ? "bg-amber-500/15 text-amber-700 dark:text-amber-300"
  : s === "red" ? "bg-red-500/15 text-red-700 dark:text-red-300" : "bg-muted text-muted-foreground";

function CheckRow({ check, running, onRun }: { check: HealthCheck; running: boolean; onRun: () => void }) {
  const [open, setOpen] = useState(false);
  return (
    <div data-motion-card className="rounded-xl border border-border/80 bg-card p-3 shadow-xs transition-all duration-200 hover:-translate-y-0.5 hover:shadow-md">
      <div className="flex flex-wrap items-start gap-3">
        <StatusDot tone={tone(check.status)} pulse={check.status === "green"} />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="font-medium">{check.name}</h3>
            <Badge className={cn("border-0 capitalize transition-all", badgeClass(check.status))}>{check.status}</Badge>
            {check.latencyMs != null ? <span className="text-xs tabular-nums text-muted-foreground">{check.latencyMs} ms</span> : null}
          </div>
          <p className="mt-1 text-sm">{check.summary}</p>
          <p className="mt-1 text-xs text-muted-foreground">{check.description}</p>
          <p className="mt-1 text-xs text-muted-foreground">
            Checked {formatWhenTime(check.checkedAt)} · Last success {formatWhenTime(check.lastSuccessAt)}
          </p>
          {check.error ? <p className="mt-1 break-words text-xs text-red-600 dark:text-red-400">{check.error}</p> : null}
        </div>
        <div className="flex gap-1.5">
          <Button size="sm" variant="outline" className="transition-all hover:scale-[1.03] active:scale-95" onClick={() => setOpen((v) => !v)} aria-expanded={open}>
            {open ? "Hide detail" : "Detail"}
          </Button>
          <Button size="sm" className="transition-all hover:scale-[1.03] active:scale-95" disabled={running} onClick={onRun}>
            <Play className="size-3.5" /> {running ? "Running…" : "Run"}
          </Button>
        </div>
      </div>
      {open ? (
        <pre className="mt-3 max-h-72 overflow-auto rounded-lg bg-muted/60 p-3 text-xs leading-relaxed transition-all">
          {JSON.stringify(check.detail, null, 2)}
        </pre>
      ) : null}
    </div>
  );
}

export function HealthPage() {
  const query = useApi<HealthChecksResponse>("/api/health-checks?history=100");
  const [data, setData] = useState<HealthChecksResponse | null>(null);
  const [running, setRunning] = useState<string | null>(null);
  const [status, setStatus] = useState<HealthStatus | "all">("all");
  const [search, setSearch] = useState("");
  const current = data ?? query.data;
  const visible = useMemo(() => current ? filterHealthChecks(current.checks, status, search) : [], [current, status, search]);
  const groups = useMemo(() => groupHealthChecks(visible), [visible]);

  async function run(checkId?: string) {
    if (!current) return;
    setRunning(checkId ?? "all");
    try {
      const result = await api<HealthRunResponse>("/api/health-checks/run", {
        method: "POST", headers: agentOrAdminHeaders(), body: JSON.stringify(checkId ? { checkId } : {}),
      });
      setData(mergeHealthRun(current, result));
      toast.success(checkId ? "Check finished" : `All checks finished: ${result.summary.green} green, ${result.summary.amber} amber, ${result.summary.red} red`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Health checks failed to run");
    } finally { setRunning(null); }
  }

  if (query.loading && !current) return <PageSkeleton />;
  if (!current) return <Page title="Health checks"><ErrorState message={query.error ?? "No data"} /></Page>;
  const s = current.summary;
  return (
    <Page title="Health checks"
      description="Everything, including the smallest outside integrations: live probes, configuration (names only, never secret values), sync, cron, storage and product surfaces."
      actions={<Button className="transition-all hover:scale-[1.03] active:scale-95" disabled={running !== null} onClick={() => void run()}>
        <RefreshCw className={cn("size-4", running === "all" && "animate-spin")} /> {running === "all" ? "Running all…" : "Run all checks"}
      </Button>}>
      <div className="bits-stagger grid grid-cols-2 gap-3 xl:grid-cols-5">
        <KpiCard compact label="Total checks" value={s.total} hint={`Updated ${formatWhenTime(current.generatedAt)}`} icon={<Activity className="size-4" />} />
        <KpiCard compact label="Green" value={s.green} hint="Working as intended" icon={<CircleCheckBig className="size-4" />} tone="success" />
        <KpiCard compact label="Amber" value={s.amber} hint="Degraded or not configured" icon={<TriangleAlert className="size-4" />} tone="warning" />
        <KpiCard compact label="Red" value={s.red} hint="Broken — needs attention" icon={<CircleX className="size-4" />} tone="danger" />
        <KpiCard compact label="Not run" value={s.unknown} hint="Run all to fill these in" icon={<Play className="size-4" />} />
      </div>

      <div className="mt-4 flex flex-wrap items-center gap-2">
        {(["all", "red", "amber", "green", "unknown"] as const).map((value) => (
          <Button key={value} size="sm" variant={status === value ? "default" : "outline"}
            className="capitalize transition-all hover:scale-[1.03] active:scale-95" onClick={() => setStatus(value)}>
            {value === "unknown" ? "Not run" : value}
          </Button>
        ))}
        <Input aria-label="Search health checks" placeholder="Search checks…" value={search}
          onChange={(e) => setSearch(e.target.value)} className="w-full transition-all sm:w-64" />
      </div>

      {groups.length === 0 ? <p className="mt-6 text-sm text-muted-foreground">No checks match that filter.</p> : null}
      <div className="mt-4 space-y-4">
        {groups.map(({ group, checks }) => (
          <Card key={group} collapseKey={`health-${group}`}>
            <CardHeader>
              <CardTitle>{group}</CardTitle>
              <CardDescription>{checks.filter((c) => c.status === "green").length}/{checks.length} green</CardDescription>
            </CardHeader>
            <CardContent className="bits-stagger space-y-2">
              {checks.map((check) => <CheckRow key={check.id} check={check} running={running === check.id || running === "all"} onRun={() => void run(check.id)} />)}
            </CardContent>
          </Card>
        ))}
      </div>

      <Card className="mt-4" collapseKey="health-history">
        <CardHeader><CardTitle>History</CardTitle><CardDescription>Most recent results across every run.</CardDescription></CardHeader>
        <CardContent>
          {current.history.length === 0 ? <p className="text-sm text-muted-foreground">No history yet — run all checks.</p> : (
            <ul className="bits-stagger divide-y divide-border/70">
              {current.history.slice(0, 50).map((row, i) => (
                <li key={`${row.runId}-${row.checkId}-${i}`} className="flex flex-wrap items-center gap-2 py-2 text-sm transition-all hover:bg-muted/40">
                  <StatusDot tone={tone(row.status as HealthStatus)} />
                  <span className="font-medium">{row.checkId}</span>
                  <span className="min-w-0 flex-1 truncate text-muted-foreground">{row.summary}</span>
                  <span className="text-xs tabular-nums text-muted-foreground">{row.latencyMs} ms · {formatWhenTime(row.checkedAt)}</span>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
    </Page>
  );
}
