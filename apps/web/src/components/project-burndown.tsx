import { useState } from "react";
import { burndownSeries } from "@pm/core";
import { TrendChart } from "@/components/series-chart";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { shortDay } from "@/lib/format";
import { useInsights } from "@/lib/insights";
import { cn } from "@/lib/utils";

export function ProjectBurndown({ projectId }: { projectId: string }) {
  const [mode, setMode] = useState<"count" | "points">("count");
  const { data } = useInsights();
  const project = data?.projects.find((row) => row.id === projectId);
  if (!data || !project) return null;
  const points = burndownSeries(data.issues, project, new Date(), mode);
  const hasIdeal = points.some((point) => point.ideal != null);
  return (
    <Card>
      <CardHeader>
        <CardTitle>Burndown</CardTitle>
        <CardDescription>
          Remaining work per week; the scope line makes additions visible
          {hasIdeal ? ", with an ideal line from start to target date" : " (no ideal line: project needs start and target dates)"}.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-2">
        <div className="flex gap-1.5">
          {(["count", "points"] as const).map((item) => (
            <button
              key={item}
              type="button"
              onClick={() => setMode(item)}
              className={cn(
                "rounded-md border px-2 py-1 text-xs capitalize",
                mode === item ? "bg-primary text-primary-foreground" : "text-muted-foreground",
              )}
            >
              {item === "count" ? "Issues" : "Points"}
            </button>
          ))}
        </div>
        <TrendChart
          data={points.map((point) => ({
            label: shortDay(new Date(point.weekStart).toISOString().slice(0, 10)),
            remaining: point.remaining,
            scope: point.scope,
            ...(hasIdeal ? { ideal: point.ideal ?? 0 } : {}),
          }))}
          config={{
            remaining: { label: "Remaining", color: "var(--chart-1)" },
            scope: { label: "Scope", color: "var(--chart-3)" },
            ...(hasIdeal ? { ideal: { label: "Ideal", color: "var(--chart-2)" } } : {}),
          }}
        />
      </CardContent>
    </Card>
  );
}
