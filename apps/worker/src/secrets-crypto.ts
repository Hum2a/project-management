/**
 * Envelope Encryption (AES-256-GCM) for the Credential Vault (PRJ-2547, PRJ-2556, PRJ-2559).
 *
 * v3 Envelope format:
 * - Each secret value gets a fresh random 256-bit DEK.
 * - Value ciphertext is AES-256-GCM(DEK, iv, plaintext, AAD=valueAad(accountId, secretId, system, project, env)).
 * - DEK is wrapped with the master KEK via AES-256-GCM(KEK, dekIv, rawDek, AAD=dekAad(keyId, accountId, secretId)).
 * - Rotating the master KEK re-wraps only the DEK (never decrypts the secret plaintext!).
 * - Tampered ciphertext or swapped AAD (account/secret/system/project/env) fails closed.
 *
 * Also provides PBKDF2-SHA-256 + AES-256-GCM encrypted backup export/restore (pm-vault-export-v1).
 */
import { VAULT_EXPORT_FORMAT, type VaultExportBundle } from "@pm/core";
import type { Env } from "./env.ts";

export const SECRET_ENC_VERSION = 3;
export const SECRET_AAD_VERSION = 3;
export const VAULT_EXPORT_ITERATIONS = 600_000;

const enc = new TextEncoder();
const dec = new TextDecoder();

export interface SecretAadContext {
  accountId: string;
  secretId: string;
  systemSlug: string;
  projectSlug: string | null;
  environment: string;
}

export interface EncryptedEnvelope {
  ciphertext: string;
  iv: string;
  wrappedDek: string;
  dekIv: string;
  aadVersion: number;
  keyId: string;
  encVersion: number;
}

export function secretsEncryptionConfigured(env: Env): boolean {
  const key = env.SECRETS_ENCRYPTION_KEY ?? env.TOKEN_ENCRYPTION_KEY;
  return typeof key === "string" && key.length >= 32;
}

export function usingDedicatedSecretsKey(env: Env): boolean {
  return typeof env.SECRETS_ENCRYPTION_KEY === "string" && env.SECRETS_ENCRYPTION_KEY.length >= 32;
}

export function activeKeyId(env: Env): string {
  return env.SECRETS_ENCRYPTION_KEY_ID?.trim() || "primary";
}

function activeKeyMaterial(env: Env): { keyId: string; secret: string } {
  const secret = env.SECRETS_ENCRYPTION_KEY ?? env.TOKEN_ENCRYPTION_KEY;
  if (typeof secret !== "string" || secret.length < 32) {
    throw new Error("SECRETS_ENCRYPTION_KEY or TOKEN_ENCRYPTION_KEY (min 32 chars) is required");
  }
  return { keyId: activeKeyId(env), secret };
}

function candidateSecrets(env: Env): string[] {
  const { secret: primary } = activeKeyMaterial(env);
  const out = [primary];
  if (typeof env.SECRETS_ENCRYPTION_KEY_PREVIOUS === "string" && env.SECRETS_ENCRYPTION_KEY_PREVIOUS.length >= 32) {
    out.push(env.SECRETS_ENCRYPTION_KEY_PREVIOUS);
  }
  return out;
}

async function deriveKek(secret: string, keyId: string, version: number): Promise<CryptoKey> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    enc.encode(`pm-secrets-vault:v${version}:${keyId}:${secret}`),
  );
  return crypto.subtle.importKey("raw", digest, "AES-GCM", false, ["encrypt", "decrypt"]);
}

function buildValueAad(ctx: SecretAadContext): BufferSource {
  return enc.encode(
    `v3|${ctx.accountId}|${ctx.secretId}|${ctx.systemSlug}|${ctx.projectSlug ?? ""}|${ctx.environment}`,
  ) as BufferSource;
}

