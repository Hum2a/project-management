import { describe, expect, it } from "vitest";
import { decryptCredential, encryptCredential } from "../src/connections.ts";

describe("connection credential encryption (PRJ-770)", () => {
  it("round-trips and never stores plaintext", async () => {
    const { ciphertext, iv } = await encryptCredential("test-secret", "lin_api_example123");
    expect(ciphertext).not.toContain("lin_api");
    expect(await decryptCredential("test-secret", ciphertext, iv)).toBe("lin_api_example123");
  });

  it("fails with the wrong key and uses a fresh IV each time", async () => {
    const a = await encryptCredential("test-secret", "same-value-123");
    const b = await encryptCredential("test-secret", "same-value-123");
    expect(a.iv).not.toBe(b.iv);
    expect(a.ciphertext).not.toBe(b.ciphertext);
    await expect(decryptCredential("other-secret", a.ciphertext, a.iv)).rejects.toThrow();
  });
});
