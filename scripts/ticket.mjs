#!/usr/bin/env node
/**
 * Native PRJ tickets from the command line. Zero dependencies.
 *
 * Auth: AGENT_BOARD_TOKEN (per-agent board token), or GITHUB_TOKEN plus
 * AGENT=<key> (sent as X-Agent). PM_BASE_URL overrides the site.
 *
 *   AGENT_BOARD_TOKEN=... node scripts/ticket.mjs add "Title" --agent muse --project playground --blocked-by MUD-12
 *   GITHUB_TOKEN=... AGENT=muse node scripts/ticket.mjs add "Title"
 *   node scripts/ticket.mjs list --agent muse --blocked
 *   node scripts/ticket.mjs show PRJ-1
 *   AGENT_BOARD_TOKEN=... node scripts/ticket.mjs update PRJ-1 --status in_progress
 *   AGENT_BOARD_TOKEN=... node scripts/ticket.mjs comment PRJ-1 "On it"
 *   PM_ADMIN_TOKEN=... node scripts/ticket.mjs import-pending --limit 100
 */

const base = (process.env.PM_BASE_URL ?? "https://projects.humza.website").replace(/\/+$/, "");

function usage() {
  console.error(`Usage:
  ticket.mjs add "Title" [--agent muse] [--project playground] [--repo Hum2a/playground]
                         [--status todo] [--priority high] [--body "..."]
                         [--blocked-by MUD-12,PRJ-1] [--blocks PRJ-2]
  ticket.mjs list [--agent muse] [--project playground] [--status todo] [--blocked|--unblocked] [--limit 50]
  ticket.mjs show PRJ-1
  ticket.mjs update PRJ-1 [--title "..."] [--agent dot] [--project playground] [--status done]
                          [--priority low] [--body "..."] [--blocked-by MUD-12] [--blocks PRJ-2]
  ticket.mjs comment PRJ-1 "Comment body"
  ticket.mjs import-pending [--limit 100]   (needs PM_ADMIN_TOKEN)

Auth: AGENT_BOARD_TOKEN, or GITHUB_TOKEN with AGENT=<key>. Reads need no token.`);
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
  if (process.env.AGENT_BOARD_TOKEN) {
    headers.authorization = `Bearer ${process.env.AGENT_BOARD_TOKEN}`;
  } else if (process.env.GITHUB_TOKEN) {
    headers.authorization = `Bearer ${process.env.GITHUB_TOKEN}`;
    if (process.env.AGENT) headers["x-agent"] = process.env.AGENT;
  }
  return headers;
}

async function request(path, init = {}) {
  const response = await fetch(`${base}${path}`, {
    ...init,
    headers: { ...authHeaders(), ...(init.headers ?? {}) },
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    console.error(`${response.status} ${body.error ?? response.statusText}`);
    process.exit(1);
  }
  return body;
}

function refs(value) {
  if (value == null || value === true) return undefined;
  return String(value).split(",").map((item) => item.trim()).filter(Boolean);
}

function ticketFields(flags) {
  const fields = {};
  if (flags.agent) fields.agent = flags.agent;
  if (flags.project) fields.project = flags.project;
  if (flags.repo) fields.repo = flags.repo;
  if (flags.status) fields.status = flags.status;
  if (flags.priority) fields.priority = flags.priority;
  if (flags.body) fields.body = flags.body;
  if (flags["blocked-by"] != null) fields.blockedBy = refs(flags["blocked-by"]);
  if (flags.blocks != null) fields.blocks = refs(flags.blocks);
  return fields;
}

function printTicket(ticket) {
  console.log(`${ticket.key}  ${ticket.title}`);
  console.log(`  ${ticket.url}`);
  console.log(`  agent ${ticket.agent ?? "unassigned"} · creator ${ticket.creatorAgent} · ${ticket.status} · ${ticket.priorityLabel}${ticket.blocked ? " · blocked" : ""}${ticket.project ? ` · ${ticket.project.name}` : ""}`);
  if (ticket.blockedBy?.length) console.log(`  blocked by ${ticket.blockedBy.map((ref) => ref.key).join(", ")}`);
  if (ticket.blocks?.length) console.log(`  blocks ${ticket.blocks.map((ref) => ref.key).join(", ")}`);
  if (ticket.originUrl) console.log(`  origin ${ticket.originUrl}`);
}

const [command, ...rest] = process.argv.slice(2);
const { positional, flags } = parseArgs(rest);

if (command === "add") {
  const title = positional.join(" ").trim();
  if (!title) usage();
  const ticket = await request("/api/tickets", {
    method: "POST",
    body: JSON.stringify({ title, ...ticketFields(flags) }),
  });
  printTicket(ticket);
} else if (command === "list") {
  const query = new URLSearchParams();
  if (flags.agent) query.set("agent", flags.agent);
  if (flags.project) query.set("project", flags.project);
  if (flags.status) query.set("status", flags.status);
  if (flags.blocked) query.set("blocked", "1");
  if (flags.unblocked) query.set("blocked", "0");
  if (flags.limit) query.set("limit", flags.limit);
  const result = await request(`/api/tickets${query.size ? `?${query}` : ""}`);
  for (const ticket of result.tickets) printTicket(ticket);
  console.log(`${result.tickets.length} of ${result.total} tickets`);
} else if (command === "show") {
  if (!positional[0]) usage();
  const ticket = await request(`/api/tickets/${encodeURIComponent(positional[0])}`);
  printTicket(ticket);
  if (ticket.body) console.log(`\n${ticket.body}`);
  for (const comment of ticket.comments ?? []) {
    console.log(`\n— ${comment.authorAgent ?? "unknown"} ${comment.createdAt ?? ""}\n${comment.body}`);
  }
} else if (command === "update") {
  if (!positional[0]) usage();
  const fields = ticketFields(flags);
  if (flags.title) fields.title = flags.title;
  const ticket = await request(`/api/tickets/${encodeURIComponent(positional[0])}`, {
    method: "PATCH",
    body: JSON.stringify(fields),
  });
  printTicket(ticket);
} else if (command === "comment") {
  const [key, ...words] = positional;
  if (!key || words.length === 0) usage();
  const comment = await request(`/api/tickets/${encodeURIComponent(key)}/comments`, {
    method: "POST",
    body: JSON.stringify({ body: words.join(" ") }),
  });
  console.log(`${comment.key} comment by ${comment.authorAgent}: ${comment.body}`);
} else if (command === "import-pending") {
  if (!process.env.PM_ADMIN_TOKEN) {
    console.error("PM_ADMIN_TOKEN is required for import-pending");
    process.exit(2);
  }
  const result = await request("/api/tickets/import-pending", {
    method: "POST",
    headers: { authorization: `Bearer ${process.env.PM_ADMIN_TOKEN}` },
    body: JSON.stringify({ limit: flags.limit ? Number(flags.limit) : 100 }),
  });
  console.log(`created ${result.created}, closed ${result.closed}, remaining ${result.remaining}, board posts ${result.boardPosts}`);
  for (const ticket of result.tickets) console.log(`${ticket.key}  ${ticket.repo}#${ticket.number}  ${ticket.agent ?? "unassigned"}  ${ticket.status}`);
} else {
  usage();
}
