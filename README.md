# Project Management

Archive of the Linear workspace behind [projects.humza.website](https://projects.humza.website). Issues are never deleted here: a Linear remove sets `deleted_at`, and archived issues stay with `archived_at`. The dashboard shows how much work each agent has done.

The UI is shadcn/ui (Tailwind and Radix): dense sidebar, command palette (`⌘K`), dark mode first, and Recharts via the shadcn chart components. Navigation icons come from [animate-ui](https://animate-ui.com). Page frames expose `data-slot="page"` and `data-slot="page-effects"` for later effects.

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
npx wrangler secret put ADMIN_TOKEN -c apps/worker/wrangler.jsonc
npx wrangler secret put GITHUB_TOKEN -c apps/worker/wrangler.jsonc
```

`GITHUB_TOKEN` is optional. Without it, the GitHub pending-issue count is skipped.

| Variable | Required | Used for |
| --- | --- | --- |
| `DATABASE_URL` | yes | Neon connection string |
| `LINEAR_API_KEY` | yes | GraphQL backfill. Send the key as the `Authorization` header value |
| `LINEAR_WEBHOOK_SECRET` | yes | HMAC-SHA256 of the raw webhook body (`Linear-Signature`) |
| `ADMIN_TOKEN` | yes | Bearer token for `POST /api/sync` when Access is not in front |
| `GITHUB_TOKEN` | no | Count `linear-pending` issues and is unused when absent |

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

`POST /api/sync` is the manual backfill. It accepts a Cloudflare Access JWT (`Cf-Access-Jwt-Assertion`, RS256, issuer `https://<team>.cloudflareaccess.com`) or `Authorization: Bearer $ADMIN_TOKEN`. The dashboard Sync button uses the Access cookie when the site is behind Access, or a token stored in the tab.

The nightly cron (`0 3 * * *`) starts or restarts a sync. `*/15 * * * *` continues a sync that has not finished. Each invocation does a small slice so it stays inside the free-plan subrequest budget.

## Agents

The agent is the label from whichever label group has the most `agent:*` children. A group label wins over a loose `agent:*` label such as `agent:humza`. Cycle time is the earliest “Picked up by …” comment, or the earliest history entry that added an agent label, through completion. In review means the state type is started and the state name matches `review`.

## Checks

GitHub Actions runs typecheck, tests, and the web build on pull requests and on `main`. It does not deploy and does not receive `LINEAR_API_KEY` or `LINEAR_WEBHOOK_SECRET`.
