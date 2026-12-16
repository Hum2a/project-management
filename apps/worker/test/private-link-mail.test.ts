import { describe, expect, it } from "vitest";
import { magicLinkUrl } from "@pm/core";
import { inviteMessage, signInMessage } from "../src/private/link-mail/message.ts";

const env = { ORIGIN: "https://projects.example", FROM: "signin@mail.projects.example" };
const token = "AbCdEfGhIjKlMnOpQrStUvWxYzAbCdEf";

describe("link mail adapter", () => {
  it("sends a fixed sign-in template for this origin's magic links only", () => {
    const url = magicLinkUrl(env.ORIGIN, token, "/spaces?x=1");
    const mail = signInMessage(env, " Friend@Example.com ", url);
    expect(mail).toMatchObject({ to: "friend@example.com", from: { email: env.FROM, name: "Projects" }, subject: "Your Projects sign-in link" });
    expect(mail.text).toContain(url);
    expect(mail.text).toContain("15 minutes");
    for (const bad of [
      "https://evil.example/spaces#magic=" + token,
      "http://projects.example/spaces#magic=" + token,
      env.ORIGIN + "/api/v2/me#magic=" + token,
      env.ORIGIN + "/spaces?magic=" + token,
      env.ORIGIN + "/spaces#magic=short",
      env.ORIGIN + "/spaces#otp=12345678",
    ]) expect(() => signInMessage(env, "a@example.com", bad), bad).toThrow();
    expect(() => signInMessage(env, "not-an-email", url)).toThrow();
    expect(() => signInMessage(env, "a@example.com\r\nBcc: x@y.z", url)).toThrow();
    expect(() => signInMessage({ ...env, ORIGIN: "http://projects.example" }, "a@example.com", url)).toThrow();
  });

  it("names the workspace safely and never carries a token in invitations", () => {
    const mail = inviteMessage(env, "a@example.com", "<b>Studio</b>\n", env.ORIGIN + "/spaces");
    expect(mail.subject).toBe("Invitation to <b>Studio</b> on Projects");
    expect(mail.html).toContain("&#60;b&#62;Studio&#60;/b&#62;");
    expect(mail.html).not.toContain("<b>Studio");
    expect(() => inviteMessage(env, "a@example.com", "x", env.ORIGIN + "/spaces#magic=" + token)).toThrow();
    expect(() => inviteMessage(env, "a@example.com", "x", "https://evil.example/spaces")).toThrow();
  });
});
