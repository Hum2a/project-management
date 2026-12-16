import { bearerToken, githubExcludeRepos, hashBoardToken, linearWorkspaceSpecs, parseDisplayId, readEnvSecret } from "@pm/core";
import { findBoardTokenAgent } from "./board.ts";
import { draftColumn } from "./draft.ts";
import { text, type Sql } from "./db.ts";
import type { Env } from "./env.ts";

type Section = "comments" | "checks" | "relations";
type Status = "unsupported" | "unavailable" | "rate_limited";
const sections = new Set(["comments", "checks", "relations"]);
const denied = () => Response.json({ error: "not_found" }, { status: 404 });
const failed = (provider: string, status: Status) => Response.json({ provider, error: status }, {
  status: status === "rate_limited" ? 429 : 503,
});
function failure(res: Response): Status {
  return res.status === 429 || (res.status === 403 && (res.headers.get("x-ratelimit-remaining") === "0" || res.headers.has("retry-after")))
    ? "rate_limited" : "unavailable";
}
function matches(value: unknown, agent: string) {
  return Array.isArray(value) && value.includes(agent);
}

export async function sourceRecord(request: Request, env: Env, database: () => Sql, send = fetch) {
  const query = new URL(request.url).searchParams;
  const id = query.get("id") ?? "";
  const mode = query.get("freshness") ?? "cached";
  const includes = [...new Set(query.get("include")?.split(",") ?? [])];
  if (!["cached", "required"].includes(mode) || includes.some(k => !sections.has(k))) {
    return Response.json({ error: "invalid_request" }, { status: 400 });
  }
  if (id === "lifesmart:engineering") {
    if (includes.length) return Response.json({ error: "invalid_request" }, { status: 400 });
    const token = bearerToken(request.headers.get("authorization"));
    if (!env.LIFESMART_ENGINEERING_QUEUE || !token || token === env.ADMIN_TOKEN || token.length > 500) return denied();
    try {
      if (!await findBoardTokenAgent(database(), await hashBoardToken(token))) return denied();
      const config = JSON.parse(env.LIFESMART_ENGINEERING_QUEUE);
      if (config.privateIntakeReady !== true || !Array.isArray(config.items)) return denied();
      const items = config.items.slice(0, 50).filter((item: Record<string, unknown>) =>
        item?.shareable === true && /^LS-ENG-[1-9][0-9]{0,6}$/.test(String(item.key)) &&
        ["accessibility", "test-coverage", "performance"].includes(String(item.area)) &&
        typeof item.key === "string" && typeof item.area === "string"
      ).map((item: { key: string; area: string }) => ({ key: item.key, area: item.area, permittedWork: "synthetic-local-tests" }));
      return Response.json({ provider: "projects", id, freshness: "authoritative", checkedAt: new Date().toISOString(), items });
    } catch { return denied(); }
  }
  const parsed = parseDisplayId(id);
  const native = /^PRJ-[1-9]\d{0,8}$/.test(id);
  if ((!native && !parsed) || id.length > 180
      || parsed?.repo?.split("/").some(p => p === "." || p === "..")
      || (parsed?.repo && (!Number.isSafeInteger(parsed.number) || !parsed.number))) {
    return Response.json({ error: "invalid_request" }, { status: 400 });
  }
  const repo = parsed?.repo?.toLowerCase();
  if (repo && githubExcludeRepos(env.GITHUB_EXCLUDE_REPOS).some(name => name.toLowerCase() === repo)) return denied();
  const provider = native ? "projects" : repo ? "github" : "linear";
  const scope = repo ? `github:${repo}` : parsed?.workspace ? `linear:${parsed.workspace}` : provider;
  try {
    const policy = JSON.parse(env.SOURCE_READ_GRANTS ?? "{}");
    if (!policy || typeof policy !== "object" || Array.isArray(policy)) return denied();
    const publicLive = !!repo && mode === "required" && !Object.hasOwn(policy, scope);
    const grants = policy[scope];
    const published = !!repo && matches(grants, "*");
    if (!native && (!published || mode === "required")) {
      const token = bearerToken(request.headers.get("authorization"));
      if ((!publicLive && !Array.isArray(grants)) || !token || token === env.ADMIN_TOKEN || token.length > 500) return denied();
      const agent = await findBoardTokenAgent(database(), await hashBoardToken(token));
      if (!agent || (!publicLive && !published && !matches(grants, agent))) return denied();
    }
    const github = (path: string) => send(`https://api.github.com/repos/${repo}/${path}`, {
      redirect: "manual", signal: AbortSignal.timeout(8000), headers: { "User-Agent": "Projects", Accept: "application/vnd.github+json",
        ...(!publicLive && !published && env.GITHUB_TOKEN ? { Authorization: `Bearer ${env.GITHUB_TOKEN}` } : {}) },
    });
    const linear = linearWorkspaceSpecs(env.LINEAR_WORKSPACES).find(s => s.id === scope);
    if (provider === "linear" && !linear?.urlKey) return denied();
    const parts: Record<string, unknown> = Object.fromEntries(includes.map(k => [k, { status: "unsupported" }]));
    // Public cache access also requires a current anonymous provider read. A
    // repository becoming private must revoke access before the DB is queried.
    if (published && mode === "cached") {
      const visibility = await github(`issues/${parsed!.number}`);
      if (visibility.status === 404 || visibility.status === 410) return denied();
      if (!visibility.ok) return failed(provider, failure(visibility));
      const item = await visibility.json() as { html_url?: string };
      const base = `https://github.com/${repo}`;
      if (![base + "/issues/" + parsed!.number, base + "/pull/" + parsed!.number].includes(item.html_url?.toLowerCase() ?? "")) return denied();
    }
    if (mode === "cached" || native) {
      const canonical = repo ? `${scope}#${parsed!.number}` : native ? id : `${scope}:${parsed!.identifier}`;
      const [row] = await database().query(`SELECT i.id, i.title, i.state_name, i.url, i.kind, i.synced_at,
        ${draftColumn("i")} AS draft FROM issues i
        WHERE i.source_kind = $1 AND lower(i.source_id) = $2 AND lower(${native ? "i.identifier" : "i.display_id"}) = lower($3) LIMIT 1`, [provider, scope, canonical]);
      if (!row) return denied();
      const link = native ? `https://projects.humza.website/issues/${id}`
        : repo ? `https://github.com/${repo}/${row.kind === "pull_request" ? "pull" : "issues"}/${parsed!.number}`
        : linearLink(row.url, linear!.urlKey!, parsed!.identifier!);
      if (!link || (repo && text(row.url)?.toLowerCase() !== link)) return failed(provider, "unavailable");
      // Archived public comments may have been deleted upstream. Only live
      // anonymous reads can return them; credentialed archive grants cover history.
      if (!published && !native) {
        for (const section of includes) {
          if (section === "checks") continue;
          try {
            const rows = section === "comments"
              ? await database().query(`SELECT id, body FROM comments
                  WHERE issue_id = $1 AND lower(source_id) = $2 ORDER BY created_at DESC NULLS LAST, id LIMIT 51`, [row.id, scope])
              : await database().query(`SELECT r.type, related.display_id AS "relatedId" FROM issue_relations r
                  JOIN issues related ON related.id = r.related_issue_id
                  WHERE r.issue_id = $1 AND lower(related.source_id) = $2 ORDER BY r.id LIMIT 51`, [row.id, scope]);
            parts[section] = { status: "ok", items: rows.slice(0, 50), truncated: rows.length > 50 };
          } catch { parts[section] = { status: "unavailable" }; }
        }
      }
      return Response.json({ provider, id: canonical, freshness: native ? "authoritative" : "cached",
        checkedAt: native ? new Date().toISOString() : text(row.synced_at), sourceUrl: link,
        title: row.title, state: row.state_name, draft: row.draft, includes: parts });
    }
    if (repo) return await liveGithub(repo, parsed!.number!, includes, parts, github);
    return await liveLinear(env, linear!, parsed!.identifier!, includes, parts, send);
  } catch {
    return failed(provider, "unavailable");
  }
}

