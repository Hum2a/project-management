import { useSearchParams } from "react-router";
import { Page } from "@/components/page";
import { TrendChart } from "@/components/series-chart";
import { ErrorState, PageSkeleton } from "@/components/states";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useLayoutMode } from "@/hooks/use-layout";
import { useApi } from "@/lib/api";
import { formatWhenTime, shortDay } from "@/lib/format";

interface CiReport {
  repos: { repo: string; ref: string | null; sha: string | null; conclusion: string; recordedAt: string | null }[];
  weeks: { week: string; repo: string; passed: number; failed: number }[];
}

export function CiPage() {
  const mobile = useLayoutMode() === "mobile";
  const [params, setParams] = useSearchParams();
  const repo = params.get("repo") ?? "";
  const { data, error, loading } = useApi<CiReport>(`/api/ci${repo ? `?repo=${encodeURIComponent(repo)}` : ""}`);
  if (loading) return <PageSkeleton />;
  if (error || !data) return <Page title="CI"><ErrorState message={error ?? "No data"} /></Page>;
  const totals = new Map<string, { passed: number; failed: number }>();
  for (const row of data.weeks) {
    const current = totals.get(row.week) ?? { passed: 0, failed: 0 };
    current.passed += row.passed;
    current.failed += row.failed;
    totals.set(row.week, current);
  }
  const chart = [...totals.entries()].map(([week, counts]) => ({ label: shortDay(week), passed: counts.passed, failed: counts.failed }));
  function passRate(repoName: string) {
    const rows = data?.weeks.filter((row) => row.repo === repoName) ?? [];
    const passed = rows.reduce((sum, row) => sum + row.passed, 0);
    const failed = rows.reduce((sum, row) => sum + row.failed, 0);
    const total = passed + failed;
    if (total === 0) return "—";
    return `${Math.round((passed / total) * 100)}% (${passed}/${total})`;
  }
  return (
    <Page title="CI" description="Latest conclusion per repository, plus pass and fail counts from stored check results. Skipped when GITHUB_TOKEN cannot read statuses.">
      <input className="h-8 max-w-xs rounded-md border bg-transparent px-2 text-sm" placeholder="Filter owner/repo" value={repo} onChange={(event) => {
        const next = new URLSearchParams(params);
        if (event.target.value) next.set("repo", event.target.value);
        else next.delete("repo");
        setParams(next);
      }} />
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
            <div key={row.repo} className="flex flex-col gap-1 rounded-xl border p-3">
              <div className="flex items-center justify-between gap-2">
                <span className="min-w-0 truncate font-medium">{row.repo}</span>
                <Badge variant={row.conclusion === "success" || row.conclusion === "passed" ? "default" : "outline"}>{row.conclusion}</Badge>
              </div>
              <p className="text-sm text-muted-foreground">{row.ref ?? "—"} · {passRate(row.repo)} · {formatWhenTime(row.recordedAt)}</p>
            </div>
          ))}
        </div>
      ) : (
      <div className="overflow-hidden rounded-xl border">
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
              <TableRow key={row.repo}>
                <TableCell>{row.repo}</TableCell>
                <TableCell className="text-muted-foreground">{row.ref}</TableCell>
                <TableCell><Badge variant={row.conclusion === "success" || row.conclusion === "passed" ? "default" : "outline"}>{row.conclusion}</Badge></TableCell>
                <TableCell className="tabular-nums">{passRate(row.repo)}</TableCell>
                <TableCell className="text-muted-foreground">{formatWhenTime(row.recordedAt)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
      )}
    </Page>
  );
}
