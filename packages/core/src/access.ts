import { asRecord, num, str } from "./json.ts";

const ACCESS_ISSUER = /^https:\/\/[a-z0-9-]+\.cloudflareaccess\.com$/;

export interface AccessCheck {
  ok: boolean;
  email: string | null;
  reason: string;
}

interface AccessKey {
  kid?: string;
  kty?: string;
  alg?: string;
  n?: string;
  e?: string;
  use?: string;
  ext?: boolean;
}

function decodeBase64Url(segment: string): Uint8Array | null {
  try {
    const padded = segment.replace(/-/g, "+").replace(/_/g, "/");
    const pad = padded + "=".repeat((4 - (padded.length % 4)) % 4);
    const binary = atob(pad);
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
    return bytes;
  } catch {
    return null;
  }
}

function decodeJson(segment: string): Record<string, unknown> | null {
  const bytes = decodeBase64Url(segment);
  if (!bytes) return null;
  try {
    return asRecord(JSON.parse(new TextDecoder().decode(bytes)));
  } catch {
    return null;
  }
}

export function timingSafeEqualString(left: string, right: string): boolean {
  const encodedLeft = new TextEncoder().encode(left);
  const encodedRight = new TextEncoder().encode(right);
  if (encodedLeft.length !== encodedRight.length) return false;
  let diff = 0;
  for (let index = 0; index < encodedLeft.length; index += 1) {
    diff |= (encodedLeft[index] ?? 0) ^ (encodedRight[index] ?? 0);
  }
  return diff === 0;
}

export function adminTokenMatches(presented: string | null, expected: string | undefined): boolean {
  if (!presented || !expected) return false;
  return timingSafeEqualString(presented, expected);
}

/**
 * Verify a Cloudflare Access JWT (Cf-Access-Jwt-Assertion).
 * The issuer must be a cloudflareaccess.com host. Certs are loaded from that
 * issuer, so the token's own team signs it. exp is required.
 */
export async function verifyAccessJwt(
  token: string,
  nowMs: number,
  fetchImpl: typeof fetch = fetch,
): Promise<AccessCheck> {
  const parts = token.split(".");
  if (parts.length !== 3) return { ok: false, email: null, reason: "malformed" };
  const [encodedHeader, encodedPayload, encodedSignature] = parts;
  if (!encodedHeader || !encodedPayload || !encodedSignature) {
    return { ok: false, email: null, reason: "malformed" };
  }
  const header = decodeJson(encodedHeader);
  const payload = decodeJson(encodedPayload);
  if (!header || !payload) return { ok: false, email: null, reason: "malformed" };
  if (header.alg !== "RS256") return { ok: false, email: null, reason: "algorithm" };

  const issuer = str(payload.iss);
  if (!issuer || !ACCESS_ISSUER.test(issuer)) return { ok: false, email: null, reason: "issuer" };

  const expires = num(payload.exp);
  if (expires == null || expires * 1000 <= nowMs) return { ok: false, email: null, reason: "expired" };
  const notBefore = num(payload.nbf);
  if (notBefore != null && notBefore * 1000 > nowMs) return { ok: false, email: null, reason: "not-before" };

  const kid = str(header.kid);
  let response: Response;
  try {
    response = await fetchImpl(`${issuer}/cdn-cgi/access/certs`, {
      headers: { accept: "application/json" }, signal: AbortSignal.timeout(5_000),
    });
  } catch {
    return { ok: false, email: null, reason: "certs-unreachable" };
  }
  if (!response.ok) return { ok: false, email: null, reason: "certs-unreachable" };

  let body: unknown;
  try {
    body = await response.json();
  } catch {
    return { ok: false, email: null, reason: "certs-unreachable" };
  }
  const keys = asRecord(body)?.keys;
  if (!Array.isArray(keys)) return { ok: false, email: null, reason: "certs-unreachable" };
  const jwk = keys.map((key) => asRecord(key)).find((key) => key && str(key.kid) === kid && key.kty === "RSA");
  if (!jwk || !kid) return { ok: false, email: null, reason: "unknown-key" };

  const signature = decodeBase64Url(encodedSignature);
  if (!signature) return { ok: false, email: null, reason: "malformed" };
  const signatureBytes = new Uint8Array(signature.byteLength);
  signatureBytes.set(signature);
  const subtle = crypto.subtle as SubtleCrypto & {
    importJWK(key: AccessKey, algorithm: { name: string; hash: string }): Promise<CryptoKey>;
  };
  const publicKey = await subtle.importJWK(
    {
      kty: "RSA",
      n: str(jwk.n) ?? undefined,
      e: str(jwk.e) ?? undefined,
      alg: "RS256",
      ext: true,
    },
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
  );
  const valid = await subtle.verify(
    { name: "RSASSA-PKCS1-v1_5" },
    publicKey,
    signatureBytes,
    new TextEncoder().encode(`${encodedHeader}.${encodedPayload}`),
  );
  if (!valid) return { ok: false, email: null, reason: "signature" };
  return { ok: true, email: str(payload.email), reason: "ok" };
}

export function bearerToken(authorization: string | null): string | null {
  if (!authorization) return null;
  const match = /^Bearer\s+(\S+)\s*$/i.exec(authorization);
  return match?.[1] ?? null;
}