export async function liveGithub(repo: string, n: number, includes: string[], parts: Record<string, unknown>,
  github: (path: string) => Promise<Response>) {
  const provider = "github";
  const res = await github(`issues/${n}`);
  if (res.status === 404 || res.status === 410) return denied();
  if (!res.ok) return failed(provider, failure(res));
  const issue = await res.json() as GithubIssue;
  const pr = !!issue.pull_request;
  const link = `https://github.com/${repo}/${pr ? "pull" : "issues"}/${n}`;
  if (issue.html_url?.toLowerCase() !== link || typeof issue.title !== "string" || typeof issue.state !== "string") return failed(provider, "unavailable");
  let draft = typeof issue.draft === "boolean" ? issue.draft : null;
  let head: string | null = null;
  if (pr) {
    const pull = await github(`pulls/${n}`);
    if (!pull.ok) return failed(provider, failure(pull));
    const p = await pull.json() as GithubIssue;
    if (p.html_url?.toLowerCase() !== link || typeof p.title !== "string" || typeof p.state !== "string") return failed(provider, "unavailable");
    draft = typeof p.draft === "boolean" ? p.draft : null;
    head = /^[a-f0-9]{40}$/.test(p.head?.sha ?? "") ? p.head!.sha : null;
    issue.title = p.title;
    issue.state = p.state;
  }
  for (const key of includes) {
    const checks = key === "checks";
    if (key !== "comments" && !(checks && pr)) continue;
    parts[key] = { status: "unavailable" };
    if (checks && !head) continue;
    try {
      const result = await github(checks ? `commits/${head}/check-runs?per_page=50` : `issues/${n}/comments?per_page=50`);
      if (!result.ok) { parts[key] = { status: failure(result) }; continue; }
      const body = await result.json() as { check_runs?: {head_sha: string; name: string; status: string; conclusion: string | null}[] };
      if (checks && (!Array.isArray(body.check_runs) || body.check_runs.some(c => c.head_sha !== head))) continue;
      const items = checks ? body.check_runs?.map(c => ({ name: c.name, status: c.status, conclusion: c.conclusion }))
        : Array.isArray(body) ? body.map(c => ({ id: c.id, body: c.body })) : undefined;
      if (items) parts[key] = { status: "ok", items, truncated: (result.headers.get("link") ?? "").includes('rel="next"') };
    } catch { /* Section failure leaves the verified record usable. */ }
  }
  return Response.json({ provider, id: `github:${repo}#${n}`, freshness: "live", checkedAt: new Date().toISOString(),
    sourceUrl: link, title: issue.title, state: issue.state, draft, headSha: head, includes: parts });
}

