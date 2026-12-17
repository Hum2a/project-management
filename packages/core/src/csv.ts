export interface IssueCsvRow {
  identifier: string;
  title: string;
  state: string;
  agent: string;
  project: string;
  milestone: string;
  priority: string;
  estimate: string;
  created: string;
  pickedUp: string;
  completed: string;
  archived: string;
  url: string;
  type: string;
}

export const ISSUE_CSV_HEADER = [
  "identifier",
  "title",
  "state",
  "agent",
  "project",
  "milestone",
  "priority",
  "estimate",
  "created",
  "picked up",
  "completed",
  "archived",
  "URL",
  "type",
] as const;

export function csvCell(value: unknown): string {
  if (value == null) return "";
  const text = String(value);
  if (/[",\n\r]/.test(text)) return `"${text.replaceAll('"', '""')}"`;
  return text;
}

export function issuesToCsv(rows: readonly IssueCsvRow[]): string {
  const lines = [
    ISSUE_CSV_HEADER.map((cell) => csvCell(cell)).join(","),
    ...rows.map((row) =>
      [
        row.identifier,
        row.title,
        row.state,
        row.agent,
        row.project,
        row.milestone,
        row.priority,
        row.estimate,
        row.created,
        row.pickedUp,
        row.completed,
        row.archived,
        row.url,
        row.type,
      ].map((cell) => csvCell(cell)).join(","),
    ),
  ];
  return `${lines.join("\n")}\n`;
}
