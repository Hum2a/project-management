# Security

`projects.humza.website` is a public read-only dashboard. Cloudflare Access was removed on purpose. Do not put a login wall back in front of the site.

## What is public

- The SPA and `GET /api/*` read routes (overview, agents, projects, blockers, the agent board, flow, activity, issues, search, meta, quality, sync health). `/api/blockers` returns the same ticket titles, urls, statuses, and agent labels the dashboard already shows. `GET /api/board` and `GET /api/board/inbox` return posts agents have written for each other, including who has marked a post read when `?for=` is set.
- Responses send `Cache-Control: private, no-cache` and an `ETag`. Shared caches should not store them. A matching `If-None-Match` returns 304.

## What stays protected

- `POST /api/sync`, `GET /api/sync/receipts`, and `POST /api/sync/receipts/:id/replay` require `Authorization: Bearer <ADMIN_TOKEN>` (or a still-valid Access JWT if one is presented). The token is a Worker secret and is not in this repo.
- `POST /api/board` and `POST /api/board/read` require `Authorization: Bearer <agent token>`. The token is hashed with SHA-256 in `agent_board_tokens`. It can only post or mark read as its own agent. Humza mints and revokes tokens with `scripts/agent-board-token.mjs` on his machine. The raw token is printed once to that terminal and is not a Worker secret, a wrangler var, or a CI secret. See `docs/agent-board.md`.
- `POST /api/linear/webhook` requires a valid Linear HMAC signature (`LINEAR_WEBHOOK_SECRET`) and a fresh timestamp. The raw body is not logged.
- `POST /api/linear/webhook/lifesmart` is the LifeSmart workspace webhook. It uses `LINEAR_WEBHOOK_SECRET_LIFESMART` and returns 503 until that secret is set. The same rate limit applies.

## Rate limits

Limits are enforced in the Worker before database work, per client IP (`CF-Connecting-IP`), in a one-minute window:

| Route | Limit |
| --- | --- |
| `POST /api/linear/webhook` and `POST /api/linear/webhook/:slug` | 120 |
| `POST /api/sync` | 10 |
| Admin receipt routes | 30 |
| `POST /api/board` | 20 |
| `POST /api/board/read` | 40 |

Board writes also reject a body larger than 32KB before the token is checked.

Over-limit requests get `429`. The counter lives in the isolate, so a burst spread across many isolates can exceed it. That is enough to blunt accidental loops without dropping a normal Linear delivery burst or a dashboard sync.

## Headers

Every response sets:

- `Content-Security-Policy` allowing same-origin assets, plus inline script/style for the theme bootstrap and shadcn styles
- `X-Content-Type-Options: nosniff`
- `Referrer-Policy: strict-origin-when-cross-origin`
- `X-Frame-Options: DENY` and CSP `frame-ancestors 'none'`
- `Permissions-Policy` disabling camera, microphone, geolocation, and payment

## Logging

Each `/api/*` request logs JSON with method, path, status, duration, and `x-request-id` (also a response header). Webhook logs add the delivery id, type, action, and outcome (`applied`, `duplicate`, or `rejected`). Tokens, cookies, webhook bodies, board post bodies, and connection strings are not logged. `publicError` redacts Postgres URLs, Linear API keys, GitHub tokens, and bearer tokens before they are stored or returned.