export async function liveLinear(env: Env, linear: ReturnType<typeof linearWorkspaceSpecs>[number], identifier: string,
  includes: string[], parts: Record<string, unknown>, send: typeof fetch, organizationId?: string) {
  const provider = "linear";
  const key = readEnvSecret(env, linear.apiKeyEnv);
  if (!key) return failed(provider, "unavailable");
  const fields = includes.map(k => k === "comments" ? "comments(first:50){ nodes { id body } pageInfo { hasNextPage } }"
    : k === "relations" ? "relations(first:50){ nodes { type relatedIssue { identifier } } pageInfo { hasNextPage } }" : "").join(" ");
  const response = await send("https://api.linear.app/graphql", { method: "POST", redirect: "manual", signal: AbortSignal.timeout(8000),
    headers: { Authorization: key, "Content-Type": "application/json" },
    body: JSON.stringify({ query: `query Source($id:String!){ organization { id urlKey } issue(id:$id){ identifier url title state { name } ${fields} } }`,
      variables: { id: identifier } }) });
  if (!response.ok && response.status !== 400) return failed(provider, failure(response));
  const payload = await response.json() as LinearResult;
  const item = payload.data?.issue;
  if (payload.errors?.some(e => e.extensions?.code === "RATELIMITED")) return failed(provider, "rate_limited");
  if (!response.ok) return failed(provider, "unavailable");
  if ((organizationId && payload.data?.organization?.id !== organizationId) || payload.data?.organization?.urlKey !== linear.urlKey || !item || item.identifier !== identifier) return failed(provider, "unavailable");
  const link = linearLink(item.url, linear.urlKey!, item.identifier);
  if (!link || typeof item.title !== "string" || typeof item.state?.name !== "string") return failed(provider, "unavailable");
  for (const k of includes as Section[]) {
    if (k === "checks") continue;
    const connection = item[k];
    parts[k] = Array.isArray(connection?.nodes) && !payload.errors?.some(e => e.path?.includes(k))
      ? { status: "ok", items: connection.nodes, truncated: connection.pageInfo?.hasNextPage === true } : { status: "unavailable" };
  }
  return Response.json({ provider, id: `${linear.id}:${item.identifier}`, freshness: "live", checkedAt: new Date().toISOString(),
    sourceUrl: link, title: item.title, state: item.state.name, draft: null, includes: parts });
}

interface GithubIssue {
  title: string; state: string; html_url: string; draft?: boolean; pull_request?: object; head?: { sha: string };
}
interface LinearResult {
  data?: { organization?: { id?: string; urlKey: string }; issue?: {
    identifier: string; url: string; title: string; state: { name: string };
    comments?: Connection; relations?: Connection;
  } };
  errors?: { path?: string[]; extensions?: { code?: string } }[];
}
interface Connection { nodes: unknown[]; pageInfo: { hasNextPage: boolean } }

function linearLink(value: unknown, workspace: string, identifier: string) {
  if (typeof value !== "string") return null;
  const url = new URL(value);
  const [, org, type, key] = url.pathname.split("/");
  if (url.origin !== "https://linear.app" || url.username || url.password || org !== workspace || type !== "issue" || key?.toUpperCase() !== identifier) return null;
  return `https://linear.app/${workspace}/issue/${identifier}`;
}
