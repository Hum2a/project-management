import { useMemo, useState } from "react";
import { Link } from "react-router";
import { handoffMatrix, type HandoffCell } from "@pm/core";
import { AgentMark } from "@/components/agent-mark";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { agentLabel } from "@/lib/agents";
import { issueLink, type InsightsResponse } from "@/lib/insights";
import { cn } from "@/lib/utils";

const RANGES = [
  { key: "30", label: "Last 30 days", days: 30 },
  { key: "90", label: "Last 90 days", days: 90 },
  { key: "all", label: "All time", days: null },
] as const;

export function HandoffsSection({ data }: { data: InsightsResponse }) {
  const [rangeKey, setRangeKey] = useState<string>("90");
  const [selected, setSelected] = useState<HandoffCell | null>(null);
  const range = RANGES.find((item) => item.key === rangeKey) ?? RANGES[1];
  const { agents, cells } = useMemo(
    () =>
      handoffMatrix(data.events, {
        from: range.days == null ? null : Date.now() - range.days * 86_400_000,
        to: null,
      }),
    [data, range],
  );
  const cellFor = (from: string, to: string) => cells.find((cell) => cell.from === from && cell.to === to);
  const issueById = new Map(data.issues.map((issue) => [issue.id, issue]));

  return (
    <Card>
      <CardHeader>
        <CardTitle>Agent handoffs</CardTitle>
        <CardDescription>
          Rows hand work to columns; each cell is labelled with its count. Click a cell to list the issues.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        <div className="flex gap-1.5">
          {RANGES.map((item) => (
            <button
              key={item.key}
              type="button"
              onClick={() => {
                setRangeKey(item.key);
                setSelected(null);
              }}
              className={cn(
                "rounded-md border px-2 py-1 text-xs",
                rangeKey === item.key ? "bg-primary text-primary-foreground" : "text-muted-foreground",
              )}
            >
              {item.label}
            </button>
          ))}
        </div>
        {agents.length === 0 ? (
          <p className="text-muted-foreground">No agent handoffs recorded in this range.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="text-sm">
              <thead>
                <tr>
                  <th className="p-1 text-left text-xs text-muted-foreground">from ↓ to →</th>
                  {agents.map((agent) => (
                    <th key={agent} className="p-1">
                      <span className="flex items-center gap-1 text-xs">
                        <AgentMark agentKey={agent} className="size-5" />
                        {agentLabel(agent)}
                      </span>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {agents.map((from) => (
                  <tr key={from}>
                    <th className="p-1 text-left">
                      <span className="flex items-center gap-1 text-xs">
                        <AgentMark agentKey={from} className="size-5" />
                        {agentLabel(from)}
                      </span>
                    </th>
                    {agents.map((to) => {
                      const cell = from === to ? undefined : cellFor(from, to);
                      return (
                        <td key={to} className="p-1 text-center">
                          {cell ? (
                            <button
                              type="button"
                              onClick={() => setSelected(cell)}
                              className={cn(
                                "min-w-9 rounded-md border px-2 py-1 tabular-nums hover:bg-muted",
                                selected?.from === from && selected?.to === to && "bg-primary text-primary-foreground",
                              )}
                              aria-label={`${cell.count} handoffs from ${agentLabel(from)} to ${agentLabel(to)}`}
                            >
                              {cell.count}
                            </button>
                          ) : (
                            <span className="text-muted-foreground">·</span>
                          )}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {selected ? (
          <div className="text-sm">
            <p className="font-medium">
              {agentLabel(selected.from)} → {agentLabel(selected.to)}: {selected.count} handoff
              {selected.count === 1 ? "" : "s"}
            </p>
            <ul className="mt-1 flex flex-col gap-1">
              {selected.issueIds.map((id) => {
                const issue = issueById.get(id);
                return (
                  <li key={id}>
                    {issue ? (
                      <Link to={issueLink(issue)} className="hover:underline">
                        {issue.displayId ?? issue.identifier} {issue.title}
                      </Link>
                    ) : (
                      id
                    )}
                  </li>
                );
              })}
            </ul>
          </div>
        ) : null}
      </CardContent>
    </Card>
  );
}
