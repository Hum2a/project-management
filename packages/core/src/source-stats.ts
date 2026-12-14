/** Row predicate mirrored by `SOURCE_ISSUE_MATCH_SQL`. */
export function issueMatchesSource(
  issue: {
    id: string;
    sourceId: string | null;
    sourceKind: string | null;
    scopeKey: string | null;
    displayId: string | null;
  },
  source: { id: string; kind: string; name: string },
): boolean {
  if (source.kind === "linear") {
    return (issue.sourceKind ?? "linear") === "linear" && (issue.sourceId === source.id || issue.sourceId == null);
  }
  if (source.kind === "github") {
    if (issue.sourceKind !== "github") return false;
    const prefix = `${source.id}#`;
    return issue.sourceId === source.id
      || issue.scopeKey === source.name
      || (issue.displayId?.startsWith(prefix) ?? false)
      || issue.id.startsWith(prefix);
  }
  return issue.sourceId === source.id;
}

/** Keep in step with `issueMatchesSource`. `s` is sources, `i` is issues. */
export const SOURCE_ISSUE_MATCH_SQL = `(
  (s.kind = 'linear' AND COALESCE(i.source_kind, 'linear') = 'linear' AND (i.source_id = s.id OR i.source_id IS NULL))
  OR (s.kind = 'github' AND i.source_kind = 'github' AND (
    i.source_id = s.id OR i.scope_key = s.name OR i.display_id LIKE s.id || '#%' OR i.id LIKE s.id || '#%'
  ))
  OR (s.kind IS DISTINCT FROM 'linear' AND s.kind IS DISTINCT FROM 'github' AND i.source_id = s.id)
)`;
