# Credential Vault — Threat Model & Security Review (PRJ-2546)

> Status: **Draft ready for Humza's sign-off before migrating real keys.**
> Parent epic: PRJ-2545.

## 1. Purpose & Trust Boundary
The Credential Vault concentrates secrets across Projects, Cloudflare, GitHub, Linear, Finance, and third-party providers inside Projects (`Hum2a/project-management`).

- **In scope (vault-managed):** Metadata catalogue (`vault_systems`, `secrets`), envelope-encrypted values (`secret_values`), metadata-only version history (`secret_versions`), explicit per-key agent grants (`secret_grants`), and append-only audit logs (`secret_audit_log`).
- **Master key boundary:** `SECRETS_ENCRYPTION_KEY` (dedicated Cloudflare Worker secret, min 32 chars) never enters Neon, Git, logs, or API responses. `TOKEN_ENCRYPTION_KEY` is accepted only as a temporary fallback; the Health tab warns when the dedicated key is not set.
- **Outside trust boundary:** External provider consoles remain the source of truth for minting/revoking keys. Cloudflare Access + owner session auth guard the web UI.

## 2. Threat Matrix & Mitigations

| Threat | Impact | Mitigation | Ticket |
| --- | --- | --- | --- |
| **DB leak / Neon dump** | Attacker reads `secrets`, `secret_values`, `secret_audit_log` | Values are v3 envelope-encrypted (random 256-bit DEK per secret, wrapped by master KEK via AES-256-GCM). No plaintext in DB or version history. | PRJ-2547 |
| **Ciphertext tampering / row swap** | Attacker swaps ciphertext between accounts/projects/envs | AES-256-GCM AAD binds `account_id`, `secret_id`, `system_slug`, `project_slug`, and `environment`. DEK wrap AAD binds `key_id`, `account_id`, `secret_id`. Any mismatch fails closed. | PRJ-2547 |
| **Cross-account leak** | Tenant A reads Tenant B keys | Composite PKs with `account_id` + PostgreSQL RLS (`account_isolation`) enforced as `pm_app` (no `BYPASSRLS`). | PRJ-2548 |
| **Insider / over-scoped agent** | Agent reads unrelated keys | Owner-only by default. Non-owner MCP/API agents get `403` on metadata and values unless an active, unexpired grant exists in `secret_grants` for that exact key and capability. Revocation is immediate. | PRJ-2551 |
| **Shoulder-surf / clipboard / DOM lingering** | Value exposed in browser | Masked `value_hint` by default; step-up modal before reveal; 30s auto-hide timer clearing state; copy-without-reveal option with best-effort 30s clipboard clear; `Cache-Control: private, no-store, max-age=0`. | PRJ-2550 |
| **XSS / script injection** | Script reads rendered secret | CSP headers + no secret values in list endpoints or DOM when hidden; values never stored in `localStorage`/`sessionStorage`. | PRJ-2549, PRJ-2550 |
| **SSRF** | Attacker probes internal URLs | Vault stores `rotation_url` metadata only (`https://` validated); Worker never fetches user-supplied URLs. | PRJ-2548 |
| **Log / audit leakage** | Plaintext leaked into logs/tickets | Recursive `redactAuditDetail()` strips `value`, `plaintext`, `secret`, `ciphertext`, `iv`, `dek`, `wrappedDek`, `kek`, `token`, `password`, `passphrase`, `salt`. | PRJ-2553 |
| **Backup theft** | Offline dump stolen | `pm-vault-export-v1` encrypts exports with PBKDF2-SHA-256 (600,000 iterations) + random 16-byte salt + AES-256-GCM. Zero plaintext in export JSON. | PRJ-2556 |
| **Brute-force / unusual reveal spike** | High-frequency pulls | Rate limits (`secrets-value`: 30/min, `secrets-export`/`restore`/`rewrap`: 5/min), append-only `denied` logging, and `unusualRevealAlert` flag when >=20 reveals occur in 15 minutes. | PRJ-2553, PRJ-2559 |

## 3. Go / No-Go Criteria Before Migrating Real Keys
- [ ] Dedicated `SECRETS_ENCRYPTION_KEY` (32+ random bytes) set as a Cloudflare Worker secret in production (and escrowed offline by Humza).
- [ ] `GET /api/secrets/health` returns `ok: true`, `dedicatedKey: true`, `decryptProbeOk: true`.
- [ ] Threat model reviewed and signed off by Humza on `PRJ-2545`.
- [ ] Backup export + staging restore drill completed (`docs/vault-backup-recovery.md`).
- [ ] Migration starts with low-risk keys first (`docs/vault-migration-plan.md`).
