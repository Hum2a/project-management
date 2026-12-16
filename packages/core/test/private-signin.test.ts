import { describe, expect, it } from "vitest";
import { magicLinkUrl, parseMagicFragment, safeNext, signInMethods, workspaceName } from "../src/private-signin.ts";

const TOKEN = "AbCdEfGhIjKlMnOpQrStUvWxYzAbCdEf";

describe("safeNext (post sign-in redirect)", () => {
  it.each([
    ["/spaces", "/spaces"],
    ["/spaces/", "/spaces/"],
    ["/spaces?workspace=1", "/spaces?workspace=1"],
    ["/spaces/x#frag", "/spaces/x"],
  ])("keeps same-origin /spaces path %s", (input, out) => expect(safeNext(input)).toBe(out));

  it.each([
    undefined, null, 42, "", "spaces", "https://evil.example/spaces", "//evil.example/spaces",
    "/\\evil.example", "/spaces\\..\\admin", "/api/v2/me", "/issues", "/spacesx", "/spaces/../api",
    "/spaces\n/x", "javascript:alert(1)", "/" + "a".repeat(400),
  ])("falls back to /spaces for %j", (input) => expect(safeNext(input)).toBe("/spaces"));
});

describe("magic link fragment", () => {
  it("round-trips the token in the fragment, never the query", () => {
    const url = magicLinkUrl("https://projects.example", TOKEN, "/spaces?workspace=a");
    expect(new URL(url).search).toBe("");
    expect(new URL(url).pathname).toBe("/spaces");
    expect(parseMagicFragment(new URL(url).hash)).toEqual({ token: TOKEN, next: "/spaces?workspace=a" });
  });

  it("drops an unsafe next and rejects malformed tokens", () => {
    const url = magicLinkUrl("https://projects.example", TOKEN, "https://evil.example");
    expect(new URL(url).hash).not.toContain("next");
    expect(() => magicLinkUrl("https://projects.example", "short")).toThrow();
    expect(parseMagicFragment("#magic=short")).toBeNull();
    expect(parseMagicFragment("#magic=" + TOKEN + "1")).toBeNull();
    expect(parseMagicFragment("")).toBeNull();
    expect(parseMagicFragment("#magic=" + TOKEN + "&next=//evil")).toEqual({ token: TOKEN, next: "/spaces" });
  });
});

describe("signInMethods", () => {
  const deliver = async () => {};
  it("reports each configured method independently", () => {
    expect(signInMethods({})).toEqual({ code: false, link: false, google: false });
    expect(signInMethods({ PRIVATE_MAIL: { deliver } })).toEqual({ code: true, link: false, google: false });
    expect(signInMethods({ PRIVATE_LINK_MAIL: { link: deliver } }).link).toBe(true);
    expect(signInMethods({ PRIVATE_GOOGLE_CLIENT_ID: "id", PRIVATE_GOOGLE_CLIENT_SECRET: "x".repeat(24) }).google).toBe(true);
  });
  it("needs both Google values and a plausible secret", () => {
    expect(signInMethods({ PRIVATE_GOOGLE_CLIENT_ID: "id" }).google).toBe(false);
    expect(signInMethods({ PRIVATE_GOOGLE_CLIENT_SECRET: "x".repeat(24) }).google).toBe(false);
    expect(signInMethods({ PRIVATE_GOOGLE_CLIENT_ID: " ", PRIVATE_GOOGLE_CLIENT_SECRET: "x".repeat(24) }).google).toBe(false);
    expect(signInMethods({ PRIVATE_GOOGLE_CLIENT_ID: "id", PRIVATE_GOOGLE_CLIENT_SECRET: "short" }).google).toBe(false);
  });
});

describe("workspaceName", () => {
  it("normalises whitespace and bounds length", () => {
    expect(workspaceName("  My   studio ")).toBe("My studio");
    expect(workspaceName("")).toBeNull();
    expect(workspaceName("   ")).toBeNull();
    expect(workspaceName("x".repeat(101))).toBeNull();
    expect(workspaceName(5)).toBeNull();
    expect(workspaceName("a\u0000b")).toBeNull();
  });
});
