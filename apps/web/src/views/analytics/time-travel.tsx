import { useMemo, useState } from "react";
import { workspaceAt } from "@pm/core";
import { AgentMark } from "@/components/agent-mark";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { agentLabel } from "@/lib/agents";
import { formatWhenTime } from "@/lib/format";
import type { InsightsResponse } from "@/lib/insights";

export function TimeTravelSection({ data }: { data: InsightsResponse }) {
  const [value, setValue] = useState(() => new Date(Date.now() - 7 * 86_400_000).toISOString().slice(0, 16));
  const snapshot = useMemo(() => {
    const at = Date.parse(value);
    return Number.isFinite(at) ? workspaceAt(data.issues, data.events, at) : null;
  }, [data, value]);
  return (
    <Card>
      <CardHeader>
        <CardTitle>Workspace time travel</CardTitle>
        <CardDescription>
          Counts and states rebuilt from the append-only event log at the chosen moment.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-3 text-sm">
        <label className="flex flex-wrap items-center gap-2">
          <span className="font-medium">As of</span>
          <input
            type="datetime-local"
            className="h-8 rounded-md border bg-transparent px-2"
            value={value}
            onChange={(event) => setValue(event.target.value)}
          />
          <Badge variant="outline">Historical view</Badge>
        </label>
        {snapshot ? (
          <>
            {snapshot.beforeHistory ? (
              <p className="text-amber-600 dark:text-amber-400">
                This moment predates recorded event history
                {snapshot.earliestEventAt ? ` (earliest event ${formatWhenTime(snapshot.earliestEventAt)})` : ""}, so
                states are inferred from issue timestamps only.
              </p>
            ) : null}
            <div className="flex flex-wrap gap-x-5 gap-y-1">
              <span>
                <strong>{snapshot.total}</strong> issues existed
              </span>
              {Object.entries(snapshot.byStateType)
                .sort((a, b) => b[1] - a[1])
                .map(([state, count]) => (
                  <span key={state}>
                    {state}: <strong>{count}</strong>
                  </span>
                ))}
            </div>
            <div>
              <p className="mb-1 text-xs font-medium text-muted-foreground">Completed by then, per agent</p>
              <div className="flex flex-wrap gap-x-4 gap-y-1">
                {snapshot.completedByAgent.length === 0 ? (
                  <span className="text-muted-foreground">None yet.</span>
                ) : null}
                {snapshot.completedByAgent.map((row) => (
                  <span key={row.agentKey} className="flex items-center gap-1.5">
                    <AgentMark agentKey={row.agentKey} className="size-5" />
                    {agentLabel(row.agentKey)}: {row.completed}
                  </span>
                ))}
              </div>
            </div>
          </>
        ) : (
          <p className="text-muted-foreground">Pick a valid date and time.</p>
        )}
      </CardContent>
    </Card>
  );
}