function buildDekAad(keyId: string, accountId: string, secretId: string): BufferSource {
  return enc.encode(`v3-dek|${keyId}|${accountId}|${secretId}`) as BufferSource;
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

export async function encryptSecretValue(
  env: Env,
  plaintext: string,
  aadContext: SecretAadContext,
): Promise<EncryptedEnvelope> {
  const { keyId, secret } = activeKeyMaterial(env);

  // 1. Fresh random 256-bit DEK per secret/rotation.
  const rawDek = crypto.getRandomValues(new Uint8Array(32));
  const dek = await crypto.subtle.importKey("raw", rawDek, "AES-GCM", false, ["encrypt"]);

  // 2. Encrypt plaintext with DEK and AAD binding account/secret/system/project/env.
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const cipher = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv, additionalData: buildValueAad(aadContext) },
    dek,
    enc.encode(plaintext),
  );

  // 3. Wrap DEK with master KEK and AAD binding keyId/account/secret.
  const dekIv = crypto.getRandomValues(new Uint8Array(12));
  const kek = await deriveKek(secret, keyId, SECRET_ENC_VERSION);
  const wrapped = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv: dekIv, additionalData: buildDekAad(keyId, aadContext.accountId, aadContext.secretId) },
    kek,
    rawDek,
  );

  return {
    ciphertext: toBase64(new Uint8Array(cipher)),
    iv: toBase64(iv),
    wrappedDek: toBase64(new Uint8Array(wrapped)),
    dekIv: toBase64(dekIv),
    aadVersion: SECRET_AAD_VERSION,
    keyId,
    encVersion: SECRET_ENC_VERSION,
  };
}

export async function decryptSecretValue(
  env: Env,
  row: {
    ciphertext: string;
    iv: string;
    wrappedDek?: string | null;
    dekIv?: string | null;
    aadVersion?: number | null;
    keyId: string;
    encVersion: number;
  },
  aadContext: SecretAadContext,
): Promise<string> {
  const candidates = candidateSecrets(env);
  const ivBytes = fromBase64(row.iv) as BufferSource;
  const ctBytes = fromBase64(row.ciphertext) as BufferSource;

  // Legacy v2 fallback (direct KEK encryption without wrapped DEK).
  if (row.encVersion < 3 || !row.wrappedDek || !row.dekIv) {
    let lastError: unknown = new Error("Unable to decrypt secret");
    for (const candidate of candidates) {
      try {
        const key = await deriveKek(candidate, row.keyId, row.encVersion);
        const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: ivBytes }, key, ctBytes);
        return dec.decode(plain);
      } catch (error) {
        lastError = error;
      }
    }
    throw lastError;
  }

  // v3 envelope decryption: unwrap DEK with KEK, then decrypt value with DEK + AAD.
  const dekIvBytes = fromBase64(row.dekIv) as BufferSource;
  const wrappedDekBytes = fromBase64(row.wrappedDek) as BufferSource;
  const dekAad = buildDekAad(row.keyId, aadContext.accountId, aadContext.secretId);

  let rawDek: ArrayBuffer | null = null;
  let lastError: unknown = new Error("Unable to unwrap DEK");
  for (const candidate of candidates) {
    try {
      const kek = await deriveKek(candidate, row.keyId, row.encVersion);
      rawDek = await crypto.subtle.decrypt(
        { name: "AES-GCM", iv: dekIvBytes, additionalData: dekAad },
        kek,
        wrappedDekBytes,
      );
      break;
    } catch (error) {
      lastError = error;
    }
  }
  if (!rawDek) throw lastError;

  const dek = await crypto.subtle.importKey("raw", rawDek, "AES-GCM", false, ["decrypt"]);
  const plain = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: ivBytes, additionalData: buildValueAad(aadContext) },
    dek,
    ctBytes,
  );
  return dec.decode(plain);
}

/**
 * Re-wrap a secret's DEK under the active master KEK WITHOUT decrypting the secret plaintext.
 */
export async function rewrapSecretDek(
  env: Env,
  row: {
    wrappedDek: string;
    dekIv: string;
    keyId: string;
    encVersion: number;
  },
  accountId: string,
  secretId: string,
): Promise<{ wrappedDek: string; dekIv: string; keyId: string; encVersion: number }> {
  const { keyId: newKeyId, secret: newSecret } = activeKeyMaterial(env);
  const candidates = candidateSecrets(env);
  const dekIvBytes = fromBase64(row.dekIv) as BufferSource;
  const wrappedDekBytes = fromBase64(row.wrappedDek) as BufferSource;
  const oldAad = buildDekAad(row.keyId, accountId, secretId);

  let rawDek: ArrayBuffer | null = null;
  let lastError: unknown = new Error("Unable to unwrap DEK for re-wrap");
  for (const candidate of candidates) {
    try {
      const kek = await deriveKek(candidate, row.keyId, row.encVersion);
      rawDek = await crypto.subtle.decrypt(
        { name: "AES-GCM", iv: dekIvBytes, additionalData: oldAad },
        kek,
        wrappedDekBytes,
      );
      break;
    } catch (error) {
      lastError = error;
    }
  }
  if (!rawDek) throw lastError;

  const newDekIv = crypto.getRandomValues(new Uint8Array(12));
  const newKek = await deriveKek(newSecret, newKeyId, SECRET_ENC_VERSION);
  const newWrapped = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv: newDekIv, additionalData: buildDekAad(newKeyId, accountId, secretId) },
    newKek,
    rawDek,
  );
  return {
    wrappedDek: toBase64(new Uint8Array(newWrapped)),
    dekIv: toBase64(newDekIv),
    keyId: newKeyId,
    encVersion: SECRET_ENC_VERSION,
  };
}

