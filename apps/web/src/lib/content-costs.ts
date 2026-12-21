/** Prompts, providers and costs on the web (PRJ-1846). No keys are ever shown or stored, only a Worker secret's name. */
export type PromptKind = "video" | "image" | "voice" | "music" | "text" | "other";
export const PROMPT_KINDS: { value: PromptKind; label: string }[] = [
  { value: "video", label: "Video" }, { value: "image", label: "Image" }, { value: "voice", label: "Voice" },
  { value: "music", label: "Music" }, { value: "text", label: "Text" }, { value: "other", label: "Other" },
];
export interface Prompt { id: string; title: string; body: string; kind: PromptKind; tags: string[]; series: string | null; provider: string | null; model: string | null; notes: string | null; version: number; updatedAt: string | null; archivedAt: string | null }
export interface PromptDetail { prompt: Prompt; versions: { version: number; body: string; changedBy: string; changedAt: string | null }[]; costs: { totalPence: number; entries: number } }
export interface Budget { budgetPence: number; spentPence: number; remainingPence: number; over: boolean; warning: string | null }
export interface Provider { key: string; name: string; kind: string; website: string | null; plan: "free" | "paid"; credentialRef: string | null; monthlyBudgetPence: number; spendApprovedBy: string | null; credential: string; month: Budget; notes: string | null }
export interface Cost { id: string; provider: string; amountPence: number; spentOn: string; itemId: string | null; assetId: string | null; promptId: string | null; note: string | null; recordedBy: string }
export interface CostList { from: string; to: string; entries: Cost[]; totalPence: number; byProvider: { provider: string; pence: number }[]; byMonth: { month: string; pence: number }[]; onAssets: { totalPence: number; assets: number } }

export function pounds(pence: number): string {
  return `£${(pence / 100).toFixed(2)}`;
}

/** "12.50" or "£3" typed by a person, as whole pence; null when it is not a sum of money. */
export function parsePounds(input: string): number | null {
  const t = input.trim().replace(/^£/, "");
  if (!/^\d+(\.\d{1,2})?$/.test(t)) return null;
  return Math.round(Number(t) * 100);
}

/** One plain line about a provider's month, for the list. */
export function budgetLine(p: Pick<Provider, "plan" | "monthlyBudgetPence" | "month">): string {
  if (p.plan === "free" && p.monthlyBudgetPence === 0) return p.month.spentPence ? `Free only, but ${pounds(p.month.spentPence)} spent this month` : "Free only · nothing spent this month";
  return `${pounds(p.month.spentPence)} of ${pounds(p.monthlyBudgetPence)} this month`;
}

/** Share of the budget used, 0 to 100, for a meter. */
export function budgetPercent(m: Budget): number {
  if (m.budgetPence <= 0) return m.spentPence > 0 ? 100 : 0;
  return Math.min(100, Math.round((m.spentPence / m.budgetPence) * 100));
}
