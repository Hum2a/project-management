# Credential Vault — Encrypted Backup & Recovery (PRJ-2556)

## Export Format (`pm-vault-export-v1`)
- KDF: `PBKDF2-SHA-256` with `600,000` iterations and a fresh random 16-byte salt.
- Cipher: `AES-256-GCM` with a fresh random 12-byte IV and AAD `pm-vault-export-v1`.
- Contains **zero plaintext** secret values on disk or in transit.
- Passphrase must be at least 12 characters (use a password manager / 4+ random words).

## Creating a Backup
1. Open **Vault → Import / Backup** (owner only), or call `POST /api/secrets/export` with `{ "passphrase": "..." }`.
2. Download the resulting `projects-vault-backup-YYYY-MM-DD.json` file.
3. Store the encrypted bundle in an offline/separate location (not in Git or chat). Keep the passphrase in a separate password manager.

## Restoring / Staging Drill
1. Open **Vault → Import / Backup → Restore from encrypted backup** (or `POST /api/secrets/restore`).
2. Paste the `pm-vault-export-v1` JSON and enter the passphrase.
3. Always run **Dry run** first (`dryRun: true`) to preview `created` / `updated` / `filled` (name-only entries completed) / `skipped` counts without writing.
4. Run Restore (`dryRun: false`). Values are re-encrypted under the active master KEK (`SECRETS_ENCRYPTION_KEY`) with fresh DEKs and AAD bindings.

## Master Key (KEK) Rotation & Escrow
1. Generate a new 32+ byte random key (never commit or paste in chat/tickets).
2. Store the offline escrow copy of `SECRETS_ENCRYPTION_KEY` in Humza's password manager / encrypted recovery medium.
3. Move the current key value into `SECRETS_ENCRYPTION_KEY_PREVIOUS` in Cloudflare Worker secrets.
4. Set the new key in `SECRETS_ENCRYPTION_KEY` and bump `SECRETS_ENCRYPTION_KEY_ID` (e.g. `kek-2027-01`).
5. Call `POST /api/secrets/rewrap` (owner only). All DEKs are re-wrapped under the new KEK **without decrypting secret plaintext**.
6. Verify `GET /api/secrets/health` shows `ok: true` and the new `keyId`.
7. Remove `SECRETS_ENCRYPTION_KEY_PREVIOUS` once verified.
