# Security

`projects.humza.website` is a public read-only dashboard. Cloudflare Access was removed on purpose. Do not put a login wall back in front of the site.

## What is public

- The SPA and `GET /api/*` read routes (overview, agents, projects, blockers, flow, activity, issues, search, meta, quality, sync health). `/api/blockers` returns the same ticket titles, urls, statuses, and agent labels the dashboard already shows.
- Responses send `Cache-Control: private, no-cache` and an `ETag`. Shared caches should not store them. A matching `If-None-Match` returns 304.

## What stays protected

- `POST /api/sync`, `GET /api/sync/receipts`, and `POST /api/sync/receipts/:id/replay` require `Authorization: Bearer <ADMIN_TOKEN>` (or a still-valid Access JWT if one is presented). The token is a Worker secret and is not in this repo.
- `POST /api/linear/webhook` requires a valid Linear HMAC signature and a fresh timestamp. The raw body is not logged.

## Rate limits

Limits are enforced in the Worker before database work, per client IP (`CF-Connecting-IP`), in a one-minute window:

| Route | Limit |
| --- | --- |
| `POST /api/linear/webhook` | 120 |
| `POST /api/sync` | 10 |
| Admin receipt routes | 30 |

Over-limit requests get `429`. The counter lives in the isolate, so a burst spread across many isolates can exceed it. That is enough to blunt accidental loops without dropping a normal Linear delivery burst or a dashboard sync.

## Headers

Every response sets:

- `Content-Security-Policy` allowing same-origin assets, plus inline script/style for the theme bootstrap and shadcn styles
- `X-Content-Type-Options: nosniff`
- `Referrer-Policy: strict-origin-when-cross-origin`
- `X-Frame-Options: DENY` and CSP `frame-ancestors 'none'`
- `Permissions-Policy` disabling camera, microphone, geolocation, and payment

## Logging

Each `/api/*` request logs JSON with method, path, status, duration, and `x-request-id` (also a response header). Webhook logs add the delivery id, type, action, and outcome (`applied`, `duplicate`, or `rejected`). Tokens, cookies, webhook bodies, and connection strings are not logged. `publicError` redacts Postgres URLs, Linear API keys, GitHub tokens, and bearer tokens before they are stored or returned.
