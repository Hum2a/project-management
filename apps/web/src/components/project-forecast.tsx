import { useState } from "react";
import { monteCarloForecast, weeklyThroughput } from "@pm/core";
import { BucketChart } from "@/components/series-chart";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { formatWhen } from "@/lib/format";
import { useInsights } from "@/lib/insights";

export function ProjectForecast({ projectId, remaining }: { projectId: string; remaining: number }) {
  const [windowWeeks, setWindowWeeks] = useState(12);
  const { data } = useInsights();
  if (!data) return null;
  const throughput = weeklyThroughput(data.issues, projectId, new Date(), windowWeeks);
  const forecast = monteCarloForecast(throughput, remaining, new Date());
  return (
    <Card>
      <CardHeader>
        <CardTitle>Completion forecast</CardTitle>
        <CardDescription>
          Monte Carlo sampling of weekly throughput ({forecast.samples.toLocaleString()} simulations, seeded so it is
          stable between visits).
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-3 text-sm">
        <label className="flex items-center gap-2 text-xs text-muted-foreground">
          History window
          <select
            className="h-8 rounded-md border bg-transparent px-2 text-sm text-foreground"
            value={windowWeeks}
            onChange={(event) => setWindowWeeks(Number(event.target.value))}
          >
            {[4, 8, 12, 26].map((weeks) => (
              <option key={weeks} value={weeks}>
                {weeks} weeks
              </option>
            ))}
          </select>
          <span>throughput: {throughput.join(", ") || "none"}</span>
        </label>
        {forecast.note ? (
          <p className="text-muted-foreground">{forecast.note}</p>
        ) : (
          <>
            <div className="grid grid-cols-3 gap-2 text-center">
              {(
                [
                  ["50% by", forecast.p50],
                  ["85% by", forecast.p85],
                  ["95% by", forecast.p95],
                ] as const
              ).map(([label, date]) => (
                <div key={label} className="rounded-xl border p-2">
                  <div className="text-xs text-muted-foreground">{label}</div>
                  <div className="font-medium">{formatWhen(date)}</div>
                </div>
              ))}
            </div>
            <BucketChart
              data={forecast.histogram.map((bucket) => ({
                label: `${bucket.weeks}w`,
                count: bucket.count,
              }))}
            />
          </>
        )}
      </CardContent>
    </Card>
  );
}
