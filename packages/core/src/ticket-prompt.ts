/** Copy-as-agent-prompt text for a native ticket (PRJ-620), shared by the web and `GET /api/tickets/:key/prompt`. Plain text only. */

export interface TicketPromptInput {
  key: string;
  title: string | null;
  body: string | null;
  agent: string | null;
  status: string | null;
  priority: number | null;
  url: string;
  links: string[];
}

const PRIORITY_LABELS: Record<number, string> = { 1: "Urgent", 2: "High", 3: "Medium", 4: "Low" };

export function ticketAgentPrompt(ticket: TicketPromptInput): string {
  const lines = [
    `Work on Projects ticket ${ticket.key}: ${ticket.title ?? "(untitled)"}`,
    `Ticket: ${ticket.url}`,
    ticket.agent ? `Assigned agent: ${ticket.agent}` : null,
    ticket.status ? `Status: ${ticket.status}` : null,
    ticket.priority ? `Priority: ${PRIORITY_LABELS[ticket.priority] ?? ticket.priority}` : null,
    "",
    "## Ticket body / acceptance criteria",
    ticket.body?.trim() ? ticket.body.trim() : "(no body — ask before guessing scope)",
  ];
  if (ticket.links.length > 0) {
    lines.push("", "## Links", ...ticket.links.map((link) => `- ${link}`));
  }
  lines.push(
    "",
    "Claim the ticket first, implement it, run tests, open a PR, merge once CI is green, deploy and verify live, then close the ticket with what shipped.",
  );
  return lines.filter((line) => line != null).join("\n");
}
