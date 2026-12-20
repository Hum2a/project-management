/**
 * AES-256-GCM encryption for agent board tokens at rest.
 *
 * Auth still uses the SHA-256 hash. Ciphertext exists only so the signed-in
 * account owner can copy a token later. The Worker secret is
 * TOKEN_ENCRYPTION_KEY (never AUTH_SECRET, never a wrangler var).
 *
 * Version 1: key = SHA-256("pm-agent-tokens:v1:" + secret), 12-byte IV,
 * ciphertext is base64 of AES-GCM output (includes the auth tag).
 */

export const TOKEN_ENC_VERSION = 1;

const enc = new TextEncoder();
const dec = new TextDecoder();

export function tokenEncryptionConfigured(secret: string | undefined): secret is string {
  return typeof secret === "string" && secret.length >= 32;
}

async function keyFor(secret: string, version: number): Promise<CryptoKey> {
  if (version !== TOKEN_ENC_VERSION) throw new Error("unsupported token encryption version");
  const digest = await crypto.subtle.digest("SHA-256", enc.encode(`pm-agent-tokens:v${version}:${secret}`));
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

export async function encryptBoardToken(
  secret: string,
  plaintext: string,
): Promise<{ ciphertext: string; iv: string; version: number }> {
  if (!tokenEncryptionConfigured(secret)) throw new Error("TOKEN_ENCRYPTION_KEY must be at least 32 characters");
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const cipher = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv },
    await keyFor(secret, TOKEN_ENC_VERSION),
    enc.encode(plaintext),
  );
  return { ciphertext: toBase64(new Uint8Array(cipher)), iv: toBase64(iv), version: TOKEN_ENC_VERSION };
}

export async function decryptBoardToken(
  secret: string,
  ciphertext: string,
  iv: string,
  version: number,
): Promise<string> {
  if (!tokenEncryptionConfigured(secret)) throw new Error("TOKEN_ENCRYPTION_KEY must be at least 32 characters");
  const plain = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: fromBase64(iv) as BufferSource },
    await keyFor(secret, version),
    fromBase64(ciphertext) as BufferSource,
  );
  return dec.decode(plain);
}