/**
 * Derive an export AES-256-GCM key from a user passphrase using PBKDF2-SHA-256.
 */
async function deriveExportKey(passphrase: string, salt: Uint8Array, iterations: number): Promise<CryptoKey> {
  const keyMaterial = await crypto.subtle.importKey(
    "raw",
    enc.encode(passphrase),
    "PBKDF2",
    false,
    ["deriveKey"],
  );
  return crypto.subtle.deriveKey(
    {
      name: "PBKDF2",
      salt: salt as BufferSource,
      iterations,
      hash: "SHA-256",
    },
    keyMaterial,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}

export async function encryptVaultExport(
  passphrase: string,
  entries: unknown[],
  iterations: number = VAULT_EXPORT_ITERATIONS,
): Promise<VaultExportBundle> {
  if (passphrase.length < 12) {
    throw new Error("Export passphrase must be at least 12 characters");
  }
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveExportKey(passphrase, salt, iterations);
  const payload = JSON.stringify({ format: VAULT_EXPORT_FORMAT, entries });
  const cipher = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv, additionalData: enc.encode(VAULT_EXPORT_FORMAT) as BufferSource },
    key,
    enc.encode(payload),
  );
  return {
    format: VAULT_EXPORT_FORMAT,
    createdAt: new Date().toISOString(),
    entryCount: entries.length,
    kdf: "PBKDF2-SHA-256",
    iterations,
    salt: toBase64(salt),
    cipher: "AES-256-GCM",
    iv: toBase64(iv),
    ciphertext: toBase64(new Uint8Array(cipher)),
  };
}

export async function decryptVaultExport(
  passphrase: string,
  bundle: VaultExportBundle,
): Promise<unknown[]> {
  const salt = fromBase64(bundle.salt);
  const iv = fromBase64(bundle.iv) as BufferSource;
  const ct = fromBase64(bundle.ciphertext) as BufferSource;
  const key = await deriveExportKey(passphrase, salt, bundle.iterations);
  const plain = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv, additionalData: enc.encode(VAULT_EXPORT_FORMAT) as BufferSource },
    key,
    ct,
  );
  const parsed = JSON.parse(dec.decode(plain)) as { format?: string; entries?: unknown[] };
  if (parsed.format !== VAULT_EXPORT_FORMAT || !Array.isArray(parsed.entries)) {
    throw new Error("Invalid decrypted vault export payload");
  }
  return parsed.entries;
}

/**
 * Synthetic in-memory encrypt/decrypt probe for vault health checks (never touches real keys).
 */
export async function runVaultCryptoProbe(env: Env): Promise<{ ok: boolean; error?: string }> {
  if (!secretsEncryptionConfigured(env)) {
    return { ok: false, error: "encryption key not configured" };
  }
  try {
    const probeCtx: SecretAadContext = {
      accountId: "00000000-0000-4000-8000-000000000000",
      secretId: "__health_probe__",
      systemSlug: "projects",
      projectSlug: null,
      environment: "shared",
    };
    const synthetic = "pm-vault-probe-synthetic-value";
    const envelope = await encryptSecretValue(env, synthetic, probeCtx);
    const roundTripped = await decryptSecretValue(env, envelope, probeCtx);
    return { ok: roundTripped === synthetic };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : "probe failed" };
  }
}

export async function hashClientIp(request: Request): Promise<string | null> {
  const raw = request.headers.get("cf-connecting-ip")
    ?? request.headers.get("x-forwarded-for")?.split(",")[0]?.trim()
    ?? null;
  if (!raw) return null;
  const digest = await crypto.subtle.digest("SHA-256", enc.encode(`pm-secret-ip:${raw}`));
  return Array.from(new Uint8Array(digest))
    .slice(0, 8)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}
