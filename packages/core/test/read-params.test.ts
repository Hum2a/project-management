import { describe, expect, it } from "vitest";
import { META_SECTIONS, narrativeMode, parseMetaInclude, parsePendingPage } from "../src/read-params.ts";

describe("parseMetaInclude (PRJ-614)", () => {
  it("absent/empty include returns every section (backwards compatible)", () => {
    expect(parseMetaInclude(null)).toEqual({ ok: true, sections: [...META_SECTIONS] });
    expect(parseMetaInclude(undefined)).toEqual({ ok: true, sections: [...META_SECTIONS] });
    expect(parseMetaInclude("")).toEqual({ ok: true, sections: [...META_SECTIONS] });
    expect(parseMetaInclude(" , ")).toEqual({ ok: true, sections: [...META_SECTIONS] });
  });

  it("shell preset is agents+sources+scopes only", () => {
    expect(parseMetaInclude("shell")).toEqual({ ok: true, sections: ["agents", "sources", "scopes"] });
  });

  it("comma lists dedupe, trim, lowercase and keep canonical order", () => {
    expect(parseMetaInclude(" Projects, agents ,projects")).toEqual({ ok: true, sections: ["agents", "projects"] });
    expect(parseMetaInclude("pickers,labels")).toEqual({ ok: true, sections: ["agents", "projects", "labels"] });
  });

  it("unknown sections are rejected with the valid list", () => {
    const result = parseMetaInclude("agents,nope");
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toContain("nope");
  });
});

describe("parsePendingPage (PRJ-610)", () => {
  it("defaults to 50/0 without bodies", () => {
    expect(parsePendingPage({})).toEqual({ limit: 50, offset: 0, includeBody: false });
  });

  it("clamps limit to 200 and floors values", () => {
    expect(parsePendingPage({ limit: "500", offset: "10.9" })).toEqual({ limit: 200, offset: 10, includeBody: false });
    expect(parsePendingPage({ limit: "20" }).limit).toBe(20);
  });

  it("invalid/negative values fall back", () => {
    expect(parsePendingPage({ limit: "abc", offset: "-3" })).toEqual({ limit: 50, offset: 0, includeBody: false });
    expect(parsePendingPage({ limit: "0" }).limit).toBe(50);
  });

  it("body only when explicitly included", () => {
    expect(parsePendingPage({ include: "body" }).includeBody).toBe(true);
    expect(parsePendingPage({ include: "labels, BODY " }).includeBody).toBe(true);
    expect(parsePendingPage({ include: "labels" }).includeBody).toBe(false);
  });
});

describe("narrativeMode (PRJ-609)", () => {
  it("normal GETs are cache-only; refresh may generate", () => {
    expect(narrativeMode(false)).toBe("cache-only");
    expect(narrativeMode(true)).toBe("refresh");
  });
});
