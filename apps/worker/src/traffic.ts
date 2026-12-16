import { authenticatedAgent } from "./agent-auth.ts";
import { API_ENDPOINTS, boardAgentKey } from "@pm/core";
import { privateSpec } from "./private/contract.ts";
import { getSql, type Sql } from "./db.ts";

// Match only known templates, including when auth or preflight ends dispatch early.
const templates = [
  ...new Set([
    ...API_ENDPOINTS.map((e) => e.path),
    "/api/v2",
    "/api/v2/guide",
    "/api/v2/openapi.json",
    ...Object.keys(privateSpec().paths).map((p) => "/api/v2" + p),
  ]),
]
  .map((route) => ({ route, parts: route.split("/") }))
  .sort((a, b) => (a.route.includes(":") === b.route.includes(":") ? 0 : a.route.includes(":") ? 1 : -1));

function routeOf(path: string) {
  const parts = path.split("/");
  return (
    templates.find(
      (t) =>
        t.parts.length === parts.length &&
        t.parts.every((v, i) => v === parts[i] || ((v.startsWith(":") || v.startsWith("{")) && parts[i])),
    )?.route ?? (path.startsWith("/api/v2/") ? "/api/v2/*" : "/api/*")
  );
}

function clientFamily(ua: string) {
  for (const [match, name] of [
    [/curl/i, "curl"],
    [/python/i, "Python"],
    [/node|undici/i, "Node"],
    [/Go-http/i, "Go"],
    [/Postman/i, "Postman"],
    [/bot|crawler|spider/i, "Bot"],
    [/Edg\//, "Edge"],
    [/Firefox/, "Firefox"],
    [/Chrome/, "Chrome"],
    [/Safari/, "Safari"],
  ] as const)
    if (match.test(ua)) return name;
  return "Other";
}

export function trafficEvent(req: Request, path: string, id: string, start: number, res: Response) {
  const h = req.headers;
  const route = routeOf(path);
  const verified = authenticatedAgent(req);
  const agent = verified ?? boardAgentKey(h.get("x-agent")) ?? "unknown";
  const source =
    req.method === "OPTIONS"
      ? "preflight"
      : route.includes("/hooks/") || route.includes("/webhook")
        ? "webhook"
        : verified
          ? "verified-agent"
          : agent !== "unknown"
            ? "agent"
            : h.has("authorization")
              ? "credentialed"
              : h.get("sec-fetch-site") === "same-origin"
                ? "site"
                : h.has("origin")
                  ? "browser"
                  : "external";
  const country = String(req.cf?.country ?? "");
  const edge = String(req.cf?.colo ?? "");
  return {
    id,
    at_ms: start,
    method: /^(GET|POST|HEAD|OPTIONS|PUT|PATCH|DELETE|TRACE|CONNECT)$/.test(req.method) ? req.method : "OTHER",
    route,
    status: res.status,
    duration: Math.max(0, Date.now() - start),
    source,
    client: clientFamily(h.get("user-agent") ?? ""),
    agent,
    country: /^[A-Z]{2}$/.test(country) ? country : "unknown",
    edge: /^[A-Z]{3}$/.test(edge) ? edge : "unknown",
    replay: res.headers.get("idempotency-replayed") === "true",
  };
}

export async function recordTraffic(url: string, e: ReturnType<typeof trafficEvent>) {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const sql = getSql(url);
      await sql`insert into api_requests(id,at_ms,method,route,status,duration,source,client,agent,country,edge,replay)
      values(${e.id},${e.at_ms},${e.method},${e.route},${e.status},${e.duration},${e.source},${e.client},${e.agent},${e.country},${e.edge},${e.replay})
      on conflict(id) do nothing`;
      return;
    } catch {
      if (attempt) console.error("api_request_write_failed", e.id);
    }
  }
}

const dimensions = ["route", "method", "source", "client", "agent", "country", "edge", "status"] as const;
const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;
const day = 86400000;

