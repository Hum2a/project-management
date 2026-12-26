# Health checks

`/health` (sidebar System → Health checks, mobile More → System, command
menu, or Settings → Health checks) answers "is literally everything working?"
including the smallest outside integrations.

- **Run all checks** or **Run** on one row. Each check is green / amber / red
  (or "not run"), with latency, checked-at, last-success evidence, a plain
  summary, safe detail and a redacted error.
- Coverage: Worker + static assets, Neon database, RLS isolation, schema,
  API catalog/OpenAPI, sign-in + sessions, token encryption, board tokens,
  MCP, every Linear workspace (live viewer query), GitHub (live rate-limit
  probe), Resend (live domains probe, no mail sent), Google OAuth discovery,
  sync engine, inbound webhooks, reconciliation, cron sync runs + declared
  schedules, daily/weekly email, R2 archive/backups, archive export source,
  Cloudflare bindings, Workers AI, traffic-log database, outbound webhooks,
  per-account connections, sync sources registry, categories, Swarm, My Desk,
  content tables, content pipeline/planning, platform accounts, budgets,
  uploads/library storage, pings/board, search indexes and a full
  configuration inventory.
- Configuration checks report env/binding **names and configured-or-not only**.
  Secret values are never returned, stored in history or logged; errors pass
  through the same redaction as the rest of the API.
- Amber means degraded or not configured (for example the R2 bucket is not
  bound, so the weekly backup is skipped); red means broken or failing.
- Results persist to `health_check_results` (account-scoped, RLS) and the
  page shows recent history. API parity: `GET /api/health-checks`,
  `POST /api/health-checks/run` (`{checkId}` for one), typed client
  `healthChecks.list()` / `healthChecks.run()`, CLI
  `node scripts/projects.mjs health-checks [--run [checkId]]`, and MCP via
  `projects_call_endpoint`.
