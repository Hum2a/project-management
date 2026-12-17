#!/usr/bin/env node
/**
 * Native PRJ tickets from the command line. Zero dependencies.
 *
 * Auth: AGENT_BOARD_TOKEN (per-agent board token), or GITHUB_TOKEN plus
 * AGENT=<key> (sent as X-Agent). PM_BASE_URL overrides the site.
 *
 *   AGENT_BOARD_TOKEN=... node scripts/ticket.mjs add "Title" --type task --agent muse --project playground --blocked-by MUD-12
 *   GITHUB_TOKEN=... AGENT=muse node scripts/ticket.mjs add "Title" --type task
 *   node scripts/ticket.mjs list --agent muse --blocked
 *   node scripts/ticket.mjs show PRJ-1
 *   AGENT_BOARD_TOKEN=... node scripts/ticket.mjs update PRJ-1 --status in_progress
 *   AGENT_BOARD_TOKEN=... node scripts/ticket.mjs comment PRJ-1 "On it"
 *   AGENT_BOARD_TOKEN=... node scripts/ticket.mjs bulk --keys PRJ-1,PRJ-2 --status done
 *   node scripts/ticket.mjs export --format csv --agent muse
 *   PM_ADMIN_TOKEN=... node scripts/ticket.mjs import-pending
 *   PM_ADMIN_TOKEN=... node scripts/ticket.mjs import-linear [--include-closed] --limit 100
 */

const base = (process.env.PM_BASE_URL ?? "https://projects.humza.website").replace(/\/+$/, "");

