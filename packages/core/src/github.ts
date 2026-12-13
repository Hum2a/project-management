import { asArray, asRecord, num, str, timestamp } from "./json.ts";
import type { GithubPendingWrite, RepoCommitWrite } from "./types.ts";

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
    const labels = (asArray(row.labels) ?? [])
      .map((label) => str(asRecord(label)?.name))
      .filter((name): name is string => Boolean(name));
    const agent = labels.find((name) => name.toLowerCase().startsWith("agent:"))?.slice(6).toLowerCase() ?? null;
    items.push({
      repo,
      number,
      title,
      url,
      state: str(row.state) ?? "open",
      updatedAt: timestamp(row.updated_at),
      syncedAt,
      body: typeof row.body === "string" ? row.body : null,
      labels,
      agentKey: agent,
    });
  }
  return { items, total: num(record?.total_count) ?? items.length };
}

function repoFromUrl(url: string): string | null {
  const match = /^https:\/\/github\.com\/([^/]+\/[^/]+)\/issues\/\d+/.exec(url);
  return match?.[1] ?? null;
}

/** GitHub `/stats/commit_activity`: weekly buckets with seven daily counts. */
export function parseCommitActivity(body: unknown, repo: string): RepoCommitWrite[] {
  const weeks = asArray(body) ?? [];
  const recent = weeks.slice(-16);
  const rows: RepoCommitWrite[] = [];
  for (const week of recent) {
    const record = asRecord(week);
    const start = num(record?.week);
    const days = asArray(record?.days);
    if (start == null || !days) continue;
    days.forEach((count, index) => {
      const commits = num(count) ?? 0;
      const date = new Date((start + index * 86400) * 1000);
      rows.push({ repo, day: date.toISOString().slice(0, 10), commits });
    });
  }
  return rows;
}

export function isPullRequestUrl(url: string | null): boolean {
  if (!url) return false;
  return /^https:\/\/github\.com\/[^/]+\/[^/]+\/pull\/\d+/.test(url);
}
