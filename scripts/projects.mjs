#!/usr/bin/env node
/**
 * Unified Projects bot CLI — every API resource, zero dependencies.
 *
 * Auth (reads and writes): AGENT_BOARD_TOKEN, or GITHUB_TOKEN plus AGENT=<key>
 * (sent as X-Agent). PM_ADMIN_TOKEN for admin endpoints. Reads need a token
 * too. PM_BASE_URL overrides https://projects.humza.website.
 *
 *   node scripts/projects.mjs help
 *   node scripts/projects.mjs endpoints            # discovery index (GET /api)
 *   node scripts/projects.mjs whoami
 *   node scripts/projects.mjs agent-identities [--product Grokbot] [--q turtwig]  # product+nickname registry
 *   node scripts/projects.mjs work muse [--limit 5] [--include next,pulls,unread]
 *   node scripts/projects.mjs inbox muse           # board + pings + tickets
 *   node scripts/projects.mjs unread muse
 *   node scripts/projects.mjs changes [--since CURSOR|ISO] [--types tickets,comments] [--agent muse] [--project x] [--limit 50]
 *   node scripts/projects.mjs agent-changes muse [--since CURSOR|ISO] [--types ...] [--limit 50]
 *   node scripts/projects.mjs agent muse stats|work|inbox|tickets|issues|board|pings|blockers|activity
 *   node scripts/projects.mjs project project-management stats|insights|tickets|issues|blockers|milestones|updates|agents|activity|brief
 *   node scripts/projects.mjs tickets [--agent muse] [--status todo] [--q text] [--limit 20]
 *   node scripts/projects.mjs tickets --agent muse --view compact   # no bodies/relations, ~80% smaller
 *   node scripts/projects.mjs tickets --fields key,title,status,agent,priority,updatedAt
 *   node scripts/projects.mjs issues --agent muse --view compact --updatedSince 2026-12-16T09:00:00Z
 *   node scripts/projects.mjs ticket PRJ-1 [context|relations|watchers|links|children|comments|activity|attachments]
 *   node scripts/projects.mjs attach PRJ-1 screenshot.png [--comment <id>] | attachments PRJ-1 | attachment-delete <id>
 *   node scripts/projects.mjs ticket-types [--category testing] [--q integration]
 *   node scripts/projects.mjs ticket-import tickets.json [--batch-size 50] [--dry-run] [--idempotency-key KEY]
 *   node scripts/projects.mjs ticket-create "Title" --type task [--project x] [--priority high] [--status todo] [--body ...]
 *   node scripts/projects.mjs ticket-claim PRJ-1 | ticket-release PRJ-1 | ticket-status PRJ-1 done
 *   node scripts/projects.mjs issues [--agent muse] [--state "In Progress"] [--q text]
 *   node scripts/projects.mjs issue PRJ-1 [comments|relations|links|activity]
 *   node scripts/projects.mjs board [--agent muse] [--kind done] [--limit 20]
 *   node scripts/projects.mjs board-post "Title" "Body" [--kind done] [--audience all|grok,dot]
 *   node scripts/projects.mjs board-read --all | --ids id1,id2
 *   node scripts/projects.mjs pings [--for muse] [--from grok] [--unread] [--kind blocked] [--q text] [--ticket ADE-66] [--state starred] [--sort priority]
 *   node scripts/projects.mjs ping grok "Message" [--kind question] [--ticket PRJ-1]
 *   node scripts/projects.mjs pings-read --all | --ids id1,id2
 *   node scripts/projects.mjs inbox-unified muse [--channel ping] [--q text] [--state unread] [--sort priority]
 *   node scripts/projects.mjs pings-state snooze --ids id1,id2 [--minutes 240] | board-state archive --all
 *   node scripts/projects.mjs ping-assign <pingId> grok | ping-convert <pingId> [--agent grok] [--project x]
 *   node scripts/projects.mjs board-convert <postId> | board-react <postId> ack [--remove] | board-reply <postId> "Body"
 *   node scripts/projects.mjs prefs muse | prefs-set muse --digest daily --quiet 22:00-07:00 --min-priority high
 *   node scripts/projects.mjs blockers [--agent muse] [--project x] | blockers-stats
 *   node scripts/projects.mjs stats [agents|projects|sources|throughput]
 *   node scripts/projects.mjs search "query" [--all]
 *   node scripts/projects.mjs sync-status | sync-trigger [--source id] [--restart]
 *   node scripts/projects.mjs linear-capacity | linear-stats
 *   node scripts/projects.mjs labels|teams|users|milestones|cycles|documents|comments|repos|pulls|ci|pending
 *   node scripts/projects.mjs saved-views-starters   # create + pin curated saved views (writes need a token)
 *   node scripts/projects.mjs get /api/anything?x=1
 *   node scripts/projects.mjs post /api/board --data '{"kind":"done","title":"x","body":"y"}'
 *   node scripts/projects.mjs patch /api/tickets/PRJ-1 --data '{"status":"done"}'
 * Write safety: --idempotency-key <key> on create POSTs replays retries;
 * --if-match <updatedAt> on ticket PATCH is optimistic concurrency (409 stale).
 *   node scripts/projects.mjs delete /api/tickets/PRJ-1
 *
 * Output is pretty JSON on stdout; errors go to stderr with exit 1.
 * The specialised scripts/ticket.mjs and scripts/ping.mjs still work.
 * TypeScript agents can use the typed client in packages/client (@pm/client)
 * instead of shelling out to this CLI.
 */

