import { LockKeyhole as Lock, Trophy } from "@/components/animate-ui";
import { AgentMark } from "@/components/agent-mark";
import { Page } from "@/components/page";
import { ErrorState, PageSkeleton } from "@/components/states";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { agentLabel } from "@/lib/agents";
import { computeAchievements } from "@/lib/achievements";
import { useApi } from "@/lib/api";
import { percent } from "@/lib/format";
import type { AgentRow, OverviewResponse } from "@/lib/types";
import { useVisualEffects } from "@/components/visual-effects";
import { motion } from "motion/react";

export function AchievementsPage() {
  const overview = useApi<OverviewResponse>("/api/overview");
  const agents = useApi<{ agents: AgentRow[] }>("/api/agents");
  const animated = useVisualEffects();

  if (overview.loading || agents.loading) return <PageSkeleton />;
  if (overview.error || agents.error || !overview.data || !agents.data) {
    return (
      <Page title="Achievements">
        <ErrorState message={overview.error ?? agents.error ?? "No data"} />
      </Page>
    );
  }

  const list = computeAchievements(overview.data, agents.data.agents);
  const earnedCount = list.filter((item) => Boolean(item.unlockedAt)).length;
  const completion = percent(earnedCount, list.length);
  const byAgent = new Map<string, typeof list>();
  for (const item of list) {
    const key = item.agentKey ?? "workspace";
    const bucket = byAgent.get(key) ?? [];
    bucket.push(item);
    byAgent.set(key, bucket);
  }

  return (
    <Page title="Achievements" description="Milestones earned across your workspace and agents.">
      <Card size="sm">
        <CardHeader className="pb-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <CardTitle className="flex items-center gap-2">
              <Trophy className="size-4 text-[var(--status-warning)]" />
              Milestone progress
            </CardTitle>
            <span className="text-sm font-semibold tabular-nums">
              {earnedCount} / {list.length} earned ({completion}%)
            </span>
          </div>
          <CardDescription>Computed live from synced archive totals and agent performance.</CardDescription>
        </CardHeader>
        <CardContent>
          <Progress value={completion} aria-label={`${completion}% achievements earned`} />
        </CardContent>
      </Card>

      <div className="bits-stagger grid grid-cols-1 gap-4 lg:grid-cols-2">
        {[...byAgent.entries()].map(([key, items]) => {
          const groupEarned = items.filter((item) => Boolean(item.unlockedAt)).length;
          return (
            <Card key={key}>
              <CardHeader className="flex flex-row items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  {key !== "workspace" ? <AgentMark agentKey={key} /> : <Trophy className="size-4 text-primary" />}
                  <CardTitle>{key === "workspace" ? "Workspace" : agentLabel(key)}</CardTitle>
                </div>
                <Badge variant="secondary" className="tabular-nums">
                  {groupEarned}/{items.length}
                </Badge>
              </CardHeader>
              <CardContent className="flex flex-col gap-2">
                {items.map((item) => {
                  const unlocked = Boolean(item.unlockedAt);
                  return (
                    <motion.div
                      key={item.id}
                      className={`flex items-start justify-between gap-3 rounded-lg border px-3 py-2.5 transition-all duration-200 ${
                        unlocked ? "bits-glare bg-muted/25" : "opacity-65"
                      }`}
                      initial={!animated || !unlocked ? false : { scale: 0.98, opacity: 0.6 }}
                      animate={{ scale: 1, opacity: unlocked ? 1 : 0.65 }}
                    >
                      <div className="flex min-w-0 items-start gap-2.5">
                        <span
                          className={`mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-md ${
                            unlocked
                              ? "bg-[color-mix(in_oklch,var(--status-warning)_18%,transparent)] text-[var(--status-warning)]"
                              : "bg-muted text-muted-foreground"
                          }`}
                        >
                          {unlocked ? <Trophy className="size-3.5" /> : <Lock className="size-3" />}
                        </span>
                        <div className="min-w-0">
                          <p className="font-medium">{item.title}</p>
                          <p className="text-xs text-muted-foreground">{item.description}</p>
                        </div>
                      </div>
                      <Badge variant={unlocked ? "default" : "outline"} className="shrink-0">
                        {unlocked ? "Earned" : "Locked"}
                      </Badge>
                    </motion.div>
                  );
                })}
              </CardContent>
            </Card>
          );
        })}
      </div>
    </Page>
  );
}