export async function readTraffic(sql: Sql, q: URLSearchParams, now = Date.now()) {
  const to = Number(q.get("to") ?? now + 1);
  const from = Number(q.get("from") ?? to - day);
  const limit = Number(q.get("limit") ?? 50);
  const mode = q.get("view") ?? "all";
  const cursor = q.get("cursor")?.split(",");
  const id = q.get("id");
  const min = Number(q.get("minMs") ?? 0);
  const span = to - from;
  if (
    ![from, to, limit, min].every(Number.isSafeInteger) ||
    from < 0 ||
    to > now + 60000 ||
    span <= 0 ||
    span > 31 * day ||
    limit < 1 ||
    limit > 200 ||
    min < 0 ||
    min > 2147483647 ||
    !["all", "logs", "stats"].includes(mode) ||
    (cursor && (cursor.length !== 2 || !/^\d{1,15}$/.test(cursor[0]!) || !uuid.test(cursor[1]!))) ||
    (id !== null && !uuid.test(id))
  )
    return { error: "Invalid range, limit, view, minimum duration, ID or cursor" };
  const step = [60000, 300000, 900000, 3600000, 21600000, day].find((n) => span <= n * 120)!;
  const params: unknown[] = [from, to, min];
  function bind(value: unknown) {
    return "$" + params.push(value);
  }
  const filters = ["at_ms >= $1::bigint", "at_ms < $2::bigint", "duration >= $3"];
  if (id) filters.push("id=" + bind(id));
  for (const key of dimensions) {
    const value = q.get(key);
    if (value === null) continue;
    if (!value || value.length > 150 || value.includes("\0")) return { error: "Invalid filter" };
    if (key === "status") {
      if (/^[1-5]xx$/.test(value)) {
        filters.push("status/100=" + bind(Number(value[0])));
        continue;
      }
      if (!/^[1-5]\d\d$/.test(value)) return { error: "Invalid status" };
    }
    filters.push(key + "=" + bind(value));
  }
  const result: Record<string, unknown> = { from, to, step };
  if (mode !== "logs") {
    // One filtered scan for period comparisons, trend, weekly pattern and facets.
    const previous = from - span;
    const where = [...filters];
    where[0] = "at_ms >= " + bind(previous) + "::bigint";
    const fields = dimensions.join(",");
    const rows = await sql.query(
      `with events as (
      select at_ms >= $1::bigint as current_period, (at_ms-$1::bigint)/${step} as bucket,
      to_char(to_timestamp(at_ms/1000.0) at time zone 'UTC','ID-HH24') as slot,
      ${fields},duration,replay from api_requests where ${where.join(" and ")}
    )
    select current_period, bucket::int, slot, ${fields},count(*)::int as calls,
      count(*) filter(where status>=400)::int as errors,
      count(*) filter(where status>=500)::int as failures,
      count(*) filter(where status=429)::int as throttled,
      count(*) filter(where status=304)::int as unchanged,
      count(*) filter(where replay)::int as replays,
      round(avg(duration))::int as mean, max(duration) as peak,
      percentile_disc(0.50) within group(order by duration) as p50,
      percentile_disc(0.95) within group(order by duration) as p95,
      percentile_disc(0.99) within group(order by duration) as p99
    from events group by current_period, grouping sets ((),bucket,slot,${fields})
    having current_period or grouping(bucket,slot,${fields})=${2 ** (dimensions.length + 2) - 1}
    order by calls desc`,
      params,
    );
    params.pop();
    result.stats = rows;
  }
  if (mode !== "stats") {
    if (cursor) filters.push("(at_ms,id)<(" + bind(cursor[0]) + "," + bind(cursor[1]) + ")");
    const rows = await sql.query(
      `select id,at_ms::float8 as at_ms,${dimensions.join(",")},duration,replay
      from api_requests where ${filters.join(" and ")} order by at_ms desc,id desc limit ${limit + 1}`,
      params,
    );
    const items = rows.slice(0, limit);
    const last = items.at(-1);
    result.items = items;
    result.nextCursor = rows.length > limit ? last?.at_ms + "," + last?.id : null;
  }
  return result;
}
