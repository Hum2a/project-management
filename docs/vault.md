# Credential Vault (PRJ-2545..PRJ-2559)

Projects includes an owner-only-by-default Credential Vault for storing credentials across systems (`cloudflare`, `github`, `linear`, `projects`, `finance`, `google`, `neon`, `resend`, `stripe`, `openai`, `anthropic`, and custom systems).

## Key Guarantees
- **Envelope encryption (v3):** Random 256-bit DEK per secret, wrapped by master KEK (`SECRETS_ENCRYPTION_KEY`), AES-256-GCM with AAD binding `account_id`, `secret_id`, `system_slug`, `project_slug`, and `environment`.
- **Owner-only by default:** Non-owner agents receive `403` on metadata and values unless granted an explicit, active, unexpired grant in `secret_grants` (`read_meta`, `use`, `reveal`, `rotate`, `revoke`).
- **Names-only inventory:** `POST /api/secrets/inventory` imports secret names without values and marks them `name_only`.
- **Zero plaintext in logs/backups:** Append-only `secret_audit_log` strips sensitive keys recursively; backups use `pm-vault-export-v1` (PBKDF2-SHA-256 + AES-256-GCM).

## Related Docs
- [Threat Model & Security Review](vault-threat-model.md)
- [Encrypted Backup & Recovery](vault-backup-recovery.md)
- [Migration Plan](vault-migration-plan.md)
- [Agent API Guide](agent-api-guide.md) (generated from `packages/core/src/api-catalog.ts`)
