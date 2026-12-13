export interface ReadFilter {
  source: string | null;
  scope: string | null;
}

export function readFilter(query: { source?: string; scope?: string } | undefined): ReadFilter {
  const source = query?.source && query.source !== "all" && /^[a-z][a-z0-9_-]{0,32}$/i.test(query.source) ? query.source.toLowerCase() : null;
  const rawScope = query?.scope && query.scope !== "all" ? query.scope : null;
  const scope = rawScope && /^[A-Za-z0-9._:/#@+-]{1,200}$/.test(rawScope) ? rawScope.replace(/'/g, "''") : null;
  return { source, scope };
}

/** Issue rows that count as tickets: not pull requests, not mirror duplicates. */
export function statsSql(filter: ReadFilter, alias: string): string {
  return `${sourceSql(filter, alias)} AND COALESCE(${alias}.counts_in_stats, true) AND COALESCE(${alias}.kind, 'issue') <> 'pull_request'`;
}

export function sourceSql(filter: ReadFilter, alias: string): string {
  const parts = ["TRUE"];
  if (filter.source) parts.push(`COALESCE(${alias}.source_kind, 'linear') = '${filter.source}'`);
  if (filter.scope) parts.push(`(${alias}.scope_key = '${filter.scope}' OR ${alias}.team_id = '${filter.scope}')`);
  return parts.join(" AND ");
}
