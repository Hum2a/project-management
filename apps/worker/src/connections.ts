/**
 * Per-account Linear/GitHub connections (PRJ-770).
 *
 * Credentials are write-only: encrypted at rest with AES-GCM under a key
 * derived from the Worker's AUTH_SECRET, never returned by any endpoint,
 * and only decrypted inside the scheduled sync for that account's scope.
 */
import type { Sql } from "./db.ts";

export type ConnectionProvider = "linear" | "github";

export interface AccountConnection {
  provider: ConnectionProvider;
  label: string | null;
  config: Record<string, unknown>;
  createdBy: string | null;
  createdAt: string;
  lastSyncAt: string | null;
  lastError: string | null;
}

const enc = new TextEncoder();
const dec = new TextDecoder();

async function keyFor(secret: string): Promise<CryptoKey> {
  const digest = await crypto.subtle.digest("SHA-256", enc.encode(`pm-connections:${secret}`));
  return crypto.subtle.importKey("raw", digest, "AES-GCM", false, ["encrypt", "decrypt"]);
}

function toBase64(bytes: Uint8Array): string {
  let out = "";
  for (const byte of bytes) out += String.fromCharCode(byte);
  return btoa(out);
}

function fromBase64(value: string): Uint8Array {
  const binary = atob(value);
  return Uint8Array.from(binary, (ch) => ch.charCodeAt(0));
}

export async function encryptCredential(secret: string, plaintext: string): Promise<{ ciphertext: string; iv: string }> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const cipher = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await keyFor(secret), enc.encode(plaintext));
  return { ciphertext: toBase64(new Uint8Array(cipher)), iv: toBase64(iv) };
}

export async function decryptCredential(secret: string, ciphertext: string, iv: string): Promise<string> {
  const plain = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: fromBase64(iv) as BufferSource },
    await keyFor(secret),
    fromBase64(ciphertext) as BufferSource,
  );
  return dec.decode(plain);
}

export async function listConnections(sql: Sql): Promise<AccountConnection[]> {
  const rows = await sql`
    SELECT provider, label, config, created_by, created_at, last_sync_at, last_error
    FROM account_connections ORDER BY provider`;
  return rows.map((row) => ({
    provider: String(row.provider) as ConnectionProvider,
    label: row.label == null ? null : String(row.label),
    config: (row.config ?? {}) as Record<string, unknown>,
    createdBy: row.created_by == null ? null : String(row.created_by),
    createdAt: new Date(row.created_at as string).toISOString(),
    lastSyncAt: row.last_sync_at ? new Date(row.last_sync_at as string).toISOString() : null,
    lastError: row.last_error == null ? null : String(row.last_error),
  }));
}

export async function upsertConnection(
  sql: Sql,
  accountId: string,
  provider: ConnectionProvider,
  input: { label: string | null; config: Record<string, unknown>; ciphertext: string; iv: string; createdBy: string },
): Promise<void> {
  await sql`
    INSERT INTO account_connections (account_id, provider, label, config, secret_ciphertext, secret_iv, created_by)
    VALUES (${accountId}, ${provider}, ${input.label}, ${JSON.stringify(input.config)}::jsonb, ${input.ciphertext}, ${input.iv}, ${input.createdBy})
    ON CONFLICT (account_id, provider) DO UPDATE SET
      label = EXCLUDED.label, config = EXCLUDED.config,
      secret_ciphertext = EXCLUDED.secret_ciphertext, secret_iv = EXCLUDED.secret_iv,
      created_by = EXCLUDED.created_by, last_error = NULL`;
}

export async function deleteConnection(sql: Sql, provider: ConnectionProvider): Promise<boolean> {
  const rows = await sql`DELETE FROM account_connections WHERE provider = ${provider} RETURNING provider`;
  return rows.length > 0;
}