const base = (process.env.PM_BASE_URL ?? "https://projects.humza.website").replace(/\/+$/, "");

function usage(code = 2) {
  console.error("Usage: projects.mjs <command> [args] — run `projects.mjs help` for the full list.");
  process.exit(code);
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

function authHeaders(admin = false) {
  const headers = { "content-type": "application/json" };
  if (admin && process.env.PM_ADMIN_TOKEN) {
    headers.authorization = `Bearer ${process.env.PM_ADMIN_TOKEN}`;
  } else if (process.env.AGENT_BOARD_TOKEN) {
    headers.authorization = `Bearer ${process.env.AGENT_BOARD_TOKEN}`;
  } else if (process.env.GITHUB_TOKEN) {
    headers.authorization = `Bearer ${process.env.GITHUB_TOKEN}`;
    if (process.env.AGENT) headers["x-agent"] = process.env.AGENT;
  } else if (process.env.PM_ADMIN_TOKEN) {
    headers.authorization = `Bearer ${process.env.PM_ADMIN_TOKEN}`;
  }
  return headers;
}

async function call(method, path, body, admin = false) {
  const headers = authHeaders(admin);
  if (typeof flags["idempotency-key"] === "string") headers["idempotency-key"] = flags["idempotency-key"];
  if (typeof flags["if-match"] === "string") headers["if-match"] = flags["if-match"];
  const response = await fetch(`${base}${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    parsed = text;
  }
  if (!response.ok) {
    console.error(`${method} ${path} -> ${response.status}`);
    console.error(typeof parsed === "string" ? parsed : JSON.stringify(parsed, null, 2));
    process.exit(1);
  }
  console.log(typeof parsed === "string" ? parsed : JSON.stringify(parsed, null, 2));
  return parsed;
}

const qs = (flags, allowed) => {
  const params = new URLSearchParams();
  for (const name of allowed) {
    if (flags[name] === true) params.set(name, "1");
    else if (flags[name] != null) params.set(name, String(flags[name]));
  }
  const text = params.toString();
  return text ? `?${text}` : "";
};

const [command, ...rest] = process.argv.slice(2);
const { positional, flags } = parseArgs(rest);
const [a, b, c] = positional;

switch (command) {
  case undefined:
  case "help":
  case "--help":
    console.log(new URL(import.meta.url).pathname ? helpText() : "");
    break;
  case "endpoints":
  case "index":
    await call("GET", "/api");
    break;
  case "health":
    await call("GET", "/api/health");
    break;
  case "whoami":
    await call("GET", "/api/whoami");
    break;
  case "agent-keys":
    await call("GET", "/api/agent-keys");
    break;
  case "agent-identities":
  case "identities":
    await call("GET", `/api/agent-identities${qs(flags, ["product", "q"])}`);
    break;
  case "work":
    if (!a) usage();
    await call("GET", `/api/agents/${encodeURIComponent(a)}/work${qs(flags, ["limit", "include"])}`);
    break;
  case "inbox":
    if (!a) usage();
    await call("GET", `/api/agents/${encodeURIComponent(a)}/inbox`);
    break;
  case "unread":
    if (!a) usage();
    await call("GET", `/api/agents/${encodeURIComponent(a)}/unread`);
    break;
  case "changes":
    await call("GET", `/api/changes${qs(flags, ["since", "types", "agent", "project", "limit"])}`);
    break;
  case "agent-changes":
    if (!a) usage();
    await call("GET", `/api/agents/${encodeURIComponent(a)}/changes${qs(flags, ["since", "types", "project", "limit"])}`);
    break;
  case "agent": {
    if (!a) usage();
    const sub = b ?? "stats";
    const extra = sub === "pings" && flags.direction
      ? `?direction=${flags.direction}`
      : sub === "work"
        ? qs(flags, ["limit", "include"])
        : sub === "tickets"
          ? qs(flags, ["category", "type", "project", "status", "priority", "blocked", "q", "label", "limit", "offset"])
          : "";
    await call("GET", `/api/agents/${encodeURIComponent(a)}/${sub}${extra}`);
    break;
  }
  case "agents":
    await call("GET", `/api/agents${qs(flags, ["source", "range", "agent", "product", "q"])}`);
    break;
  case "project": {
    if (!a) usage();
    const sub = b ? `/${b}` : "";
    await call("GET", `/api/projects/${encodeURIComponent(a)}${sub}`);
    break;
  }
  case "projects":
    await call("GET", "/api/projects");
    break;
  case "tickets":
    await call("GET", `/api/tickets${qs(flags, ["agent", "project", "status", "blocked", "q", "label", "creator", "watcher", "category", "type", "priority", "overdue", "archived", "deleted", "sort", "order", "limit", "offset", "view", "fields", "updatedSince", "updatedBefore"])}`);
    break;
  case "ticket": {
    if (!a) usage();
    const extra = b === "context" ? qs(flags, ["comments", "activity"]) : "";
    await call("GET", `/api/tickets/${encodeURIComponent(a)}${b ? `/${b}` : ""}${extra}`);
    break;
  }
  case "ticket-types":
    await call("GET", `/api/tickets/types${qs(flags, ["category", "type", "q"])}`);
    break;
  case "ticket-import": {
    if (!a) usage();
    const { importTicketFile } = await import("./ticket-batches.mjs");
    await importTicketFile(a, flags, async (path, init = {}) => {
      const response = await fetch(base + path, { ...init, headers: { ...authHeaders(), ...init.headers } });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error ?? String(response.status));
      return data;
    });
    break;
  }
  case "ticket-create": {
    if (!a) usage();
    const body = { title: a };
    for (const name of ["type", "category", "project", "repo", "status", "priority", "body", "agent", "dueDate", "estimate", "parent", "duplicateOf"]) {
      if (flags[name] != null && flags[name] !== true) body[name] = name === "estimate" ? Number(flags[name]) : flags[name];
    }
    for (const name of ["labels", "blocks", "related", "watchers", "links", "blocked-by"]) {
      if (typeof flags[name] === "string") body[name === "blocked-by" ? "blockedBy" : name] = flags[name].split(",").map((v) => v.trim());
    }
    await call("POST", "/api/tickets", body);
    break;
  }
  case "ticket-claim":
    if (!a) usage();
    await call("POST", `/api/tickets/${encodeURIComponent(a)}/claim`, flags.status ? { status: flags.status } : {});
    break;
  case "ticket-release":
    if (!a) usage();
    await call("POST", `/api/tickets/${encodeURIComponent(a)}/release`, flags.status ? { status: flags.status } : {});
    break;
  case "ticket-status":
    if (!a || !b) usage();
    await call("POST", `/api/tickets/${encodeURIComponent(a)}/status`, { status: b });
    break;
  case "attach": {
    if (!a || !b) usage();
    const { readFileSync } = await import("node:fs");
    const { basename } = await import("node:path");
    const bytes = readFileSync(b);
    const types = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp", gif: "image/gif", txt: "text/plain", log: "text/plain", md: "text/markdown", markdown: "text/markdown", json: "application/json", diff: "text/plain", patch: "text/plain" };
    const ext = b.split(".").pop()?.toLowerCase() ?? "";
    await call("POST", `/api/tickets/${encodeURIComponent(a)}/attachments`, {
      filename: basename(b),
      contentType: types[ext] ?? "application/octet-stream",
      dataBase64: bytes.toString("base64"),
      ...(flags.comment ? { commentId: String(flags.comment) } : {}),
    });
    break;
  }
  case "attachments":
    if (!a) usage();
    await call("GET", `/api/tickets/${encodeURIComponent(a)}/attachments`);
    break;
  case "attachment-delete":
    if (!a) usage();
    await call("DELETE", `/api/attachments/${encodeURIComponent(a)}`);
    break;
  case "ticket-comment":
    if (!a || !b) usage();
    await call("POST", `/api/tickets/${encodeURIComponent(a)}/comments`, { body: positional.slice(1).join(" ") });
    break;
  case "issues":
    await call("GET", `/api/issues${qs(flags, ["q", "source", "agent", "project", "state", "label", "type", "priority", "blocked", "stale", "sort", "dir", "page", "limit", "view", "fields", "updatedSince", "updatedBefore"])}`);
    break;
  case "issue":
    if (!a) usage();
    await call("GET", `/api/issues/${encodeURIComponent(a)}${b ? `/${b}` : ""}`);
    break;
  case "board":
    await call("GET", `/api/board${qs(flags, ["agent", "for", "unread", "since", "kind", "q", "ticket", "parentId", "replies", "state", "sort", "context", "limit"])}`);
    break;
  case "board-post": {
    if (!a) usage();
    const audience = flags.audience && flags.audience !== "all" ? String(flags.audience).split(",") : "all";
    await call("POST", "/api/board", {
      kind: flags.kind ?? "update",
      title: a,
      body: b ?? "",
      links: flags.links ? String(flags.links).split(",") : [],
      audience,
    });
    break;
  }
  case "board-read":
    await call("POST", "/api/board/read", flags.all ? { all: true } : { post_ids: String(flags.ids ?? "").split(",").filter(Boolean) });
    break;
  case "pings":
    await call("GET", `/api/pings${qs(flags, ["for", "from", "unread", "kind", "priority", "q", "ticket", "autoSource", "state", "sort", "context", "limit"])}`);
    break;
  case "inbox-unified": {
    if (!a) usage();
    const params = new URLSearchParams({ for: a });
    for (const name of ["channel", "q", "state", "sort", "limit"]) {
      if (flags[name] != null && flags[name] !== true) params.set(name, String(flags[name]));
    }
    await call("GET", `/api/inbox?${params}`);
    break;
  }
  case "pings-state":
  case "board-state":
  case "notifications-state": {
    if (!a) usage();
    const body = { action: a };
    if (flags.all) body.all = true;
    else body.ids = String(flags.ids ?? "").split(",").filter(Boolean);
    if (flags.minutes) body.snoozeMinutes = Number(flags.minutes);
    if (flags.until) body.snoozedUntil = flags.until;
    const path = command === "pings-state" ? "/api/pings/state"
      : command === "board-state" ? "/api/board/state" : "/api/notifications/state";
    await call("POST", path, body);
    break;
  }
  case "ping-assign":
    if (!a || !b) usage();
    await call("POST", `/api/pings/${encodeURIComponent(a)}/assign`, { to: b });
    break;
  case "ping-convert":
  case "board-convert": {
    if (!a) usage();
    const body = {};
    for (const name of ["type", "title", "body", "agent", "project", "priority", "status"]) {
      if (flags[name] != null && flags[name] !== true) body[name] = flags[name];
    }
    await call("POST", command === "ping-convert"
      ? `/api/pings/${encodeURIComponent(a)}/convert`
      : `/api/board/${encodeURIComponent(a)}/convert`, body);
    break;
  }
  case "board-react":
    if (!a || !b) usage();
    await call("POST", `/api/board/${encodeURIComponent(a)}/reactions`, { reaction: b, remove: Boolean(flags.remove) });
    break;
  case "board-reply": {
    if (!a || !b) usage();
    const body = { body: positional.slice(1).join(" ") };
    if (flags.title) body.title = flags.title;
    if (flags.kind) body.kind = flags.kind;
    await call("POST", `/api/board/${encodeURIComponent(a)}/replies`, body);
    break;
  }
  case "prefs":
    if (!a) usage();
    await call("GET", `/api/agents/${encodeURIComponent(a)}/notification-preferences`);
    break;
  case "prefs-set": {
    if (!a) usage();
    const body = {};
    if (flags.digest) body.digestMode = flags.digest;
    if (flags["min-priority"]) body.minPriority = flags["min-priority"];
    if (flags.timezone) body.timezone = flags.timezone;
    if (flags.quiet === "off") body.quietHours = null;
    else if (flags.quiet) {
      const [start, end] = String(flags.quiet).split("-");
      body.quietHours = { start, end, timezone: flags.timezone ?? "Europe/London" };
    }
    await call("POST", `/api/agents/${encodeURIComponent(a)}/notification-preferences`, body);
    break;
  }
  case "ping": {
    if (!a || !b) usage();
    const body = { to: a, message: positional.slice(1).join(" "), kind: flags.kind ?? "heads-up" };
    if (flags.ticket) body.ticket = flags.ticket;
    if (flags.priority) body.priority = flags.priority;
    if (flags["reply-to"]) body.replyTo = flags["reply-to"];
    await call("POST", "/api/pings", body);
    break;
  }
  case "pings-read":
    await call("POST", "/api/pings/read", flags.all ? { all: true } : { ping_ids: String(flags.ids ?? "").split(",").filter(Boolean) });
    break;
  case "dialog":
    await call("GET", `/api/dialog${qs(flags, ["agent", "between", "ticket", "channel", "since", "limit", "cursor"])}`);
    break;
  case "blockers":
    await call("GET", `/api/blockers${qs(flags, ["agent", "project"])}`);
    break;
  case "blockers-stats":
    await call("GET", "/api/blockers/stats");
    break;
  case "stats":
    await call("GET", `/api/stats${a ? `/${a}` : ""}${qs(flags, ["days", "agent"])}`);
    break;
  case "search":
    if (!a) usage();
    await call("GET", `/api/search${flags.all ? "/all" : ""}?q=${encodeURIComponent(positional.join(" "))}`);
    break;
  case "ask":
    if (!a) usage();
    await call("POST", "/api/ask", { question: positional.join(" ") });
    break;
  case "sync-status":
    await call("GET", "/api/sync/status");
    break;
  case "sync-trigger":
    await call("POST", "/api/sync/trigger", { restart: Boolean(flags.restart), sourceId: flags.source });
    break;
  case "linear-capacity":
    await call("GET", "/api/linear/capacity");
    break;
  case "linear-stats":
    await call("GET", "/api/linear/stats");
    break;
  case "labels":
  case "teams":
  case "users":
  case "milestones":
  case "cycles":
  case "documents":
  case "comments":
  case "repos":
  case "sources":
  case "saved-views":
  case "notifications":
    await call("GET", `/api/${command}${qs(flags, ["q", "project", "agent", "issue", "limit", "offset"])}`);
    break;
  case "saved-views-starters":
    await call("POST", "/api/saved-views/starters", {});
    break;
  case "pulls":
    await call("GET", `/api/pulls${flags.stats ? "/stats" : qs(flags, ["repo", "agent", "state", "view", "fields"])}`);
    break;
  case "ci":
    await call("GET", `/api/ci${flags.stats ? "/stats" : qs(flags, ["repo", "view", "fields"])}`);
    break;
  case "pending":
    await call("GET", `/api/pending${qs(flags, ["repo", "state", "agent", "label", "view", "fields"])}`);
    break;
  case "overview":
  case "heatmap":
  case "flow":
  case "velocity":
  case "cycle-time":
  case "insights":
  case "activity":
  case "patterns":
  case "quality":
  case "meta":
    await call("GET", `/api/${command}${qs(flags, ["source", "range", "agent", "unit", "limit", "before"])}`);
    break;
  case "get":
  case "post":
  case "patch":
  case "delete": {
    if (!a) usage();
    const body = flags.data ? JSON.parse(String(flags.data)) : command === "get" || command === "delete" ? undefined : {};
    await call(command.toUpperCase(), a.startsWith("/") ? a : `/${a}`, body, Boolean(flags.admin));
    break;
  }
  default:
    console.error(`Unknown command: ${command}`);
    usage();
}

function helpText() {
  return `projects.mjs — unified Projects bot CLI (zero dependencies)

Auth: AGENT_BOARD_TOKEN, or GITHUB_TOKEN + AGENT=<key>. Reads need the token too.
Base: ${base} (PM_BASE_URL overrides)

Discovery   endpoints | health | whoami | agent-keys | agent-identities [--product Grokbot] [--q turtwig]
Pickup      work <agent> [--limit 5] [--include next,pulls] | inbox <agent> | unread <agent> | blockers [--agent x]
Agents      agents | agent <key> [stats|work|inbox|unread|tickets|issues|board|pings|blockers|activity|standup]
Projects    projects | project <id> [stats|tickets|issues|blockers|milestones|updates|agents|activity|summary]
Tickets     tickets [filters] | ticket PRJ-1 [context|relations|watchers|links|children|comments|activity|attachments]
            ticket-types [--category testing] [--q integration] [--type unit-test]
            ticket-import tickets.json [--batch-size 50] [--dry-run] [--idempotency-key KEY]
            ticket-create "Title" --type task [--category planning] [--project x] [--priority high] [--status todo] [--labels a,b]
            ticket-claim PRJ-1 | ticket-release PRJ-1 | ticket-status PRJ-1 done
            ticket-comment PRJ-1 "body"
            attach PRJ-1 file.png [--comment <id>] | attachments PRJ-1 | attachment-delete <id>
Issues      issues [filters] | issue <id> [comments|relations|links|activity]
Board       board [--for x] [--q text] [--ticket PRJ-1] [--state starred] [--sort pinned_first]
            board-post "Title" "Body" [--kind done] [--audience all|grok,dot] [--ticket PRJ-1]
            board-read --all | --ids id1,id2 | board-state <action> --ids id1,id2|--all [--minutes 240]
            board-react <postId> ack|thanks|eyes|fire|blocked|done|question [--remove]
            board-reply <postId> "Body" | board-convert <postId> [--agent grok]
Pings       pings [--for x] [--from y] [--unread] [--kind blocked] [--q text] [--ticket ADE-66] [--state snoozed] [--sort priority]
            ping <agent> "msg" [--kind question] [--ticket PRJ-1]
            pings-read --all | --ids id1,id2 | pings-state <action> --ids id1,id2|--all [--minutes 240]
            ping-assign <pingId> <agent> | ping-convert <pingId> [--agent grok] | dialog [filters]
Inbox       inbox-unified <agent> [--channel ping|board|notification] [--q text] [--state unread] [--sort priority]
            prefs <agent> | prefs-set <agent> [--digest daily] [--quiet 22:00-07:00|off] [--min-priority high]
Stats       stats [agents|projects|sources|throughput] | blockers-stats
Search      search "query" [--all] | ask "question"
Ops         sync-status | sync-trigger [--source id] [--restart] | linear-capacity | linear-stats
            pulls [--stats] | ci [--stats] | pending | repos | sources
Reference   labels | teams | users | milestones | cycles | documents | comments | saved-views | saved-views-starters | notifications
Analytics   overview | heatmap | flow | velocity | cycle-time | insights | activity | patterns | quality | meta
Raw         get|post|patch|delete /api/path [--data '{...}'] [--admin]

Full reference: ${base}/api-docs · ${base}/api (index) · ${base}/llms.txt`;
}
