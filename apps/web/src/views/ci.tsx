import { CircleCheckBig as CheckCircle2, TrendingUp } from "@/components/animate-ui";
import { useSearchParams } from "react-router";
import { GitBranch, ShieldAlert } from "lucide-react";
import { Page } from "@/components/page";
import { CollapsiblePanel } from "@/components/collapsible-section";
import { TrendChart } from "@/components/series-chart";
import { KpiCard, StatusDot, ToolbarCard } from "@/components/ui-kit";
import { ErrorState, PageSkeleton } from "@/components/states";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useLayoutMode } from "@/hooks/use-layout";
import { useApi } from "@/lib/api";
import { formatWhenTime, shortDay } from "@/lib/format";

interface CiReport {
  repos: { repo: string; ref: string | null; sha: string | null; conclusion: string; recordedAt: string | null }[];
  weeks: { week: string; repo: string; passed: number; failed: number }[];
}

function isPassing(conclusion: string) {
  return conclusion === "success" || conclusion === "passed";
}

export function CiPage() {
  const mobile = useLayoutMode() === "mobile";
  const [params, setParams] = useSearchParams();
  const repo = params.get("repo") ?? "";
  const { data, error, loading } = useApi<CiReport>(`/api/ci${repo ? `?repo=${encodeURIComponent(repo)}` : ""}`);
  if (loading) return <PageSkeleton />;
  if (error || !data) return <Page title="CI"><ErrorState message={error ?? "No data"} /></Page>;

  const totals = new Map<string, { passed: number; failed: number }>();
  let totalPassed = 0;
  let totalFailed = 0;
  for (const row of data.weeks) {
    const current = totals.get(row.week) ?? { passed: 0, failed: 0 };
    current.passed += row.passed;
    current.failed += row.failed;
    totalPassed += row.passed;
    totalFailed += row.failed;
    totals.set(row.week, current);
  }
  const chart = [...totals.entries()].map(([week, counts]) => ({ label: shortDay(week), passed: counts.passed, failed: counts.failed }));
  const passingRepos = data.repos.filter((row) => isPassing(row.conclusion)).length;
  const failingRepos = data.repos.length - passingRepos;
  const overallRate = totalPassed + totalFailed === 0 ? "—" : `${Math.round((totalPassed / (totalPassed + totalFailed)) * 100)}%`;

  function passRate(repoName: string) {
    const rows = data?.weeks.filter((row) => row.repo === repoName) ?? [];
    const passed = rows.reduce((sum, row) => sum + row.passed, 0);
    const failed = rows.reduce((sum, row) => sum + row.failed, 0);
    const total = passed + failed;
    if (total === 0) return "—";
    return `${Math.round((passed / total) * 100)}% (${passed}/${total})`;
  }

  return (
    <Page
      title="CI"
      description="Latest check conclusion per repository and historical pass/fail trends."
    >
      <div className="bits-stagger grid grid-cols-2 gap-3 lg:grid-cols-4">
        <KpiCard compact label="Repositories" value={data.repos.length} icon={<GitBranch className="size-4" />} tone="info" />
        <KpiCard compact label="Passing" value={passingRepos} icon={<CheckCircle2 className="size-4" />} tone="success" />
        <KpiCard compact label="Failing / Other" value={failingRepos} icon={<ShieldAlert className="size-4" />} tone={failingRepos > 0 ? "danger" : "neutral"} />
        <KpiCard compact label="Overall pass rate" value={overallRate} hint={`${totalPassed} passed · ${totalFailed} failed`} icon={<TrendingUp className="size-4" />} />
      </div>

      <ToolbarCard>
        <Input
          className="max-w-xs"
          aria-label="Filter repository"
          placeholder="Filter owner/repo"
          value={repo}
          onChange={(event) => {
            const next = new URLSearchParams(params);
            if (event.target.value) next.set("repo", event.target.value);
            else next.delete("repo");
            setParams(next);
          }}
        />
      </ToolbarCard>

      <Card>
        <CardHeader><CardTitle>Pass rate over time</CardTitle></CardHeader>
        <CardContent>
          <TrendChart
            tooltip={mobile ? "click" : "hover"}
            markers={mobile}
            data={chart}
            config={{ passed: { label: "Passed", color: "var(--chart-2)" }, failed: { label: "Failed", color: "var(--chart-5)" } }}
          />
        </CardContent>
      </Card>

      {mobile ? (
        <div className="flex flex-col gap-2">
          {data.repos.map((row) => (
            <div key={row.repo} className="surface-card flex flex-col gap-1.5 rounded-xl border bg-card p-3">
              <div className="flex items-center justify-between gap-2">
                <span className="flex min-w-0 items-center gap-2">
                  <StatusDot tone={isPassing(row.conclusion) ? "success" : "danger"} />
                  <span className="min-w-0 truncate font-medium">{row.repo}</span>
                </span>
                <Badge variant={isPassing(row.conclusion) ? "default" : "destructive"}>{row.conclusion}</Badge>
              </div>
              <p className="text-xs text-muted-foreground">{row.ref ?? "—"} · {passRate(row.repo)} · {formatWhenTime(row.recordedAt)}</p>
            </div>
          ))}
        </div>
      ) : (
        <CollapsiblePanel label="Checks by repository" className="surface-card overflow-hidden rounded-xl border bg-card">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Repository</TableHead>
                <TableHead>Ref</TableHead>
                <TableHead>Conclusion</TableHead>
                <TableHead>Pass rate</TableHead>
                <TableHead>Recorded</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {data.repos.map((row) => (
                <TableRow key={row.repo} className="hover:bg-muted/40">
                  <TableCell>
                    <span className="inline-flex items-center gap-2 font-medium">
                      <StatusDot tone={isPassing(row.conclusion) ? "success" : "danger"} />
                      {row.repo}
                    </span>
                  </TableCell>
                  <TableCell>
                    <span className="rounded bg-muted px-1.5 py-0.5 font-mono text-xs text-muted-foreground">
                      {row.ref ?? "—"}
                    </span>
                  </TableCell>
                  <TableCell>
                    <Badge variant={isPassing(row.conclusion) ? "default" : "destructive"}>{row.conclusion}</Badge>
                  </TableCell>
                  <TableCell className="tabular-nums">{passRate(row.repo)}</TableCell>
                  <TableCell className="text-muted-foreground tabular-nums">{formatWhenTime(row.recordedAt)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CollapsiblePanel>
      )}
    </Page>
  );
}
