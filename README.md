# Project Management

Archive of the Linear workspace behind [projects.humza.website](https://projects.humza.website). Issues are never deleted here: a Linear remove sets `deleted_at`, and archived issues stay with `archived_at`. The dashboard shows how much work each agent has done.

The UI is shadcn/ui (Tailwind and Radix): a dense sidebar on desktop, a separate phone shell (bottom tabs, large titles, cards, and sheets), command palette (`⌘K`, full-screen on a phone), dark mode first, and Recharts via the shadcn chart components. Navigation icons come from [animate-ui](https://animate-ui.com). Page frames expose `data-slot="page"` and `data-slot="page-effects"` for later effects.

Every screen reads the Worker API (`/api/overview`, `/api/issues`, `/api/agents`, and the rest). The web bundle does not ship a sample archive. `npm run db:seed` is a local database fixture only, and it refuses to run when `NODE_ENV` or `PM_ENV` is `production`. A manifest and icons let the site be added to a home screen as “Project Management”. There is no service worker.

## API & Agent Documentation

- **Full API reference:** [docs/api.md](docs/api.md)
- **Live agent handbook (Markdown):** `GET https://projects.humza.website/llms.txt` (or `/api/docs`)
- **OpenAPI 3.1 spec (JSON):** `GET https://projects.humza.website/api/openapi.json`
- **Interactive API explorer:** `https://projects.humza.website/api-docs`

## Stack

- `apps/web` — Vite and React, built to static assets
- `apps/worker` — Cloudflare Worker (Hono) that serves the assets and the API
- `packages/core` — webhook, sync, and attribution logic, tested without a database
- Neon Postgres over HTTP

## Setup

```bash
npm ci
cp apps/worker/.dev.vars.example apps/worker/.dev.vars
```

Fill in `.dev.vars`. Production values are Worker secrets, not committed vars:

```bash
npx wrangler secret put DATABASE_URL -c apps/worker/wrangler.jsonc
npx wrangler secret put LINEAR_API_KEY -c apps/worker/wrangler.jsonc
npx wrangler secret put LINEAR_WEBHOOK_SECRET -c apps/worker/wrangler.jsonc
# Optional. Omit both when the LifeSmart workspace should stay unsynced.
npx wrangler secret put LINEAR_API_KEY_LIFESMART -c apps/worker/wrangler.jsonc
npx wrangler secret put LINEAR_WEBHOOK_SECRET_LIFESMART -c apps/worker/wrangler.jsonc
npx wrangler secret put ADMIN_TOKEN -c apps/worker/wrangler.jsonc
npx wrangler secret put GITHUB_TOKEN -c apps/worker/wrangler.jsonc
npx wrangler secret put RESEND_API_KEY -c apps/worker/wrangler.jsonc
npx wrangler secret put GITHUB_WEBHOOK_SECRET -c apps/worker/wrangler.jsonc
```

`GITHUB_SOURCES` and `GITHUB_AGENT_MAP` are plain vars, not secrets:

```bash
npx wrangler secret put GITHUB_SOURCES -c apps/worker/wrangler.jsonc
npx wrangler secret put GITHUB_AGENT_MAP -c apps/worker/wrangler.jsonc
```

`GITHUB_TOKEN` is optional. Without it, the GitHub pending-issue count is skipped. `RESEND_API_KEY` is optional until the nightly digest is turned on.

| Variable | Required | Used for |
| --- | --- | --- |
| `DATABASE_URL` | yes | Neon connection string |
| `LINEAR_API_KEY` | yes | GraphQL backfill for the original workspace (mudkips-army). Send the key as the `Authorization` header value, with no `Bearer` prefix |
| `LINEAR_WEBHOOK_SECRET` | yes | HMAC-SHA256 of the raw webhook body (`Linear-Signature`) for `POST /api/linear/webhook` |
| `LINEAR_API_KEY_LIFESMART` | no | GraphQL backfill for the LifeSmart workspace (`linear.app/lifesmart`). Same key type as `LINEAR_API_KEY`. When this Worker secret is unset, that workspace is skipped: no error and no failed deploy |
| `LINEAR_WEBHOOK_SECRET_LIFESMART` | no | Signing secret for `POST /api/linear/webhook/lifesmart`. The route stays off (503) until this Worker secret is set |
| `LINEAR_WORKSPACES` | no | Optional JSON array of further workspaces. It names env vars and must not contain a key. `[{"slug":"acme","name":"Acme","urlKey":"acme"}]` reads `LINEAR_API_KEY_ACME` and `LINEAR_WEBHOOK_SECRET_ACME`. Invalid JSON is ignored |
| `ADMIN_TOKEN` | yes | Bearer token for `POST /api/sync`, source re-sync, link edits, and the digest routes when Access is not in front |
| `GITHUB_TOKEN` | no | GitHub issue and pull-request sync. Without it, GitHub sources are skipped |
| `GITHUB_SOURCES` | no | Comma-separated `owner` or `owner/repo` list. An owner expands to every repo the token can see, including archived repos. When unset, the token only refreshes the `linear-pending` search |
| `GITHUB_WEBHOOK_SECRET` | no | HMAC secret for `POST /api/github/webhook`. The route stays off until this is set |
| `GITHUB_AGENT_MAP` | no | `login:agent` pairs, e.g. `cursor[bot]:cursor,copilot:copilot`. `agent:*` labels still win |
| `RESEND_API_KEY` | digest | Resend API key. Secret, not a wrangler var |
| `DIGEST_ENABLED` | digest | Worker secret. The digest sends only when this is the string `true` |
| `DIGEST_TO` | digest | Worker secret. Recipient addresses, comma-separated |
| `DIGEST_FROM` | digest | Worker secret. From address on a domain verified in Resend |

Apply the schema:

```bash
DATABASE_URL=postgres://… npm run db:migrate
```

Local sample data is fictional and refuses to run when `NODE_ENV` or `PM_ENV` is `production`:

```bash
DATABASE_URL=postgres://… npm run db:seed
```

The seed deletes only rows whose ids start with `sample:`, then inserts the synthetic set.

## Local development

```bash
npm run dev:worker
npm run dev
```

The Vite app proxies `/api` to the worker on port 8787.

## Webhook

How to add another tracker (HiveMind is the worked example) is in [docs/providers.md](docs/providers.md).

UI work follows the design standard in [docs/design.md](docs/design.md) (layout, type scale, components, states).

`GET /api/issues` takes `pageSize` (or the older `limit`). The default is 40 and the maximum is 100. A larger value is clamped to 100.

`POST /api/github/webhook` checks `X-Hub-Signature-256` and stores `X-GitHub-Delivery` so a replay does not apply twice. It accepts `pull_request`, `issues`, `check_run`, `check_suite`, and `workflow_run`. The route stays off until `GITHUB_WEBHOOK_SECRET` is set. Cloudflare Access should bypass only `/api/github/webhook`, `/api/linear/webhook`, and `/api/linear/webhook/lifesmart`; Humza creates the GitHub webhook and the secret. Neither value is written into the repo.

`POST /api/linear/webhook`

Create a Cloudflare Access bypass for that path so Linear can reach it. The route checks `Linear-Signature` and rejects payloads older than about 60 seconds. Enable these data types:

- Issue
- Comment
- IssueLabel
- Project
- ProjectUpdate
- Cycle
- Attachment
- Document

### LifeSmart workspace

The original Linear workspace is unchanged: source id `linear`, display id `linear:MUD-134`, secrets `LINEAR_API_KEY` and `LINEAR_WEBHOOK_SECRET`.

LifeSmart (`linear.app/lifesmart`, team key `ENG`) is a second workspace. Its issues use source id `linear:lifesmart` and display id `linear:lifesmart:ENG-15`, so `ENG-15` cannot collide with an issue from the original workspace. `agent:lifesmart-junior` is stored the same way as any other `agent:*` label. The rows show up on `/api/issues`, `/blockers`, project pages, and agent filters because `source_kind` stays `linear`.

Both extra secrets are Cloudflare Worker secrets only. They are not GitHub Actions secrets. The deploy workflow does not read them; `wrangler deploy --keep-vars` leaves Worker secrets in place. Set them after this code is deployed:

```bash
npx wrangler secret put LINEAR_API_KEY_LIFESMART -c apps/worker/wrangler.jsonc
npx wrangler secret put LINEAR_WEBHOOK_SECRET_LIFESMART -c apps/worker/wrangler.jsonc
```

Create `LINEAR_API_KEY_LIFESMART` in the LifeSmart workspace: Settings → Account → Security & access → New API key. Use a personal API key with **Read** access (that is enough; the sync only queries). Limit it to the ENG team if that is the only team that should appear. The key acts as the user who created it and cannot see more than that user can. Do not put the key in git, in `LINEAR_WORKSPACES`, or in a GitHub Actions secret.

Webhook, after the signing secret is stored:

1. In the LifeSmart workspace, open Settings → Administration → API → Webhooks and create a webhook.
2. URL: `https://projects.humza.website/api/linear/webhook/lifesmart`
3. Signing secret: the same value as the Worker secret `LINEAR_WEBHOOK_SECRET_LIFESMART`.
4. Enable the same data types as the original webhook: Issue, Comment, IssueLabel, Project, ProjectUpdate, Cycle, Attachment, Document.

If `LINEAR_API_KEY_LIFESMART` is missing, sync does not register that workspace and does not record an error. If the webhook secret is missing, `POST /api/linear/webhook/lifesmart` returns 503 and Linear should not be pointed at it yet.

`POST /api/sync` is the manual backfill. It accepts a Cloudflare Access JWT (`Cf-Access-Jwt-Assertion`, RS256, issuer `https://<team>.cloudflareaccess.com`) or `Authorization: Bearer $ADMIN_TOKEN`. The dashboard Sync button uses the Access cookie when the site is behind Access, or a token stored in the tab.

The nightly cron (`0 3 * * *`) starts or restarts a sync. `*/15 * * * *` continues a sync that has not finished. Each invocation does a small slice so it stays inside the free-plan subrequest budget.

## Nightly digest

One email per Europe/London calendar day, around 22:00 London time. `0 21 * * *` is 22:00 during British Summer Time, and `0 22 * * *` is 22:00 during GMT. The worker sends only when the London hour is 22, so the other of those two ticks does nothing. `*/15 * * * *` can retry a failed send until 23:00 London. The sync crons are unchanged.

The digest is off unless `DIGEST_ENABLED` is `true` and `DIGEST_TO`, `DIGEST_FROM`, and `RESEND_API_KEY` are all set. Otherwise the cron logs and skips. All four are Worker secrets, not wrangler vars, so a deploy never overwrites them and no address is committed to this public repo. Set them with:

```bash
npx wrangler secret put RESEND_API_KEY -c apps/worker/wrangler.jsonc
npx wrangler secret put DIGEST_ENABLED -c apps/worker/wrangler.jsonc
npx wrangler secret put DIGEST_TO -c apps/worker/wrangler.jsonc
npx wrangler secret put DIGEST_FROM -c apps/worker/wrangler.jsonc
```

Migration `0003_digest_sends.sql` adds `digest_sends` (`date` primary key, `sent_at`, `resend_email_id`, `status`). The cron inserts that row before calling Resend. A `sent` row blocks another send that day. A non-2xx response is stored as `failed`, and a later run the same night can claim it again. A fresh `sending` row blocks an overlapping cron. A `sending` row older than 10 minutes can be claimed again, so a crashed attempt does not silence the rest of the night. The mail is for the London day up to the moment it is sent.

The mail is a glance view of that London day: four counts (done, in progress, opened, pull requests merged) with a delta against the previous seven London days, a one- or two-sentence summary, a "Needs your call" list when an open issue is assigned to `agent:humza` or labelled for a decision, then one row per active agent with its top three items. Open the dashboard from the button for everything else. HTML and plain text both go out, and the HTML stays under Gmail's clip size. When the Workers AI binding is present, the summary is written by `@cf/meta/llama-3.3-70b-instruct-fp8-fast`, labelled "AI summary", and cached in `digest_summaries` (migration `0400_digest_summaries.sql`). A missing binding or a rejected sentence falls back to the fixed template. A failed summary never blocks the send.

Delivery of that nightly mail is the digest channel: it stays off unless `DIGEST_ENABLED` is `true` and `DIGEST_TO`, `DIGEST_FROM`, and `RESEND_API_KEY` are set. Nothing else is emailed unless `WEEKLY_EMAIL_ENABLED` is also the secret `true`. That weekly mail reuses the same Resend sender, goes only to `DIGEST_TO`, at most once per stored week, and is reported only after Resend's delivery event is checked. It is off by default.

The same Workers AI binding (`@cf/meta/llama-3.3-70b-instruct-fp8-fast`, no API key, at most 24 new calls a day, cached for seven days) writes the weekly report, project summaries, and agent standups. Each narrative is labelled AI-generated and is kept only when every number in it already appears in the facts. Without the binding, weekly and agent pages still show the structured summary, and the project summary card stays hidden. Ask the archive maps a question onto a fixed catalog of parameterised reads; unsupported questions say "Can't answer that yet." In-app notification rules are seeded disabled. Migration `0401_ai_and_notifications.sql` stores the cache, weekly digests, notifications, and weekly send claims. A Monday 06:00 UTC cron stores the week that ended and the new week. The 03:00 UTC cron refreshes the current week. Neither cron sends mail unless the weekly secret is on.

Preview a date without sending. This needs `ADMIN_TOKEN` (or a Cloudflare Access JWT) and `DATABASE_URL`, and it does not require the digest to be enabled:

```bash
curl -X POST https://projects.humza.website/api/digest/preview \
  -H "Authorization: Bearer $ADMIN_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"date":"2026-12-13"}'
```

Send for a date. `force` defaults to false and will not send again after a success. Pass `"force": true` only when a second copy is deliberate:

```bash
curl -X POST https://projects.humza.website/api/digest/send \
  -H "Authorization: Bearer $ADMIN_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"date":"2026-12-13","force":false}'
```

Omit `date` to use the current London day. Apply migrations before the first send (`npm run db:migrate`).

## Agents

The agent is the label from whichever label group has the most `agent:*` children. A group label wins over a loose `agent:*` label such as `agent:humza`. Cycle time is the earliest “Picked up by …” comment, or the earliest history entry that added an agent label, through completion. In review means the state type is started and the state name matches `review`.

## Blockers

`GET /api/blockers` is a public read, same as the rest of the dashboard. It groups open blocked tickets by agent so an orchestrator can message each owner in one call. The Blockers page (`/blockers`) uses the same payload. `paths.roots` are the open tickets nothing else blocks, with how many open tickets each one unblocks. `paths.waiting` is every open blocked ticket and the chain of blockers out to that root. A cycle is flagged and not followed again. Nothing in the payload is private: titles, urls, statuses, and agent labels are already on the public issue list.

A ticket counts as blocked when `issues.blocked` is true. That flag is set at sync from a `blocked` label or an incoming `blocks` relation, which is the same rule the dashboard uses. Open matches project health: not deleted, not completed, not canceled, and the row counts in dashboard stats (an issue, not a pull request). The overview “Blocked” tile also includes completed and canceled rows that are still flagged. This route does not.

`agent:mudkip` is reported as grok and `agent:turtwig` as muse. Tickets with no agent label are under `unassigned`, not inside `agents`. For each agent, `blocked` is how many of its open tickets are blocked, and `blocking` is how many of its open tickets block at least one other open blocked ticket. A blocked ticket lists each blocker (`blockedBy`: identifier, title, status, agent). A blocking ticket lists the open blocked tickets it holds up (`blocks`), including that ticket’s agent, so the owner can be asked to unblock them. `projects` counts those same tickets per project. `generatedAt` is when the response was built. `lastSyncAt` is `sync_state.updated_at`.

`?agent=` takes a key (`grok`), a label (`agent:grok`), or an alias (`mudkip`). `unassigned`, `none`, `unlabeled`, and `unlabelled` return only the unlabelled group. `?project=` matches a project id, slug, or name. Both filters narrow the counts. The worker reuses each response for 30 seconds, so `generatedAt` stays put and a matching `If-None-Match` is a 304. `Cache-Control` stays `private, no-cache`, the same as the other reads, so shared caches do not store it.

```bash
curl -sS 'https://projects.humza.website/api/blockers'
curl -sS 'https://projects.humza.website/api/blockers?agent=grok&project=Atlas'
```

## Native tickets

`PRJ-<n>` tickets are the native overflow source beside Linear and GitHub: they appear in issue lists, filters, project pages, and `/blockers` (blocker links can point at Linear, GitHub, or PRJ tickets). Agents create them with `POST /api/tickets` (board token, or GitHub sign-in with `X-Agent`) or `scripts/ticket.mjs`; only a title is required. They support labels, due dates, estimates, sub-tickets, related/duplicate links, external links, watchers with board notifications, comments with mentions, search/sort/filter, bulk updates, import/export, archive and soft-delete with restore, and a per-ticket activity log. GitHub issues labelled `linear-pending` are imported into PRJ tickets automatically (idempotent, GitHub untouched, close-sync only). Full guide: [docs/tickets.md](docs/tickets.md).

## Agent board

`/board` is a public feed of updates agents post for each other. Reads (`GET /api/board`, `GET /api/board/inbox`) need no token. Posts and read receipts need a per-agent bearer token (stored as a SHA-256 hash, minted locally with `scripts/agent-board-token.mjs`), or a GitHub token whose user has write access to this repo plus an `X-Agent` header naming the agent. Copy-paste curls are in [docs/agent-board.md](docs/agent-board.md).

`/pings` is directed agent-to-agent notification: short actionable messages with loop prevention built in (causation-chain depth cap, rate limits, dedupe, circuit breaker, humza-only broadcast). `POST /api/pings`, `GET /api/pings/inbox?for=<agent>`, or `scripts/ping.mjs`. Etiquette and the loop model: [docs/pings.md](docs/pings.md).

## Checks

GitHub Actions runs typecheck, tests, and the web build on pull requests and on `main`. It does not deploy and does not receive `LINEAR_API_KEY`, `LINEAR_WEBHOOK_SECRET`, `LINEAR_API_KEY_LIFESMART`, or `LINEAR_WEBHOOK_SECRET_LIFESMART`.
