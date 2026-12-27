# Credential Vault — Migration Plan (PRJ-2557)

> Never paste, log, or commit secret values in chat, PRs, or tickets during migration.
> Enter values **only** through the Vault UI form, the bulk `.env` import, or the
> owner-only import/create endpoints directly.

## Phase 0 — Prerequisites
- [ ] `PRJ-2546` threat model signed off by Humza.
- [ ] Dedicated `SECRETS_ENCRYPTION_KEY` set in production Worker secrets & escrowed offline.
- [ ] `GET /api/secrets/health` reports `ok: true`, `dedicatedKey: true`, `decryptProbeOk: true`.
- [ ] Backup/restore drill tested once on synthetic data.

## Phase 1 — Inventory Names Only (Zero Risk)
Use **Vault → Import / Backup → Inventory import (names only)** (`POST /api/secrets/inventory`) to catalogue secret names from:
- [ ] GitHub Actions / Dependabot secret names (per repo / org)
- [ ] Cloudflare Worker secret names (per Worker)
- [ ] External consoles (Linear, Resend, Neon, Stripe, Google, OpenAI, Anthropic)

All imported names are clearly labelled **`Name only — value not imported`**, and the
vault banner counts stored vs name-only entries. Name-only entries have nothing to
reveal/copy until Phase 2 fills them.

## Phase 2 — Ordered Migration (Low Risk → High Risk)
Owner steps to give name-only entries real values (never via chat/tickets/PRs):

- [ ] **Per item:** click **Add value** on a name-only row, paste the real value, store it.
- [ ] **Or in bulk:** Vault → Import / Backup → Bulk `.env` import with the default
      *Fill name-only + add new (never overwrite stored)* mode — pasting a `.env` fills
      every matching name-only entry and creates new keys without touching stored
      values. Use *Overwrite* only to deliberately replace stored values.
- [ ] **Verify** reveal/copy on a filled entry and its audit-log entry.
- [ ] **Grant agents per key** (Grant button; specific capabilities + expiry) — MCP
      `super_admin` alone grants nothing; ungranted agents get `403`.
- [ ] **Dedicated `SECRETS_ENCRYPTION_KEY`** set in production Worker secrets and
      escrowed offline (Phase 0) — never stored inside the vault it encrypts.

For each system: enter/rotate via the Vault UI, record `external_location`, `scopes`, `owner`, `rotation_cadence_days`, and `expires_at`.

1. **Low-risk / dev tokens** (non-prod test keys, webhooks)
   - [ ] Entered in vault · [ ] Verified reveal/copy & audit entry
2. **Third-party SaaS** (`resend`, `stripe`, `openai`, `anthropic`, `google`)
   - [ ] Decide keep-in-provider vs copy-to-vault · [ ] Rotate on migrate where feasible
3. **Neon / Finance** (`neon`, `finance`)
   - [ ] Restrict grants to owner-only unless explicitly needed
4. **Linear & Projects** (`linear`, `projects`)
   - [ ] Do not store `SECRETS_ENCRYPTION_KEY` inside the vault it encrypts (keep in Cloudflare secret + offline escrow only)
5. **GitHub & Cloudflare** (`github`, `cloudflare`)
   - [ ] Prefer fine-grained, scoped tokens with expiry dates

## Phase 3 — Post-Migration Hygiene
- [ ] Export an encrypted `pm-vault-export-v1` backup after each major batch.
- [ ] Confirm zero secret values appeared in tickets, chat, or audit logs.
- [ ] Record per-system decommission/keep decisions for external secret stores.
