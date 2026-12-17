export function issuesCsvHref(params: URLSearchParams): string {
  const next = new URLSearchParams(params);
  for (const key of ["page", "pageSize", "limit", "view", "group"]) next.delete(key);
  const query = next.toString();
  return query ? `/api/issues.csv?${query}` : "/api/issues.csv";
}

export function issueJsonHref(id: string): string {
  return `/api/issues/${encodeURIComponent(id)}/export`;
}
