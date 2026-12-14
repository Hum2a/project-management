import { agentSpecialisation } from "@pm/core";
import { AgentMark } from "@/components/agent-mark";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { agentLabel } from "@/lib/agents";
import type { InsightsResponse } from "@/lib/insights";

const SEGMENT_COLORS = [
  "var(--chart-1)",
  "var(--chart-2)",
  "var(--chart-3)",
  "var(--chart-4)",
  "var(--chart-5)",
  "var(--muted-foreground)",
];

function MixBar({ title, mix }: { title: string; mix: { name: string; count: number; share: number }[] }) {
  return (
    <div>
      <p className="mb-1 text-xs font-medium text-muted-foreground">{title}</p>
      <div className="flex h-4 w-full overflow-hidden rounded" role="img" aria-label={mix.map((item) => `${item.name} ${item.count}`).join(", ")}>
        {mix.map((item, index) => (
          <span
            key={item.name}
            title={`${item.name}: ${item.count} (${Math.round(item.share * 100)}%)`}
            style={{ width: `${item.share * 100}%`, background: SEGMENT_COLORS[index % SEGMENT_COLORS.length] }}
          />
        ))}
      </div>
      <p className="mt-1 text-xs text-muted-foreground">
        {mix.map((item) => `${item.name} ${item.count}`).join(" · ")}
      </p>
    </div>
  );
}

export function SpecialisationSection({ data }: { data: InsightsResponse }) {
  const rows = agentSpecialisation(data.issues);
  return (
    <Card>
      <CardHeader>
        <CardTitle>Agent specialisation</CardTitle>
        <CardDescription>What each agent mostly completes: project mix and type-label mix, compared across agents.</CardDescription>
      </CardHeader>
      <CardContent className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {rows.length === 0 ? <p className="text-muted-foreground">No completions yet.</p> : null}
        {rows.map((row) => (
          <div key={row.agentKey} className="flex flex-col gap-2">
            <span className="flex items-center gap-2 font-medium">
              <AgentMark agentKey={row.agentKey} />
              {agentLabel(row.agentKey)}
              <span className="text-xs font-normal text-muted-foreground">{row.completed} completed</span>
            </span>
            <MixBar title="By project" mix={row.byProject.slice(0, 6)} />
            <MixBar title="By label" mix={row.byLabel} />
          </div>
        ))}
      </CardContent>
    </Card>
  );
}
