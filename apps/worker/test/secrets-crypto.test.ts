import { describe, expect, it } from "vitest";
import type { Env } from "../src/env.ts";
import {
  decryptSecretValue,
  decryptVaultExport,
  encryptSecretValue,
  encryptVaultExport,
  rewrapSecretDek,
  runVaultCryptoProbe,
  secretsEncryptionConfigured,
  type SecretAadContext,
} from "../src/secrets-crypto.ts";

const KEY_A = "a".repeat(48);
const KEY_B = "b".repeat(48);

function makeEnv(overrides: Partial<Env> = {}): Env {
  return {
    SECRETS_ENCRYPTION_KEY: KEY_A,
    SECRETS_ENCRYPTION_KEY_ID: "kek-1",
    ...overrides,
  } as Env;
}

const CTX: SecretAadContext = {
  accountId: "00000000-0000-4000-8000-000000000001",
  secretId: "sec-123",
  systemSlug: "cloudflare",
  projectSlug: "project-management",
  environment: "production",
};

describe("Credential Vault envelope encryption", () => {
  it("detects encryption key configuration", () => {
    expect(secretsEncryptionConfigured({} as Env)).toBe(false);
    expect(secretsEncryptionConfigured({ SECRETS_ENCRYPTION_KEY: "too-short" } as Env)).toBe(false);
    expect(secretsEncryptionConfigured(makeEnv())).toBe(true);
  });

  it("round-trips v3 envelope encryption with unique DEKs and IVs", async () => {
    const env = makeEnv();
    const plaintext = "example-test-value-not-real-12345";
    const e1 = await encryptSecretValue(env, plaintext, CTX);
    const e2 = await encryptSecretValue(env, plaintext, CTX);

    expect(e1.encVersion).toBe(3);
    expect(e1.wrappedDek).toBeTruthy();
    expect(e1.dekIv).toBeTruthy();
    expect(e1.ciphertext).not.toContain(plaintext);
    expect(e1.ciphertext).not.toBe(e2.ciphertext);
    expect(e1.wrappedDek).not.toBe(e2.wrappedDek);

    expect(await decryptSecretValue(env, e1, CTX)).toBe(plaintext);
    expect(await decryptSecretValue(env, e2, CTX)).toBe(plaintext);
  });

  it("fails closed on tampered ciphertext or swapped AAD context", async () => {
    const env = makeEnv();
    const envelope = await encryptSecretValue(env, "secret-payload-xyz", CTX);

    await expect(
      decryptSecretValue(env, envelope, { ...CTX, environment: "staging" }),
    ).rejects.toThrow();

    await expect(
      decryptSecretValue(env, envelope, { ...CTX, systemSlug: "github" }),
    ).rejects.toThrow();

    await expect(
      decryptSecretValue(env, envelope, { ...CTX, projectSlug: "other-project" }),
    ).rejects.toThrow();

    await expect(
      decryptSecretValue(env, { ...envelope, ciphertext: "AAAA" + envelope.ciphertext.slice(4) }, CTX),
    ).rejects.toThrow();
  });

  it("re-wraps DEK onto a rotated master KEK without exposing plaintext", async () => {
    const oldEnv = makeEnv({ SECRETS_ENCRYPTION_KEY: KEY_A, SECRETS_ENCRYPTION_KEY_ID: "kek-1" });
    const plaintext = "value-survives-master-key-rotation";
    const envelope = await encryptSecretValue(oldEnv, plaintext, CTX);

    const newEnv = makeEnv({
      SECRETS_ENCRYPTION_KEY: KEY_B,
      SECRETS_ENCRYPTION_KEY_ID: "kek-2",
      SECRETS_ENCRYPTION_KEY_PREVIOUS: KEY_A,
    });

    const rewrapped = await rewrapSecretDek(newEnv, envelope, CTX.accountId, CTX.secretId);
    expect(rewrapped.keyId).toBe("kek-2");
    expect(rewrapped.wrappedDek).not.toBe(envelope.wrappedDek);

    const newEnvOnly = makeEnv({ SECRETS_ENCRYPTION_KEY: KEY_B, SECRETS_ENCRYPTION_KEY_ID: "kek-2" });
    const decrypted = await decryptSecretValue(
      newEnvOnly,
      { ...envelope, ...rewrapped },
      CTX,
    );
    expect(decrypted).toBe(plaintext);
  });

  it("encrypts and decrypts backup export bundles with zero plaintext leakage", async () => {
    const sample = [{ key: "SAMPLE_KEY", value: "ultra-unique-plaintext-token-9876" }];
    const bundle = await encryptVaultExport("correct-horse-battery-staple", sample, 100_000);
    const serialized = JSON.stringify(bundle);
    expect(serialized).not.toContain("ultra-unique-plaintext-token-9876");

    await expect(decryptVaultExport("wrong-passphrase-1234", bundle)).rejects.toThrow();
    const restored = await decryptVaultExport("correct-horse-battery-staple", bundle);
    expect(restored).toEqual(sample);
  });

  it("runs synthetic in-memory health decrypt probe safely", async () => {
    const ok = await runVaultCryptoProbe(makeEnv());
    expect(ok).toEqual({ ok: true });
    const bad = await runVaultCryptoProbe({} as Env);
    expect(bad.ok).toBe(false);
  });
});
