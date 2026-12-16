/** Achievements shown on /achievements, computed the same way for the web and `/api/achievements`. */
export interface Achievement {
  id: string;
  title: string;
  description: string;
  unlockedAt: string | null;
  agentKey?: string;
}

export interface AchievementOverview {
  totals: { completed: number; blocked: number; created: number };
  streak: { longestDays: number };
}

export interface AchievementAgent {
  agentKey: string;
  done: number;
  thisWeek: number;
}

export function computeAchievements(overview: AchievementOverview | null, agents: readonly AchievementAgent[]): Achievement[] {
  const defs: Achievement[] = [
    {
      id: "first-ship",
      title: "First delivery",
      description: "At least one issue completed in the archive.",
      unlockedAt: overview && overview.totals.completed > 0 ? "archive" : null,
    },
    {
      id: "century",
      title: "Century club",
      description: "100 completed issues across the workspace.",
      unlockedAt: overview && overview.totals.completed >= 100 ? "archive" : null,
    },
    {
      id: "streak-7",
      title: "Week streak",
      description: "Seven-day completion streak.",
      unlockedAt: overview && overview.streak.longestDays >= 7 ? "archive" : null,
    },
    {
      id: "clear-blocked",
      title: "Unblocked",
      description: "No blocked issues right now.",
      unlockedAt: overview && overview.totals.blocked === 0 && overview.totals.created > 0 ? "archive" : null,
    },
  ];

  for (const agent of agents) {
    if (agent.done >= 100) {
      defs.push({
        id: `agent-100-${agent.agentKey}`,
        title: "100 completions",
        description: `${agent.agentKey.replace(/^agent:/, "")} shipped 100 issues.`,
        unlockedAt: "archive",
        agentKey: agent.agentKey,
      });
    }
    if (agent.thisWeek >= 10) {
      defs.push({
        id: `agent-hot-${agent.agentKey}`,
        title: "On fire",
        description: "10+ completions this week.",
        unlockedAt: "archive",
        agentKey: agent.agentKey,
      });
    }
  }

  return defs;
}
