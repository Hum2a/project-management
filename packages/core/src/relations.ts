export type RelationRole = "blocks" | "blocked-by" | "related" | "duplicate" | "similar";

export function relationRole(type: string, direction: string): RelationRole {
  const kind = type.trim().toLowerCase();
  if (kind === "blocks") return direction === "incoming" ? "blocked-by" : "blocks";
  if (kind === "duplicate") return "duplicate";
  if (kind === "similar") return "similar";
  return "related";
}

/** Role of a stored relation row as seen from one issue. */
export function relationFromSide(
  selfId: string,
  row: { issueId: string; relatedIssueId: string | null; type: string; direction: string },
): { role: RelationRole; otherId: string | null } {
  const ours = row.issueId === selfId;
  const direction = ours || row.direction !== "incoming" && row.direction !== "outgoing"
    ? row.direction
    : row.direction === "incoming"
      ? "outgoing"
      : "incoming";
  const facing = ours ? row.direction : direction;
  return {
    role: relationRole(row.type, facing),
    otherId: ours ? row.relatedIssueId : row.issueId,
  };
}
