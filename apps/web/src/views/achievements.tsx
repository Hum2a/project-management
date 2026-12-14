import { AgentMark } from "@/components/agent-mark";
import { Page } from "@/components/page";
import { ErrorState, PageSkeleton } from "@/components/states";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { agentLabel } from "@/lib/agents";
import { computeAchievements } from "@/lib/achievements";
import { useApi } from "@/lib/api";
import type { AgentRow, OverviewResponse } from "@/lib/types";
import { motion, useReducedMotion } from "motion/react";

export function AchievementsPage() {
  const overview = useApi<OverviewResponse>("/api/overview");
  const agents = useApi<{ agents: AgentRow[] }>("/api/agents");
  const reduced = useReducedMotion();

  if (overview.loading || agents.loading) return <PageSkeleton />;
  if (overview.error || agents.error || !overview.data || !agents.data) {
    return <Page title="Achievements"><ErrorState message={overview.error ?? agents.error ?? "No data"} /></Page>;
  }

  const list = computeAchievements(overview.data, agents.data.agents);
  const byAgent = new Map<string, typeof list>();
  for (const item of list) {
    const key = item.agentKey ?? "workspace";
    const bucket = byAgent.get(key) ?? [];
    bucket.push(item);
    byAgent.set(key, bucket);
  }

  return (
    <Page title="Achievements" description="Milestones computed from synced archive data.">
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {[...byAgent.entries()].map(([key, items]) => (
          <Card key={key}>
            <CardHeader className="flex flex-row items-center gap-2">
              {key !== "workspace" ? <AgentMark agentKey={key} /> : null}
              <CardTitle>{key === "workspace" ? "Workspace" : agentLabel(key)}</CardTitle>
            </CardHeader>
            <CardContent className="flex flex-col gap-2">
              {items.map((item) => (
                <motion.div
                  key={item.id}
                  className="flex items-start justify-between gap-3 rounded-md border px-3 py-2"
                  initial={reduced || !item.unlockedAt ? false : { scale: 0.98, opacity: 0.6 }}
                  animate={{ scale: 1, opacity: 1 }}
                >
                  <div>
                    <p className="font-medium">{item.title}</p>
                    <p className="text-sm text-muted-foreground">{item.description}</p>
                  </div>
                  <Badge variant={item.unlockedAt ? "default" : "outline"}>{item.unlockedAt ? "Earned" : "Locked"}</Badge>
                </motion.div>
              ))}
            </CardContent>
          </Card>
        ))}
      </div>
    </Page>
  );
}