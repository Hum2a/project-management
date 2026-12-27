# Credential Vault (PRJ-2545..PRJ-2559)

Projects includes an owner-only-by-default Credential Vault for storing credentials across systems (`cloudflare`, `github`, `linear`, `projects`, `finance`, `google`, `neon`, `resend`, `stripe`, `openai`, `anthropic`, and custom systems).

## Key Guarantees
- **Envelope encryption (v3):** Random 256-bit DEK per secret, wrapped by master KEK (`SECRETS_ENCRYPTION_KEY`), AES-256-GCM with AAD binding `account_id`, `secret_id`, `system_slug`, `project_slug`, and `environment`.
- **Owner-only by default:** The only owner paths are a signed-in owner/admin session and the `ADMIN_TOKEN` break-glass token. MCP agents — including credentials with the `super_admin` capability — are **never** vault owners: they receive `403` on metadata and values unless granted an explicit, active, unexpired per-key grant in `secret_grants` (`read_meta`, `use`, `reveal`, `rotate`, `revoke`).
- **Names-only inventory:** `POST /api/secrets/inventory` imports secret names without values and marks them `name_only`. A `name_only` entry has no value to reveal or copy until the owner fills it (below).
- **Zero plaintext in logs/backups:** Append-only `secret_audit_log` strips sensitive keys recursively; backups use `pm-vault-export-v1` (PBKDF2-SHA-256 + AES-256-GCM).

## Owner steps: giving name-only entries real values

The vault banner shows how many entries are **stored** (real value; reveal/copy works) vs **name-only** (inventory name, no value yet). Never paste a secret value in chat, a ticket, or a PR — only into the Vault UI (or the owner-only import endpoint directly).

1. **One at a time:** on a name-only row, click **Add value**, paste the real value (required), and store it. The entry becomes `stored` and reveal/copy starts working.
2. **In bulk:** Vault → Import / Backup → **Bulk .env import**, paste the `.env` contents and import with the default mode, *Fill name-only + add new (never overwrite stored)* (`POST /api/secrets/import` with `mode: "skip"`). Matching name-only entries are filled, new keys are created, and already-stored values are left untouched. The response reports `created` / `filled` / `updated` / `skipped`. Choose *Overwrite existing values too* (`mode: "overwrite"`) only when you deliberately want to replace stored values.
3. **Verify:** reveal or copy a filled entry and check the audit log records the access.
4. **Grant agents per key:** use **Grant** on a stored entry to give one agent specific capabilities (`use`/`reveal`/`rotate`/`revoke`/`read_meta`) on that key only, with an expiry where possible. No grant = `403`, even for `super_admin` MCP credentials.
5. **Dedicated encryption key (still an owner step):** set a dedicated `SECRETS_ENCRYPTION_KEY` (min 32 chars) in the production Worker secrets and escrow it offline; confirm Vault → Health reports `dedicatedKey: true` and a passing decrypt probe. Never store that key inside the vault it encrypts.

## Related Docs
- [Threat Model & Security Review](vault-threat-model.md)
- [Encrypted Backup & Recovery](vault-backup-recovery.md)
- [Migration Plan](vault-migration-plan.md)
- [Agent API Guide](agent-api-guide.md) (generated from `packages/core/src/api-catalog.ts`)
