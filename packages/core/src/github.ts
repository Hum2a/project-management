import { asArray, asRecord, num, str, timestamp } from "./json.ts";
import type { GithubPendingWrite } from "./types.ts";

export const GITHUB_PENDING_QUERY = "label:linear-pending is:issue user:Hum2a";

export function githubSearchUrl(page: number): string {
  const query = new URLSearchParams({
    q: GITHUB_PENDING_QUERY,
    per_page: "100",
    page: String(page),
  });
  return `https://api.github.com/search/issues?${query.toString()}`;
}

export function parseGithubPending(
  body: unknown,
  syncedAt: string,
): { items: GithubPendingWrite[]; total: number } {
  const record = asRecord(body);
  const rawItems = asArray(record?.items) ?? [];
  const items: GithubPendingWrite[] = [];
  for (const item of rawItems) {
    const row = asRecord(item);
    if (!row || row.pull_request) continue;
    const url = str(row.html_url);
    const number = num(row.number);
    const title = str(row.title);
    if (!url || number == null || !title) continue;
    const repo = repoFromUrl(url);
    if (!repo) continue;
    items.push({
      repo,
      number,
      title,
      url,
      state: str(row.state) ?? "open",
      updatedAt: timestamp(row.updated_at),
      syncedAt,
    });
  }
  return { items, total: num(record?.total_count) ?? items.length };
}

function repoFromUrl(url: string): string | null {
  const match = /^https:\/\/github\.com\/([^/]+\/[^/]+)\/issues\/\d+/.exec(url);
  return match?.[1] ?? null;
}

export function isPullRequestUrl(url: string | null): boolean {
  if (!url) return false;
  return /^https:\/\/github\.com\/[^/]+\/[^/]+\/pull\/\d+/.test(url);
}
