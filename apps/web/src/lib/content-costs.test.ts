import { describe, expect, it } from "vitest";
import { budgetLine, budgetPercent, parsePounds, pounds } from "./content-costs";

describe("content costs on the web (PRJ-1846)", () => {
  it("reads and writes money", () => {
    expect(pounds(1250)).toBe("£12.50");
    expect(parsePounds("12.5")).toBe(1250);
    expect(parsePounds("£3")).toBe(300);
    expect(parsePounds("0")).toBe(0);
    expect(parsePounds("1.234")).toBeNull();
    expect(parsePounds("ten")).toBeNull();
  });
  it("describes a month against the budget", () => {
    const month = { budgetPence: 0, spentPence: 0, remainingPence: 0, over: false, warning: null };
    expect(budgetLine({ plan: "free", monthlyBudgetPence: 0, month })).toBe("Free only · nothing spent this month");
    expect(budgetLine({ plan: "free", monthlyBudgetPence: 0, month: { ...month, spentPence: 40, over: true } })).toBe("Free only, but £0.40 spent this month");
    expect(budgetLine({ plan: "paid", monthlyBudgetPence: 1000, month: { ...month, budgetPence: 1000, spentPence: 250 } })).toBe("£2.50 of £10.00 this month");
    expect(budgetPercent({ ...month, budgetPence: 1000, spentPence: 250 })).toBe(25);
    expect(budgetPercent({ ...month, budgetPence: 1000, spentPence: 5000 })).toBe(100);
    expect(budgetPercent({ ...month, spentPence: 1 })).toBe(100);
    expect(budgetPercent(month)).toBe(0);
  });
});
