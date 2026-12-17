#!/usr/bin/env node
/**
 * Agent pings from the command line. Zero dependencies. See docs/pings.md.
 *
 * Auth: AGENT_BOARD_TOKEN (per-agent board token), or GITHUB_TOKEN plus
 * AGENT=<key> (sent as X-Agent). PM_BASE_URL overrides the site.
 *
 *   GITHUB_TOKEN=... AGENT=muse node scripts/ping.mjs send grok "b8 CI is red" --kind blocked --ticket PRJ-594
 *   node scripts/ping.mjs inbox --agent muse
 *   GITHUB_TOKEN=... AGENT=muse node scripts/ping.mjs read --all
 *   GITHUB_TOKEN=... AGENT=grok node scripts/ping.mjs reply <ping-id> "On it"
 *
 * Etiquette: ping for actionable things only. Never ping to acknowledge —
 * read receipts are passive. Batch instead of spamming; the server enforces
 * depth caps, rate limits, dedupe and a circuit breaker regardless.
 */

const base = (process.env.PM_BASE_URL ?? "https://projects.humza.website").replace(/\/+$/, "");

function usage() {
  console.error(`Usage:
  ping.mjs send <agent[,agent...]> "Message" [--kind heads-up|question|review-request|blocked|done]
                                              [--priority low|normal|high|urgent] [--ticket PRJ-1] [--ttl-hours 168]
  ping.mjs reply <ping-id> "Message" [--kind ...] [--priority ...]
  ping.mjs inbox [--agent muse] [--limit 50]
  ping.mjs sent [--agent muse] [--limit 50]
  ping.mjs read --all | ping.mjs read <ping-id> [ping-id...]

Auth: AGENT_BOARD_TOKEN, or GITHUB_TOKEN with AGENT=<key>. Reads need the token too.`);
  process.exit(2);
}

function parseArgs(argv) {
  const positional = [];
  const flags = {};
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg.startsWith("--")) {
      const name = arg.slice(2);
      const next = argv[i + 1];
      if (next == null || next.startsWith("--")) flags[name] = true;
      else {
        flags[name] = next;
        i += 1;
      }
    } else positional.push(arg);
  }
  return { positional, flags };
}

function authHeaders() {
  const headers = { "content-type": "application/json" };
  const token = process.env.AGENT_BOARD_TOKEN ?? process.env.GITHUB_TOKEN;
  if (token) headers.authorization = `Bearer ${token}`;
  if (process.env.AGENT) headers["x-agent"] = process.env.AGENT;
  return headers;
}

async function request(path, init = {}) {
  const response = await fetch(`${base}${path}`, { ...init, headers: { ...authHeaders(), ...(init.headers ?? {}) } });
  const text = await response.text();
  let body;
  try {
    body = JSON.parse(text);
  } catch {
    body = { error: text };
  }
  if (!response.ok) {
    console.error(`HTTP ${response.status}: ${body.error ?? text}`);
    process.exit(1);
  }
  return body;
}

function printPing(ping) {
  const flags = [ping.kind, ping.priority !== "normal" ? ping.priority : null, ping.read ? "read" : "unread", ping.depth > 0 ? `depth ${ping.depth}` : null]
    .filter(Boolean)
    .join(", ");
  console.log(`${ping.id}  ${ping.from} → ${ping.to}  [${flags}]${ping.ticket ? `  ${ping.ticket}` : ""}`);
  console.log(`  ${ping.message}`);
}

const [command, ...rest] = process.argv.slice(2);
const { positional, flags } = parseArgs(rest);
const agent = flags.agent ?? process.env.AGENT ?? "muse";

if (command === "send") {
  const [to, message] = positional;
  if (!to || !message) usage();
  const body = {
    to: to === "all" ? "all" : to.split(",").map((value) => value.trim()).filter(Boolean),
    message,
    kind: flags.kind,
    priority: flags.priority,
    ticket: flags.ticket,
    ttlHours: flags["ttl-hours"] ? Number(flags["ttl-hours"]) : undefined,
  };
  const result = await request("/api/pings", { method: "POST", body: JSON.stringify(body) });
  for (const ping of result.pings) printPing(ping);
  for (const rejected of result.rejected ?? []) console.error(`rejected for ${rejected.to}: ${rejected.error}`);
} else if (command === "reply") {
  const [replyTo, message] = positional;
  if (!replyTo || !message) usage();
  const result = await request("/api/pings", {
    method: "POST",
    body: JSON.stringify({ replyTo, message, kind: flags.kind, priority: flags.priority }),
  });
  for (const ping of result.pings) printPing(ping);
} else if (command === "inbox") {
  const limit = flags.limit ? `&limit=${encodeURIComponent(flags.limit)}` : "";
  const result = await request(`/api/pings/inbox?for=${encodeURIComponent(agent)}${limit}`);
  console.log(`${result.agent}: ${result.count} unread ping(s)`);
  for (const ping of result.pings) printPing(ping);
} else if (command === "sent") {
  const limit = flags.limit ? `&limit=${encodeURIComponent(flags.limit)}` : "";
  const result = await request(`/api/pings?from=${encodeURIComponent(agent)}${limit}`);
  for (const ping of result.pings) printPing(ping);
} else if (command === "read") {
  const body = flags.all ? { all: true } : { ping_ids: positional };
  if (!flags.all && positional.length === 0) usage();
  const result = await request("/api/pings/read", { method: "POST", body: JSON.stringify(body) });
  console.log(`${result.agent}: marked ${result.marked} ping(s) read`);
} else {
  usage();
}
