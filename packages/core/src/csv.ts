/** CSV building for issue exports (#22). */

export interface CsvIssue {
  identifier?: string | null;
  displayId?: string | null;
  title?: string | null;
  stateName?: string | null;
  stateType?: string | null;
  agentKey?: string | null;
  projectName?: string | null;
  milestoneName?: string | null;
  priority?: number | null;
  estimate?: number | null;
  createdAt?: string | null;
  pickedUpAt?: string | null;
  completedAt?: string | null;
  archivedAt?: string | null;
  url?: string | null;
}

export const ISSUE_CSV_COLUMNS = [
  "identifier",
  "title",
  "state",
  "agent",
  "project",
  "milestone",
  "priority",
  "estimate",
  "created",
  "picked_up",
  "completed",
  "archived",
  "url",
] as const;

/** RFC 4180 escaping: quote when needed, double embedded quotes. */
export function csvCell(value: string | number | null | undefined): string {
  if (value == null) return "";
  const text = String(value);
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export function issuesToCsv(issues: readonly CsvIssue[]): string {
  const rows = issues.map((issue) =>
    [
      issue.displayId ?? issue.identifier ?? "",
      issue.title ?? "",
      issue.stateName ?? issue.stateType ?? "",
      issue.agentKey ?? "",
      issue.projectName ?? "",
      issue.milestoneName ?? "",
      issue.priority ?? "",
      issue.estimate ?? "",
      issue.createdAt ?? "",
      issue.pickedUpAt ?? "",
      issue.completedAt ?? "",
      issue.archivedAt ?? "",
      issue.url ?? "",
    ]
      .map(csvCell)
      .join(","),
  );
  return [ISSUE_CSV_COLUMNS.join(","), ...rows].join("\r\n") + "\r\n";
}