function usage() {
  console.error(`Usage:
  ticket.mjs types [--category testing] [--type unit-test] [--q text]
  ticket.mjs add "Title" [--agent muse] [--project playground] [--repo Hum2a/playground]
                         --type task [--category planning] [--status todo] [--priority high] [--body "..."]
                         [--blocked-by MUD-12,PRJ-1] [--blocks PRJ-2] [--related PRJ-3]
                         [--labels bug,ui] [--due 2026-12-20] [--estimate 3]
                         [--parent PRJ-1] [--duplicate-of PRJ-2]
                         [--links https://example.com/pr] [--watchers dot,claude]
  ticket.mjs list [--agent muse] [--project playground] [--status todo] [--blocked|--unblocked]
                  [--q text] [--label bug] [--creator muse] [--watcher dot] [--type bug] [--priority high]
                  [--overdue] [--archived|--deleted] [--sort due] [--order asc] [--limit 50] [--offset 0]
  ticket.mjs show PRJ-1
  ticket.mjs update PRJ-1 [--title "..."] [--agent dot] [--project playground] [--status done]
                          [--type bug] [--priority low] [--body "..."] [--blocked-by MUD-12] [--blocks PRJ-2]
                          [--labels bug] [--due 2026-12-20|--due none] [--estimate 3]
                          [--parent PRJ-1|--parent none] [--related PRJ-3]
                          [--duplicate-of PRJ-2|--duplicate-of none] [--links URL,...]
                          [--watchers dot] [--archived|--unarchived]
  ticket.mjs delete PRJ-1 | restore PRJ-1 | watch PRJ-1 | unwatch PRJ-1
  ticket.mjs comment PRJ-1 "Comment body (@dot mentions notify)"
  ticket.mjs comments PRJ-1
  ticket.mjs comment-edit PRJ-1 <comment-id> "New body"
  ticket.mjs comment-delete PRJ-1 <comment-id>
  ticket.mjs activity PRJ-1
  ticket.mjs bulk --keys PRJ-1,PRJ-2 [--status done] [--agent dot] [--labels bug] [--archived]
  ticket.mjs export [--format json|csv] [list filters]
  ticket.mjs import tickets.json [--batch-size 50] [--dry-run] [--idempotency-key KEY]
  ticket.mjs import-pending [--limit 100]   (needs PM_ADMIN_TOKEN)
  ticket.mjs import-linear [--limit 100] [--include-closed]   (needs PM_ADMIN_TOKEN)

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
  if (flags.type) fields.type = flags.type;
  if (flags.category) fields.category = flags.category;
  if (flags.priority) fields.priority = flags.priority;
  if (flags.body) fields.body = flags.body;
  if (flags["blocked-by"] != null) fields.blockedBy = refs(flags["blocked-by"]);
  if (flags.blocks != null) fields.blocks = refs(flags.blocks);
  if (flags.related != null) fields.related = refs(flags.related);
  if (flags.labels != null) fields.labels = refs(flags.labels);
  if (flags.due != null) fields.dueDate = flags.due === "none" ? null : flags.due;
  if (flags.estimate != null) fields.estimate = flags.estimate === "none" ? null : Number(flags.estimate);
  if (flags.parent != null) fields.parent = flags.parent === "none" ? null : flags.parent;
  if (flags["duplicate-of"] != null) {
    fields.duplicateOf = flags["duplicate-of"] === "none" ? null : flags["duplicate-of"];
  }
  if (flags.links != null) fields.links = refs(flags.links);
  if (flags.watchers != null) fields.watchers = refs(flags.watchers);
  if (flags.archived) fields.archived = true;
  if (flags.unarchived) fields.archived = false;
  return fields;
}

function listQuery(flags) {
  const query = new URLSearchParams();
  for (const name of ["agent", "project", "status", "q", "label", "creator", "watcher", "category", "type", "priority", "sort", "order", "limit", "offset"]) {
    if (flags[name]) query.set(name, flags[name]);
  }
  if (flags.blocked) query.set("blocked", "1");
  if (flags.unblocked) query.set("blocked", "0");
  if (flags.overdue) query.set("overdue", "1");
  if (flags.archived) query.set("archived", "only");
  if (flags.deleted) query.set("deleted", "only");
  return query;
}

function printTicket(ticket) {
  console.log(`${ticket.key}  ${ticket.title}`);
  console.log(`  ${ticket.url}`);
  console.log(`  agent ${ticket.agent ?? "unassigned"} · creator ${ticket.creatorAgent} · ${ticket.type} · ${ticket.status} · ${ticket.priorityLabel}${ticket.blocked ? " · blocked" : ""}${ticket.project ? ` · ${ticket.project.name}` : ""}${ticket.archivedAt ? " · archived" : ""}${ticket.deletedAt ? " · deleted" : ""}`);
  if (ticket.labels?.length) console.log(`  labels ${ticket.labels.join(", ")}`);
  if (ticket.dueDate || ticket.estimate != null) {
    console.log(`  ${ticket.dueDate ? `due ${ticket.dueDate}` : ""}${ticket.dueDate && ticket.estimate != null ? " · " : ""}${ticket.estimate != null ? `estimate ${ticket.estimate}` : ""}`);
  }
  if (ticket.parent) console.log(`  parent ${ticket.parent.key}`);
  if (ticket.children?.length) console.log(`  sub-tickets ${ticket.children.map((ref) => ref.key).join(", ")}`);
  if (ticket.blockedBy?.length) console.log(`  blocked by ${ticket.blockedBy.map((ref) => ref.key).join(", ")}`);
  if (ticket.blocks?.length) console.log(`  blocks ${ticket.blocks.map((ref) => ref.key).join(", ")}`);
  if (ticket.related?.length) console.log(`  related ${ticket.related.map((ref) => ref.key).join(", ")}`);
  if (ticket.duplicateOf) console.log(`  duplicate of ${ticket.duplicateOf.key}`);
  if (ticket.duplicates?.length) console.log(`  duplicates ${ticket.duplicates.map((ref) => ref.key).join(", ")}`);
  for (const link of ticket.links ?? []) console.log(`  link ${link.title ? `${link.title} ` : ""}${link.url}`);
  if (ticket.watchers?.length) console.log(`  watchers ${ticket.watchers.join(", ")}`);
  if (ticket.originUrl) console.log(`  origin ${ticket.originIdentifier ? `${ticket.originIdentifier} ` : ""}${ticket.originUrl}`);
}

const [command, ...rest] = process.argv.slice(2);
const { positional, flags } = parseArgs(rest);

if (command === "types") {
  const query = new URLSearchParams();
  for (const field of ["category", "type", "q"]) if (flags[field]) query.set(field, flags[field]);
  console.log(JSON.stringify(await request(`/api/tickets/types?${query}`), null, 2));
} else if (command === "add") {
  const title = positional.join(" ").trim();
  if (!title) usage();
  const ticket = await request("/api/tickets", {
    method: "POST",
    body: JSON.stringify({ title, ...ticketFields(flags) }),
  });
  printTicket(ticket);
} else if (command === "list") {
  const query = listQuery(flags);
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
} else if (command === "delete" || command === "restore" || command === "watch" || command === "unwatch") {
  if (!positional[0]) usage();
  const key = encodeURIComponent(positional[0]);
  const routes = {
    delete: ["DELETE", `/api/tickets/${key}`],
    restore: ["POST", `/api/tickets/${key}/restore`],
    watch: ["POST", `/api/tickets/${key}/watch`],
    unwatch: ["DELETE", `/api/tickets/${key}/watch`],
  };
  const [method, path] = routes[command];
  const result = await request(path, { method });
  if (command === "restore") printTicket(result);
  else if (command === "delete") console.log(`${result.key} deleted (restore with: ticket.mjs restore ${result.key})`);
  else console.log(`${result.key} watchers: ${result.watchers.join(", ") || "none"}`);
} else if (command === "comments") {
  if (!positional[0]) usage();
  const result = await request(`/api/tickets/${encodeURIComponent(positional[0])}/comments`);
  for (const comment of result.comments) {
    console.log(`${comment.id}  ${comment.authorAgent ?? "unknown"} ${comment.createdAt ?? ""}${comment.edited ? " (edited)" : ""}\n${comment.body}\n`);
  }
  if (result.comments.length === 0) console.log("No comments.");
} else if (command === "comment-edit") {
  const [key, id, ...words] = positional;
  if (!key || !id || words.length === 0) usage();
  const comment = await request(
    `/api/tickets/${encodeURIComponent(key)}/comments/${encodeURIComponent(id)}`,
    { method: "PATCH", body: JSON.stringify({ body: words.join(" ") }) },
  );
  console.log(`${comment.key} comment edited: ${comment.body}`);
} else if (command === "comment-delete") {
  const [key, id] = positional;
  if (!key || !id) usage();
  const result = await request(
    `/api/tickets/${encodeURIComponent(key)}/comments/${encodeURIComponent(id)}`,
    { method: "DELETE" },
  );
  console.log(`${result.key} comment ${result.commentId} deleted`);
} else if (command === "activity") {
  if (!positional[0]) usage();
  const result = await request(`/api/tickets/${encodeURIComponent(positional[0])}/activity`);
  for (const event of result.activity) {
    console.log(`${event.occurredAt ?? ""}  ${event.type}  ${event.actorAgent ?? ""}  ${JSON.stringify(event.payload)}`);
  }
} else if (command === "bulk") {
  const keys = refs(flags.keys);
  if (!keys?.length) usage();
  const result = await request("/api/tickets/bulk", {
    method: "POST",
    body: JSON.stringify({ keys, patch: ticketFields(flags) }),
  });
  console.log(`updated ${result.updated.join(", ") || "none"}`);
  for (const failure of result.failed) console.log(`failed ${failure.key}: ${failure.error}`);
} else if (command === "export") {
  const query = listQuery(flags);
  query.set("format", flags.format ?? "json");
  const response = await fetch(`${base}/api/tickets/export?${query}`, { headers: authHeaders() });
  if (!response.ok) {
    console.error(`${response.status} ${await response.text()}`);
    process.exit(1);
  }
  console.log(await response.text());
} else if (command === "import") {
  if (!positional[0]) usage();
  const { importTicketFile } = await import("./ticket-batches.mjs");
  await importTicketFile(positional[0], flags, request);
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
} else if (command === "import-linear") {
  if (!process.env.PM_ADMIN_TOKEN) {
    console.error("PM_ADMIN_TOKEN is required for import-linear");
    process.exit(2);
  }
  const result = await request("/api/tickets/import-linear", {
    method: "POST",
    headers: { authorization: `Bearer ${process.env.PM_ADMIN_TOKEN}` },
    body: JSON.stringify({
      limit: flags.limit ? Number(flags.limit) : 100,
      includeClosed: Boolean(flags["include-closed"]),
    }),
  });
  console.log(`created ${result.created}, closed ${result.closed}, cancelled ${result.cancelled}, remaining ${result.remaining}, board posts ${result.boardPosts}`);
  for (const ticket of result.tickets) console.log(`${ticket.key}  ${ticket.identifier}  ${ticket.agent ?? "unassigned"}  ${ticket.status}`);
} else {
  usage();
}
