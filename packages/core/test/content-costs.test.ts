import { describe, expect, it } from "vitest";
import { allowsSpend, budgetStatus, formatPence, looksLikeSecret, parseCost, parsePrompt, parseProvider } from "../src/content-costs.ts";

describe("content costs (PRJ-1846)", () => {
  it("spots keys and tokens so they never get stored", () => {
    expect(looksLikeSecret(`key ${"sk-proj-"}${"a".repeat(30)}`)).toBe(true);
    expect(looksLikeSecret(`AKIA${"ABCDEFGHIJKLMNOP"}`)).toBe(true);
    expect(looksLikeSecret(`ghp_${"x".repeat(36)}`)).toBe(true);
    expect(looksLikeSecret("-----BEGIN RSA PRIVATE KEY-----")).toBe(true);
    expect(looksLikeSecret("Two rivals duel on moonlit ruins, wide shot")).toBe(false);
    expect(looksLikeSecret(null)).toBe(false);
  });

  it("parses prompts and refuses one with a key in it", () => {
    expect(parsePrompt({ title: "Duel", body: "Wide shot", tags: ["duel", "duel", " "] }, "create")).toEqual({ ok: true, value: { title: "Duel", body: "Wide shot", kind: "other", tags: ["duel"] } });
    expect(parsePrompt({ title: "Duel" }, "create")).toMatchObject({ ok: false, error: "body is required" });
    expect(parsePrompt({ title: "x", body: `use ${"sk-"}${"b".repeat(30)}` }, "create")).toMatchObject({ ok: false, error: expect.stringContaining("Worker secrets") });
    expect(parsePrompt({ kind: "sound" }, "patch")).toMatchObject({ ok: false });
    expect(parsePrompt({ nope: 1 }, "patch")).toEqual({ ok: false, error: "unknown field nope" });
    expect(parsePrompt({ archived: true }, "patch")).toEqual({ ok: true, value: { archived: true } });
  });

  it("keeps only the secret's name on a provider", () => {
    expect(parseProvider({ key: "Kling", name: "Kling", kind: "video", credentialRef: "KLING_API_KEY", website: "https://klingai.com" }, "create"))
      .toEqual({ ok: true, value: { key: "kling", name: "Kling", kind: "video", credentialRef: "KLING_API_KEY", website: "https://klingai.com/" } });
    expect(parseProvider({ key: "k", name: "K" }, "create")).toMatchObject({ ok: false });
    expect(parseProvider({ credentialRef: `sk-${"c".repeat(30)}` }, "patch")).toMatchObject({ ok: false, error: expect.stringContaining("Worker secrets") });
    expect(parseProvider({ credentialRef: "my key" }, "patch")).toMatchObject({ ok: false, error: expect.stringContaining("UPPER_SNAKE_CASE") });
    expect(parseProvider({ website: "http://x.com" }, "patch")).toMatchObject({ ok: false });
    expect(parseProvider({ monthlyBudgetPence: -1 }, "patch")).toMatchObject({ ok: false });
    expect(parseProvider({ key: "x1", name: "X" }, "patch")).toEqual({ ok: false, error: "unknown field key" });
  });

  it("knows which changes allow spending", () => {
    const free = { plan: "free" as const, monthlyBudgetPence: 0 };
    expect(allowsSpend(null, { name: "x" })).toBe(false);
    expect(allowsSpend(null, { plan: "paid" })).toBe(true);
    expect(allowsSpend(free, { monthlyBudgetPence: 500 })).toBe(true);
    expect(allowsSpend(free, { notes: "hi" })).toBe(false);
    const paid = { plan: "paid" as const, monthlyBudgetPence: 1000 };
    expect(allowsSpend(paid, { notes: "hi" })).toBe(false);
    expect(allowsSpend(paid, { monthlyBudgetPence: 500 })).toBe(false);
    expect(allowsSpend(paid, { monthlyBudgetPence: 2000 })).toBe(true);
    expect(allowsSpend(paid, { plan: "free", monthlyBudgetPence: 0 })).toBe(false);
  });

  it("parses costs: whole pence, not in the future, real ids", () => {
    expect(parseCost({ provider: "Kling", amountPence: 120, itemId: "cnt-4" }, "2027-01-21"))
      .toEqual({ ok: true, value: { provider: "kling", amountPence: 120, spentOn: "2027-01-21", itemId: "CNT-4", assetId: null, promptId: null, note: null } });
    expect(parseCost({ provider: "kling", amountPence: 1.5 }, "2027-01-21")).toMatchObject({ ok: false });
    expect(parseCost({ provider: "kling", amountPence: 1, spentOn: "2027-01-22" }, "2027-01-21")).toMatchObject({ ok: false, error: expect.stringContaining("future") });
    expect(parseCost({ provider: "kling", amountPence: 1, assetId: "CNT-1" }, "2027-01-21")).toMatchObject({ ok: false });
    expect(parseCost({ amountPence: 1 }, "2027-01-21")).toEqual({ ok: false, error: "provider is required" });
  });

  it("flags spend against budgets", () => {
    expect(budgetStatus("free", 0, 0)).toEqual({ budgetPence: 0, spentPence: 0, remainingPence: 0, over: false, warning: null });
    expect(budgetStatus("free", 0, 50)).toMatchObject({ over: true, warning: expect.stringContaining("Humza's approval") });
    expect(budgetStatus("paid", 1000, 850)).toMatchObject({ over: false, remainingPence: 150, warning: expect.stringContaining("80%") });
    expect(budgetStatus("paid", 1000, 1200)).toMatchObject({ over: true, warning: "Over this month's budget." });
    expect(formatPence(1234)).toBe("£12.34");
  });
});
