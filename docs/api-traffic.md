# API traffic

The **Insights → API traffic** page at `/traffic` and `GET /api/logs` share a read-only credential. The reader can see operational metadata across the entire site, including requests made in every account (route templates, status, timing and agent, never data). Grant it only to trusted operators and agents. Ordinary board, GitHub, admin and account agent tokens, and signed-in sessions, do not grant log access.

## Enable history

1. Use a dedicated Postgres database separate from both application databases. Apply [traffic.sql](../apps/worker/traffic.sql) as the schema owner. The Worker role needs schema usage and SELECT and INSERT on api_requests. The archive migration command does not touch this database.
2. Configure Worker secrets `LOG_DATABASE_URL` for that role and `LOG_READ_TOKEN` with a unique high-entropy random value, for example 32 random bytes encoded as hex. Use the secrets manager or interactive Wrangler secret prompts. For local development use the ignored Worker .dev.vars file. Keep the token out of URLs and frontend environment variables.
3. Deploy the Worker and web build together. Request /api/health and find the returned X-Request-Id on /traffic after refreshing. Rotate LOG_READ_TOKEN to revoke all readers. The dashboard keeps the token in memory only.
4. Monitor database size, query duration, and Worker errors containing api_request_write_failed. No automatic pruning runs. Plan storage and backups accordingly. One insert is attempted per request, including log queries. Statistics scan up to two adjacent 31-day windows. Use view=logs for pagination to skip the aggregation.

## Inspect requests

```sh
curl -fsS -H "Authorization: Bearer $LOG_READ_TOKEN" \
  'https://projects.humza.website/api/logs?view=logs&status=5xx&limit=100'

curl -fsS -H "Authorization: Bearer $LOG_READ_TOKEN" \
  'https://projects.humza.website/api/logs?view=stats&source=verified-agent'
```

The default view includes both items and stats for the last 24 hours. Supply from (inclusive) and to (exclusive) in Unix milliseconds to examine older windows. The maximum span is 31 days per query. Repeat with the returned from, to, same filters and URL-encoded nextCursor as cursor until nextCursor is null. Newest first, with UUID as the tie breaker. Writes are asynchronous. For ongoing ingestion overlap polling windows and deduplicate by id. The rate limit is 30 reads per minute per IP per Worker isolate.

Filters combine with AND. Use id for a request UUID, minMs for a duration threshold, status for a code or class such as 4xx, and exact values for method, route, source, client, agent, country and edge. Routes use templates such as /api/tickets/:key. Unknown paths are grouped. Only verified-agent indicates an agent resolved by the application's credential checks. Other source labels describe request characteristics, including unverified X-Agent claims and webhook targets. Country and edge use Cloudflare metadata when available.

Each stats row describes one group. All grouping fields null means a period total. current_period=false represents the preceding equal window. Other rows set one grouping field, including zero-based bucket (start = from + bucket × step) or slot (ISO weekday and UTC hour). Empty groups are omitted. Times and latencies are milliseconds. Errors count 4xx and 5xx, failures count 5xx, throttled counts 429, unchanged counts 304. Replays count responses marked Idempotency-Replayed true.

## Coverage

The Worker emits a structured event for each handled request to /api, /api/* and /llms.txt, including preflight, rejected and unmatched requests. No sampling is applied in the application. Duration ends at response creation and excludes body transfer. The event excludes bodies, raw URL parameters, headers, IP addresses, cookies and tokens.

Without LOG_DATABASE_URL the Worker only emits console events. With storage enabled it uses waitUntil and retries one failed insert with the same ID. API responses remain available during logging outages. A prolonged database failure or Worker termination can leave gaps. Worker console retention and sampling are independent of this table. Traffic served or blocked before reaching the Worker, scheduled jobs, outbound calls and historical requests before installation are outside this log.
