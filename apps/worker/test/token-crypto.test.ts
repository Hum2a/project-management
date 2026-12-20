import { describe, expect, it } from "vitest";
import {
  TOKEN_ENC_VERSION,
  decryptBoardToken,
  encryptBoardToken,
  tokenEncryptionConfigured,
} from "../src/token-crypto.ts";

const KEY = "test-token-encryption-key-32chars!!";

describe("agent token encryption at rest", () => {
  it("requires a dedicated key of at least 32 characters", () => {
    expect(tokenEncryptionConfigured(undefined)).toBe(false);
    expect(tokenEncryptionConfigured("short")).toBe(false);
    expect(tokenEncryptionConfigured(KEY)).toBe(true);
  });

  it("round-trips and never stores plaintext", async () => {
    const token = "pmb_example_token_value_not_real";
    const sealed = await encryptBoardToken(KEY, token);
    expect(sealed.version).toBe(TOKEN_ENC_VERSION);
    expect(sealed.ciphertext).not.toContain("pmb_");
    expect(sealed.ciphertext).not.toContain(token);
    expect(await decryptBoardToken(KEY, sealed.ciphertext, sealed.iv, sealed.version)).toBe(token);
  });

  it("uses a fresh IV, rejects the wrong key, and rejects unknown versions", async () => {
    const a = await encryptBoardToken(KEY, "same-token-value");
    const b = await encryptBoardToken(KEY, "same-token-value");
    expect(a.iv).not.toBe(b.iv);
    expect(a.ciphertext).not.toBe(b.ciphertext);
    await expect(decryptBoardToken("other-token-encryption-key-32ch!!", a.ciphertext, a.iv, a.version)).rejects.toThrow();
    await expect(decryptBoardToken(KEY, a.ciphertext, a.iv, 99)).rejects.toThrow(/unsupported/);
  });
});
