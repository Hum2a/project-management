import { describe, expect, it } from "vitest";
import { accountName, magicLinkUrl, normalEmail, parseMagicFragment, safeNext, signInMethods } from "../src/signin.ts";

const TOKEN = "abcdefghijklmnopqrstuvwxyzABCDEF";

describe("sign-in helpers", () => {
  it("only ever lands on a same-origin app page", () => {
    expect(safeNext("/projects?x=1#top")).toBe("/projects?x=1#top");
    for (const bad of [
      "https://evil.example/", "//evil.example", "/\\evil.example", "javascript:alert(1)", "projects",
      "/login", "/login?next=/x", "/api/projects", "/api", "/x\u0000y", 42, null, "", "/" + "a".repeat(600),
    ]) {
      expect(safeNext(bad), String(bad)).toBe("/");
    }
  });

  it("puts the token in the fragment of the /login link and reads it back", () => {
    const url = new URL(magicLinkUrl("https://projects.example", TOKEN, "/board"));
    expect(url.pathname).toBe("/login");
    expect(url.search).toBe("");
    expect(parseMagicFragment(url.hash)).toEqual({ token: TOKEN, next: "/board" });
    expect(parseMagicFragment("#magic=short")).toBeNull();
    expect(parseMagicFragment(`#magic=${TOKEN}&next=https://evil.example`)).toEqual({ token: TOKEN, next: "/" });
    expect(() => magicLinkUrl("https://projects.example", "not-a-token")).toThrow();
  });

  it("normalises addresses and account names", () => {
    expect(normalEmail("  Friend@Example.TEST ")).toBe("friend@example.test");
    expect(normalEmail("not an email")).toBeNull();
    expect(accountName("  Studio  ")).toBe("Studio");
    expect(accountName("")).toBeNull();
    expect(accountName("x".repeat(101))).toBeNull();
  });

  it("offers only the methods that are fully set up", () => {
    expect(signInMethods({})).toEqual({ link: false, google: false });
    expect(signInMethods({ GOOGLE_CLIENT_ID: "id", GOOGLE_CLIENT_SECRET: "short" }).google).toBe(false);
    expect(signInMethods({ GOOGLE_CLIENT_ID: "id", GOOGLE_CLIENT_SECRET: "a-long-enough-secret" }).google).toBe(true);
    expect(signInMethods({ LINK_MAIL: { link: async () => undefined } }).link).toBe(true);
    expect(signInMethods({ RESEND_API_KEY: "re_x", SIGNIN_MAIL_FROM: "signin@example.com" }).link).toBe(true);
    expect(signInMethods({ RESEND_API_KEY: "re_x" }).link).toBe(false);
  });
});
