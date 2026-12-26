import { describe, expect, it } from "vitest";
import {
  DEFAULT_VAULT_SYSTEMS,
  VAULT_EXPORT_FORMAT,
  computeRotationStatus,
  grantAllows,
  isVaultExportBundle,
  normalizeAgentKey,
  normalizeSecretKey,
  normalizeSystemSlug,
  parseEnvBulkInput,
  parseGrantCreate,
  parseSecretCreate,
  parseSecretInventoryInput,
  parseSecretListQuery,
  parseSecretPatch,
  parseVaultSystemInput,
  redactAuditDetail,
  secretValueHint,
} from "../src/secrets.ts";

describe("Credential Vault core helpers", () => {
  it("normalizes valid keys and rejects bad input", () => {
    expect(normalizeSecretKey("STRIPE_LIVE_KEY")).toBe("STRIPE_LIVE_KEY");
    expect(normalizeSecretKey("cloudflare/prod/token")).toBe("cloudflare/prod/token");
    expect(normalizeSecretKey("  MY.KEY-1  ")).toBe("MY.KEY-1");
    expect(normalizeSecretKey("")).toBeNull();
    expect(normalizeSecretKey("-leading-dash")).toBeNull();
    expect(normalizeSecretKey("bad key with spaces")).toBeNull();
    expect(normalizeSecretKey("a".repeat(121))).toBeNull();
  });

  it("normalizes system slugs and agent keys", () => {
    expect(normalizeSystemSlug("CloudFlare")).toBe("cloudflare");
    expect(normalizeSystemSlug("My Custom System!")).toBe("my-custom-system");
    expect(normalizeSystemSlug("")).toBe("other");
    expect(normalizeAgentKey("  Grok ")).toBe("grok");
    expect(normalizeAgentKey("bad agent!")).toBeNull();
  });

  it("seeds default vault systems including core platforms", () => {
    const slugs = DEFAULT_VAULT_SYSTEMS.map((s) => s.slug);
    for (const required of ["cloudflare", "github", "linear", "projects", "finance", "google", "neon"]) {
      expect(slugs).toContain(required);
    }
  });

  it("produces redacted value hints that never leak full secret values", () => {
    expect(secretValueHint("")).toBe("empty");
    expect(secretValueHint("short123")).toBe("•••• (8 chars)");
    expect(secretValueHint("sk_live_1234567890abcdef")).toBe("••••cdef (24 chars)");
    expect(secretValueHint("line1\nline2")).toContain("2 lines");
    expect(secretValueHint("sk_live_1234567890abcdef")).not.toContain("sk_live");
  });

  it("validates secret create including name_only inventory entries", () => {
    const created = parseSecretCreate({
      key: "CF_TOKEN",
      value: "super-secret-value-12345",
      systemSlug: "cloudflare",
      environment: "production",
      scopes: ["workers:write", "workers:write", "r2:read"],
      rotationCadenceDays: 90,
    });
    expect(created.ok).toBe(true);
    if (created.ok) {
      expect(created.value.systemSlug).toBe("cloudflare");
      expect(created.value.scopes).toEqual(["workers:write", "r2:read"]);
      expect(created.value.rotationCadenceDays).toBe(90);
      expect(created.value.valueStatus).toBe("stored");
    }

    const nameOnly = parseSecretCreate({
      key: "GH_ACTION_SECRET",
      valueStatus: "name_only",
      systemSlug: "github",
    });
    expect(nameOnly.ok).toBe(true);
    if (nameOnly.ok) {
      expect(nameOnly.value.valueStatus).toBe("name_only");
      expect(nameOnly.value.value).toBe("");
    }
  });

  it("validates patch requires at least one editable field", () => {
    expect(parseSecretPatch({}).ok).toBe(false);
    const patched = parseSecretPatch({ description: "Updated note", system: "linear" });
    expect(patched.ok).toBe(true);
    if (patched.ok) {
      expect(patched.value.systemSlug).toBe("linear");
      expect(patched.value.description).toBe("Updated note");
    }
  });

  it("validates per-key grant payloads and enforces capability/expiry/revocation", () => {
    const parsed = parseGrantCreate({
      agentKey: "grok",
      capabilities: ["use", "reveal", "use"],
      note: "Needed for deploy",
    });
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.value.capabilities).toEqual(["use", "reveal"]);
    }
    expect(parseGrantCreate({ agentKey: "grok", capabilities: ["invalid"] }).ok).toBe(false);

    const now = Date.parse("2026-12-26T00:00:00Z");
    const active = { capabilities: ["use"], expiresAt: "2027-01-01T00:00:00Z", revokedAt: null };
    expect(grantAllows(active, "use", now)).toBe(true);
    expect(grantAllows(active, "read_meta", now)).toBe(true);
    expect(grantAllows(active, "reveal", now)).toBe(false);

    const revoked = { ...active, revokedAt: "2026-12-25T00:00:00Z" };
    expect(grantAllows(revoked, "use", now)).toBe(false);

    const expired = { ...active, expiresAt: "2026-12-20T00:00:00Z" };
    expect(grantAllows(expired, "use", now)).toBe(false);
  });

  it("computes rotation and expiry status accurately", () => {
    const now = Date.parse("2026-12-26T00:00:00Z");
    expect(computeRotationStatus({ revokedAt: "2026-12-01T00:00:00Z" }, now)).toBe("revoked");
    expect(computeRotationStatus({ valueStatus: "name_only" }, now)).toBe("name_only");
    expect(computeRotationStatus({ expiresAt: "2026-12-20T00:00:00Z" }, now)).toBe("expired");
    expect(computeRotationStatus({ expiresAt: "2027-01-10T00:00:00Z" }, now)).toBe("expiring_soon");
    expect(computeRotationStatus({ rotatedAt: "2026-09-01T00:00:00Z", rotationCadenceDays: 90 }, now)).toBe("rotation_overdue");
    expect(computeRotationStatus({ rotatedAt: "2026-10-05T00:00:00Z", rotationCadenceDays: 90 }, now)).toBe("rotation_due");
    expect(computeRotationStatus({ rotatedAt: "2026-12-20T00:00:00Z", rotationCadenceDays: 90 }, now)).toBe("healthy");
  });

  it("parses .env bulk input and names-only inventory imports", () => {
    const bulk = parseEnvBulkInput("# comment\nexport FOO='bar'\nBAD LINE\nBAZ=\"hello\\nworld\"\n", {
      systemSlug: "projects",
    });
    expect(bulk.entries).toHaveLength(2);
    expect(bulk.entries[0]?.key).toBe("FOO");
    expect(bulk.entries[0]?.value).toBe("bar");
    expect(bulk.entries[1]?.value).toBe("hello\nworld");
    expect(bulk.errors).toHaveLength(1);

    const inv = parseSecretInventoryInput({
      systemSlug: "github",
      namesText: "TOKEN_A\nTOKEN_B, token_a\nbad name",
    });
    expect(inv.ok).toBe(true);
    if (inv.ok) {
      expect(inv.value.names).toEqual(["TOKEN_A", "TOKEN_B"]);
      expect(inv.value.errors).toHaveLength(1);
    }
  });

  it("validates vault system HTTPS rotationUrl and export bundle shape", () => {
    expect(parseVaultSystemInput({ slug: "x", name: "X", rotationUrl: "http://insecure.test" }).ok).toBe(false);
    expect(parseVaultSystemInput({ slug: "x", name: "X", rotationUrl: "https://example.com" }).ok).toBe(true);
    expect(isVaultExportBundle({
      format: VAULT_EXPORT_FORMAT,
      createdAt: "2026-12-26T00:00:00Z",
      entryCount: 1,
      kdf: "PBKDF2-SHA-256",
      iterations: 600_000,
      salt: "abc",
      cipher: "AES-256-GCM",
      iv: "def",
      ciphertext: "ghi",
    })).toBe(true);
    expect(isVaultExportBundle({ format: "wrong" })).toBe(false);
  });

  it("recursively redacts sensitive audit detail keys", () => {
    const safe = redactAuditDetail({
      category: "api_key",
      value: "nope",
      wrappedDek: "nope",
      nested: { plaintext: "nope", passphrase: "nope", count: 2 },
    });
    expect(safe).toEqual({ category: "api_key", nested: { count: 2 } });
  });

  it("clamps list query pagination limits", () => {
    expect(parseSecretListQuery({ limit: "999", offset: "-5", system: "Cloudflare" })).toMatchObject({
      limit: 200,
      offset: 0,
      system: "cloudflare",
    });
  });
});
