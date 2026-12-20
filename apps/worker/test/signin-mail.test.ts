import { describe, expect, it } from "vitest";
import { magicLinkUrl } from "@pm/core";
import { inviteMessage, linkMail, sendWithResend, signInMessage } from "../src/accounts/mail.ts";
import type { Env } from "../src/env.ts";

const env = { ORIGIN: "https://projects.example", FROM: "signin@mail.projects.example" };
const token = "AbCdEfGhIjKlMnOpQrStUvWxYzAbCdEf";

describe("link mail adapter", () => {
  it("sends a fixed sign-in template with a magic link and 6-digit code", () => {
    const url = magicLinkUrl(env.ORIGIN, token, "/projects?x=1");
    const mail = signInMessage(env, " Friend@Example.com ", url, "123456");
    expect(mail).toMatchObject({ to: "friend@example.com", from: { email: env.FROM, name: "Projects" }, subject: "Your Projects sign-in link and code" });
    expect(mail.text).toContain(url);
    expect(mail.text).toContain("123456");
    expect(mail.text).toContain("15 minutes");
    expect(mail.headers).toMatchObject({ "X-Auto-Response-Suppress": "All", "Auto-Submitted": "auto-generated", "Content-Language": "en" });
    expect(mail.html).toContain("<!doctype html>");
    expect(mail.html).toContain('name="color-scheme" content="light dark"');
    expect(mail.html).toContain("@media screen and (max-width: 540px)");
    expect(mail.html).toContain("@media (prefers-color-scheme: dark)");
    expect(mail.html).toContain('role="presentation"');
    expect(mail.html).toContain("Click the button below, or enter the 6-digit code on the sign-in page");
    expect(mail.html).toContain("Or enter this code");
    expect(mail.html).toContain("123456");
    expect(mail.html).toContain(`href="${url.replace(/&/g, "&#38;")}"`);
    expect(mail.html).not.toMatch(/<img|<script|<iframe|url\(/i);
    const withReplyTo = signInMessage({ ...env, REPLY_TO: "help@projects.example" }, "a@example.com", url, "123456");
    expect(withReplyTo.replyTo).toEqual({ email: "help@projects.example", name: "Projects" });
    expect(withReplyTo.text).not.toContain("reply");
    for (const bad of [
      "https://evil.example/login#magic=" + token,
      "http://projects.example/login#magic=" + token,
      env.ORIGIN + "/api/v2/me#magic=" + token,
      env.ORIGIN + "/login?magic=" + token,
      env.ORIGIN + "/login#magic=short",
      env.ORIGIN + "/login#otp=12345678",
    ]) expect(() => signInMessage(env, "a@example.com", bad, "123456"), bad).toThrow();
    for (const bad of ["12345", "1234567", "12345a", "12 3456"]) {
      expect(() => signInMessage(env, "a@example.com", url, bad), bad).toThrow();
    }
    expect(() => signInMessage(env, "not-an-email", url, "123456")).toThrow();
    expect(() => signInMessage(env, "a@example.com\r\nBcc: x@y.z", url, "123456")).toThrow();
    expect(() => signInMessage({ ...env, ORIGIN: "http://projects.example" }, "a@example.com", url, "123456")).toThrow();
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
    expect(mail.headers).toMatchObject({ "X-Auto-Response-Suppress": "All", "Auto-Submitted": "auto-generated", "Content-Language": "en" });
    expect(() => inviteMessage(env, "a@example.com", "x", env.ORIGIN + "/login#magic=" + token)).toThrow();
    expect(() => inviteMessage(env, "a@example.com", "x", "https://evil.example/login")).toThrow();
  });

  it("sends through Resend with the mail Worker's own key and fails closed", async () => {
    const mail = signInMessage(env, "a@example.com", magicLinkUrl(env.ORIGIN, token), "123456");
    const calls: { url: string; init: RequestInit }[] = [];
    const ok = (async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      return new Response("{}", { status: 200 });
    }) as unknown as typeof fetch;
    await sendWithResend("re_test", mail, ok);
    expect(calls[0].url).toBe("https://api.resend.com/emails");
    expect((calls[0].init.headers as Record<string, string>).authorization).toBe("Bearer re_test");
    expect(JSON.parse(String(calls[0].init.body))).toMatchObject({ from: `Projects <${env.FROM}>`, to: ["a@example.com"], subject: mail.subject });
    await expect(sendWithResend(undefined, mail, ok)).rejects.toThrow("mail unavailable");
    expect(calls).toHaveLength(1);
    const refused = (async () => new Response("secret detail a@example.com", { status: 422 })) as unknown as typeof fetch;
    await expect(sendWithResend("re_test", mail, refused)).rejects.toThrow(/^mail provider refused \(422\)$/);
  });

  it("uses the site's Resend key and from address, and is off without either", () => {
    const site = { SITE_ORIGIN: env.ORIGIN, SIGNIN_MAIL_FROM: env.FROM, RESEND_API_KEY: "re_test" } as Env;
    expect(linkMail(site)).not.toBeNull();
    expect(linkMail({ ...site, SIGNIN_MAIL_REPLY_TO: "help@projects.example" })).not.toBeNull();
    expect(linkMail({ ...site, RESEND_API_KEY: undefined })).toBeNull();
    expect(linkMail({ ...site, SIGNIN_MAIL_FROM: " " })).toBeNull();
    expect(linkMail({ ...site, SITE_ORIGIN: undefined })).toBeNull();
  });
});
