import { describe, expect, it } from "vitest";
import { magicLinkUrl } from "@pm/core";
import { inviteMessage, signInMessage } from "../src/link-mail/message.ts";

const env = { ORIGIN: "https://projects.example", FROM: "signin@mail.projects.example" };
const token = "AbCdEfGhIjKlMnOpQrStUvWxYzAbCdEf";

describe("link mail adapter", () => {
  it("sends a fixed sign-in template for this origin's magic links only", () => {
    const url = magicLinkUrl(env.ORIGIN, token, "/projects?x=1");
    const mail = signInMessage(env, " Friend@Example.com ", url);
    expect(mail).toMatchObject({ to: "friend@example.com", from: { email: env.FROM, name: "Projects" }, subject: "Your Projects sign-in link" });
    expect(mail.text).toContain(url);
    expect(mail.text).toContain("15 minutes");
    expect(mail.headers).toMatchObject({ "X-Auto-Response-Suppress": "All", "Content-Language": "en" });
    expect(mail.html).toContain("<!doctype html>");
    expect(mail.html).toContain('name="color-scheme" content="light dark"');
    expect(mail.html).toContain("@media screen and (max-width: 540px)");
    expect(mail.html).toContain("@media (prefers-color-scheme: dark)");
    expect(mail.html).toContain('role="presentation"');
    expect(mail.html).toContain("Use this one-time link to sign in to Projects");
    expect(mail.html).toContain(`href="${url.replace(/&/g, "&#38;")}"`);
    expect(mail.html).not.toMatch(/<img|<script|<iframe|url\(/i);
    for (const bad of [
      "https://evil.example/login#magic=" + token,
      "http://projects.example/login#magic=" + token,
      env.ORIGIN + "/api/v2/me#magic=" + token,
      env.ORIGIN + "/login?magic=" + token,
      env.ORIGIN + "/login#magic=short",
      env.ORIGIN + "/login#otp=12345678",
    ]) expect(() => signInMessage(env, "a@example.com", bad), bad).toThrow();
    expect(() => signInMessage(env, "not-an-email", url)).toThrow();
    expect(() => signInMessage(env, "a@example.com\r\nBcc: x@y.z", url)).toThrow();
    expect(() => signInMessage({ ...env, ORIGIN: "http://projects.example" }, "a@example.com", url)).toThrow();
  });

  it("names the account safely and never carries a token in invitations", () => {
    const mail = inviteMessage(env, "a@example.com", "<b>Studio</b>\n", env.ORIGIN + "/login");
    expect(mail.subject).toBe("Invitation to <b>Studio</b> on Projects");
    expect(mail.html).toContain("&#60;b&#62;Studio&#60;/b&#62;");
    expect(mail.html).not.toContain("<b>Studio");
    expect(mail.html).toContain("You're invited to");
    expect(mail.html).toContain("Open Projects");
    expect(mail.text).toContain("expires in 7 days");
    expect(mail.html).not.toContain(token);
    expect(mail.headers).toMatchObject({ "X-Auto-Response-Suppress": "All", "Content-Language": "en" });
    expect(() => inviteMessage(env, "a@example.com", "x", env.ORIGIN + "/login#magic=" + token)).toThrow();
    expect(() => inviteMessage(env, "a@example.com", "x", "https://evil.example/login")).toThrow();
  });
});
