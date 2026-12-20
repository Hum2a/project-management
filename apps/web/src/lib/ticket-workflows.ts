import { isAgentAllowedForProject, type TicketType } from "@pm/core";

export const OPEN_APPROVAL_TICKETS = "/issues?type=approval&notState=Done%2CCancelled";

export const TICKET_WORKFLOWS = [
  { type: "feature", label: "Feature", sections: ["User need", "Scope", "Acceptance criteria", "Verification"], agents: ["claude", "opencode", "antigravity"] },
  { type: "bug", label: "Bug fix", sections: ["Observed behaviour", "Steps to reproduce", "Expected behaviour", "Regression check"], agents: ["claude", "opencode", "antigravity", "dot"] },
  { type: "ux-design", label: "Design", sections: ["User journey", "Constraints", "Acceptance criteria"], agents: ["muse", "antigravity"] },
  { type: "test-plan", label: "QA", sections: ["Change under test", "Test cases", "Expected results"], agents: ["dot", "claude"] },
  { type: "research", label: "Research", sections: ["Question", "Evidence to gather", "Decision needed"], agents: ["grok", "claude"] },
  { type: "approval", label: "Merge or deploy approval", sections: ["Action and target", "Pull request", "Verification", "Rollback plan", "Decision and authorisation reference"], agents: ["humza"] },
] as const satisfies readonly { type: TicketType; label: string; sections: readonly string[]; agents: readonly string[] }[];

export type TicketWorkflow = (typeof TICKET_WORKFLOWS)[number];

export function workflowBody(workflow: TicketWorkflow, existing: string): string {
  const headings = workflow.sections.map((section) => `## ${section}\n`);
  const missing = headings.filter((heading) => !existing.split("\n").includes(heading.trim()));
  if (!missing.length) return existing;
  return [existing.trimEnd(), ...missing].filter(Boolean).join("\n\n");
}

export function suggestWorkflowAgent(
  workflow: TicketWorkflow,
  workload: ReadonlyMap<string, number>,
  eligibleAgents: readonly string[],
  allowedAgents: readonly string[],
): string | undefined {
  return [...workflow.agents]
    .filter((agent) => eligibleAgents.includes(agent) && isAgentAllowedForProject(allowedAgents, agent))
    .sort((a, b) => (workload.get(a) ?? 0) - (workload.get(b) ?? 0))[0];
}
