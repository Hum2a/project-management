import { describe, expect, it } from "vitest";
import { readCookie, verifySignedValue } from "../src/accounts/session.ts";

async function sign(value: string, secret: string) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const signature = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(value)));
  return encodeURIComponent(`${value}.${btoa(String.fromCharCode(...signature))}`);
}

describe("session cookie", () => {
  const secret = "test-secret-that-is-long-enough-0123456789";

  it("accepts only a value signed with the auth secret", async () => {
    const cookie = await sign("session-token-123", secret);
    expect(await verifySignedValue(cookie, secret)).toBe("session-token-123");
    expect(await verifySignedValue(cookie, secret + "x")).toBeNull();
    expect(await verifySignedValue(await sign("other-token", secret + "x"), secret)).toBeNull();
    expect(await verifySignedValue("session-token-123", secret)).toBeNull();
    expect(await verifySignedValue("%E0%A4%A", secret)).toBeNull();
  });

  it("reads one named cookie", () => {
    const request = new Request("http://pm.test", { headers: { cookie: "a=1; pm.session_token=xyz; pm_account=abc" } });
    expect(readCookie(request, "pm.session_token")).toBe("xyz");
    expect(readCookie(request, "missing")).toBeNull();
  });
});
