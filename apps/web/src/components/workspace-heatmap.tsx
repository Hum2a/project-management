import { ChartColumn, Flame } from "@/components/animate-ui";
import { useNavigate } from "react-router";
import { AgentMark } from "@/components/agent-mark";
import { Heatmap } from "@/components/heatmap";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { agentLabel } from "@/lib/agents";
import { useHeatmap } from "@/lib/insights";

function nextDay(date: string): string {
  const parsed = new Date(`${date}T00:00:00Z`);
  parsed.setUTCDate(parsed.getUTCDate() + 1);
  return parsed.toISOString().slice(0, 10);
}

export function WorkspaceHeatmap() {
  const { data } = useHeatmap();
  const navigate = useNavigate();
  if (!data) return null;
  const { cells, streaks } = data;
  return (
    <Card>
      <CardHeader>
        <CardTitle data-motion-target="" className="flex items-center gap-2"><ChartColumn className="size-4 text-primary" />Activity heatmap and streaks</CardTitle>
        <CardDescription>
          Workspace completions per Europe/London day, last year. Click a day to open Issues for that day.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        <Heatmap
          cells={cells}
          onDayClick={(date) => navigate(`/issues?completedFrom=${date}&completedTo=${nextDay(date)}`)}
        />
        <div className="flex flex-wrap gap-x-5 gap-y-1 text-sm">
          {streaks.map((row) => (
            <span key={row.agentKey ?? "workspace"} data-motion-target="" className="flex items-center gap-1.5">
              {row.agentKey ? <AgentMark agentKey={row.agentKey} className="size-5" /> : <Flame className="size-4 text-[var(--status-warning)]" />}
              <span className="font-medium">{row.agentKey ? agentLabel(row.agentKey) : "Workspace"}</span>
              <span className="text-muted-foreground">
                {row.currentDays}d current · {row.longestDays}d longest
              </span>
            </span>
          ))}
        </div>
      </CardContent>
    </Card>
  );
}
