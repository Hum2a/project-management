/**
 * Prompt library, provider registry, costs and budgets (PRJ-1846, epic PRJ-1834).
 *
 * Secrets never live here. A provider names the Worker secret that holds its
 * key (credentialRef, UPPER_SNAKE_CASE); the key itself is set with Wrangler
 * and never sent, stored, logged or shown. Anything that looks like a key in a
 * prompt, note or reference is refused.
 *
 * Free tier only unless Humza approves spend: only a signed-in person can mark
 * a provider paid or give it a budget above zero. Recording a cost is
 * bookkeeping, not spending, and over-budget spend is flagged, never hidden.
 */
type Parse<T> = { ok: true; value: T } | { ok: false; error: string };
const asRecord = (input: unknown): Record<string, unknown> | null =>
  input && typeof input === "object" && !Array.isArray(input) ? input as Record<string, unknown> : null;

export const PROMPT_KINDS = ["video", "image", "voice", "music", "text", "other"] as const;
export type PromptKind = (typeof PROMPT_KINDS)[number];
export const PROMPT_KIND_LABEL: Record<PromptKind, string> = { video: "Video", image: "Image", voice: "Voice", music: "Music", text: "Text", other: "Other" };
export const PROVIDER_PLANS = ["free", "paid"] as const;
export type ProviderPlan = (typeof PROVIDER_PLANS)[number];

/** Shapes of real keys and tokens. A match means someone pasted a secret where it must not go. */
const SECRET_SHAPES: RegExp[] = [
  /\bsk-(?:proj-|ant-)?[A-Za-z0-9_-]{20,}/, /\bAKIA[0-9A-Z]{16}\b/, /\bgh[pousr]_[A-Za-z0-9]{30,}/, /\bgithub_pat_[A-Za-z0-9_]{30,}/,
  /\bxox[abprs]-[A-Za-z0-9-]{10,}/, /\bAIza[0-9A-Za-z_-]{30,}/, /\b(?:r8|hf)_[A-Za-z0-9]{30,}/, /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
  /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/,
];

export function looksLikeSecret(text: string | null | undefined): boolean {
  return Boolean(text) && SECRET_SHAPES.some((re) => re.test(text as string));
}

const SECRET_REFUSAL = "that looks like a key or token. Keys go in Worker secrets (wrangler secret put), never in Projects";

function textField(body: Record<string, unknown>, key: string, max: number, required = false): Parse<string | null | undefined> {
  if (!(key in body)) return required ? { ok: false, error: `${key} is required` } : { ok: true, value: undefined };
  const v = body[key];
  if (v == null || v === "") return required ? { ok: false, error: `${key} is required` } : { ok: true, value: null };
  if (typeof v !== "string") return { ok: false, error: `${key} must be text` };
  const t = v.trim();
  if (required && !t) return { ok: false, error: `${key} is required` };
  if (t.length > max) return { ok: false, error: `${key} is at most ${max} characters` };
  if (looksLikeSecret(t)) return { ok: false, error: `${key}: ${SECRET_REFUSAL}` };
  return { ok: true, value: t || null };
}
function listField(body: Record<string, unknown>, key: string): Parse<string[] | undefined> {
  if (!(key in body)) return { ok: true, value: undefined };
  const v = body[key];
  if (v == null) return { ok: true, value: [] };
  if (!Array.isArray(v) || v.some((x) => typeof x !== "string")) return { ok: false, error: `${key} must be a list of text` };
  return { ok: true, value: [...new Set((v as string[]).map((x) => x.trim()).filter(Boolean))].slice(0, 50) };
}
function only(body: Record<string, unknown>, keys: string[]): string | null {
  const extra = Object.keys(body).find((k) => !keys.includes(k));
  return extra ? `unknown field ${extra}` : null;
}

// ---- Prompts ------------------------------------------------------------------

export interface PromptInput { title?: string; body?: string; kind?: PromptKind; tags?: string[]; characters?: string[]; series?: string | null; provider?: string | null; model?: string | null; notes?: string | null; archived?: boolean }

export function parsePrompt(input: unknown, mode: "create" | "patch"): Parse<PromptInput> {
  const body = asRecord(input);
  if (!body) return { ok: false, error: "send a JSON object" };
  const bad = only(body, ["title", "body", "kind", "tags", "characters", "series", "provider", "model", "notes", "archived"]);
  if (bad) return { ok: false, error: bad };
  const out: PromptInput = {};
  for (const [key, max, req] of [["title", 200, mode === "create"], ["body", 20_000, mode === "create"], ["series", 120, false], ["provider", 80, false], ["model", 120, false], ["notes", 4000, false]] as const) {
    const r = textField(body, key, max, req);
    if (!r.ok) return r;
    if (r.value !== undefined) (out as Record<string, unknown>)[key] = r.value;
  }
  if (mode === "create" || "kind" in body) {
    if (!(PROMPT_KINDS as readonly string[]).includes(String(body.kind ?? (mode === "create" ? "other" : "")))) return { ok: false, error: `kind is one of ${PROMPT_KINDS.join(", ")}` };
    out.kind = (body.kind ?? "other") as PromptKind;
  }
  for (const key of ["tags", "characters"] as const) {
    const r = listField(body, key);
    if (!r.ok) return r;
    if (r.value !== undefined) out[key] = r.value;
  }
  if ("archived" in body) {
    if (typeof body.archived !== "boolean") return { ok: false, error: "archived must be true or false" };
    out.archived = body.archived;
  }
  return { ok: true, value: out };
}

// ---- Providers ----------------------------------------------------------------

export interface ContentProviderInput { key?: string; name?: string; kind?: PromptKind; website?: string | null; plan?: ProviderPlan; credentialRef?: string | null; monthlyBudgetPence?: number; notes?: string | null; archived?: boolean }

export const CREDENTIAL_REF = /^[A-Z][A-Z0-9_]{2,63}$/;

export function parseProvider(input: unknown, mode: "create" | "patch"): Parse<ContentProviderInput> {
  const body = asRecord(input);
  if (!body) return { ok: false, error: "send a JSON object" };
  const bad = only(body, mode === "create" ? ["key", "name", "kind", "website", "plan", "credentialRef", "monthlyBudgetPence", "notes"] : ["name", "kind", "website", "plan", "credentialRef", "monthlyBudgetPence", "notes", "archived"]);
  if (bad) return { ok: false, error: bad };
  const out: ContentProviderInput = {};
  if (mode === "create") {
    const key = typeof body.key === "string" ? body.key.trim().toLowerCase() : "";
    if (!/^[a-z0-9][a-z0-9-]{1,39}$/.test(key)) return { ok: false, error: "key is a short name of lowercase letters, numbers and dashes, like kling or eleven-labs" };
    out.key = key;
  }
  for (const [key, max, req] of [["name", 120, mode === "create"], ["notes", 4000, false]] as const) {
    const r = textField(body, key, max, req);
    if (!r.ok) return r;
    if (r.value !== undefined) (out as Record<string, unknown>)[key] = r.value;
  }
  if (mode === "create" || "kind" in body) {
    const kind = body.kind ?? "other";
    if (!(PROMPT_KINDS as readonly string[]).includes(String(kind))) return { ok: false, error: `kind is one of ${PROMPT_KINDS.join(", ")}` };
    out.kind = kind as PromptKind;
  }
  if ("website" in body) {
    if (body.website == null || body.website === "") out.website = null;
    else {
      try {
        const u = new URL(String(body.website));
        if (u.protocol !== "https:" || u.username || u.password) throw new Error();
        out.website = u.toString();
      } catch { return { ok: false, error: "website must be an https link" }; }
    }
  }
  if ("plan" in body) {
    if (!(PROVIDER_PLANS as readonly string[]).includes(String(body.plan))) return { ok: false, error: "plan is free or paid" };
    out.plan = body.plan as ProviderPlan;
  }
  if ("credentialRef" in body) {
    const ref = body.credentialRef;
    if (ref == null || ref === "") out.credentialRef = null;
    else if (typeof ref !== "string" || looksLikeSecret(ref)) return { ok: false, error: `credentialRef: ${SECRET_REFUSAL}` };
    else if (!CREDENTIAL_REF.test(ref)) return { ok: false, error: "credentialRef is the name of a Worker secret in UPPER_SNAKE_CASE, like KLING_API_KEY, never the key itself" };
    else out.credentialRef = ref;
  }
  if ("monthlyBudgetPence" in body) {
    const b = body.monthlyBudgetPence;
    if (typeof b !== "number" || !Number.isInteger(b) || b < 0 || b > 100_000_000) return { ok: false, error: "monthlyBudgetPence is a whole number of pence, 0 or more" };
    out.monthlyBudgetPence = b;
  }
  if ("archived" in body) {
    if (typeof body.archived !== "boolean") return { ok: false, error: "archived must be true or false" };
    out.archived = body.archived;
  }
  return { ok: true, value: out };
}

/** True when this change would allow spending: only a signed-in person may make it. */
export function allowsSpend(before: { plan: ProviderPlan; monthlyBudgetPence: number } | null, change: ContentProviderInput): boolean {
  const plan = change.plan ?? before?.plan ?? "free";
  const budget = change.monthlyBudgetPence ?? before?.monthlyBudgetPence ?? 0;
  const wasSpend = before ? before.plan === "paid" || before.monthlyBudgetPence > 0 : false;
  const raises = budget > (before?.monthlyBudgetPence ?? 0) || (plan === "paid" && before?.plan !== "paid");
  return (plan === "paid" || budget > 0) && (!wasSpend || raises);
}

// ---- Costs ----------------------------------------------------------------------

export interface CostInput { provider: string; amountPence: number; spentOn: string; itemId: string | null; assetId: string | null; promptId: string | null; note: string | null }

export function parseCost(input: unknown, today = new Date().toISOString().slice(0, 10)): Parse<CostInput> {
  const body = asRecord(input);
  if (!body) return { ok: false, error: "send a JSON object" };
  const bad = only(body, ["provider", "amountPence", "spentOn", "itemId", "assetId", "promptId", "note"]);
  if (bad) return { ok: false, error: bad };
  const provider = typeof body.provider === "string" ? body.provider.trim().toLowerCase() : "";
  if (!provider) return { ok: false, error: "provider is required" };
  const amount = body.amountPence;
  if (typeof amount !== "number" || !Number.isInteger(amount) || amount < 0 || amount > 10_000_000) return { ok: false, error: "amountPence is a whole number of pence, 0 or more" };
  const spentOn = body.spentOn == null ? today : String(body.spentOn);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(spentOn) || Number.isNaN(Date.parse(`${spentOn}T00:00:00Z`))) return { ok: false, error: "spentOn must be a date like 2027-01-31" };
  if (spentOn > today) return { ok: false, error: "spentOn is in the future: record a cost once it is spent" };
  const ref = (key: string, re: RegExp, label: string): Parse<string | null> => {
    const v = body[key];
    if (v == null || v === "") return { ok: true, value: null };
    const s = String(v).trim().toUpperCase();
    return re.test(s) ? { ok: true, value: s } : { ok: false, error: `${key} must be ${label}` };
  };
  const item = ref("itemId", /^CNT-\d+$/, "a content id like CNT-12");
  const asset = ref("assetId", /^ASSET-\d+$/, "a library id like ASSET-3");
  const prompt = ref("promptId", /^PRM-\d+$/, "a prompt id like PRM-2");
  for (const r of [item, asset, prompt]) if (!r.ok) return r;
  const note = textField(body, "note", 1000);
  if (!note.ok) return note;
  return { ok: true, value: { provider, amountPence: amount, spentOn, itemId: (item as { value: string | null }).value, assetId: (asset as { value: string | null }).value,
    promptId: (prompt as { value: string | null }).value, note: note.value ?? null } };
}

/** How a provider stands against its budget this month. */
export function budgetStatus(plan: ProviderPlan, budgetPence: number, spentPence: number) {
  const over = spentPence > budgetPence;
  return {
    budgetPence, spentPence, remainingPence: Math.max(0, budgetPence - spentPence), over,
    warning: over ? (plan === "free" && budgetPence === 0 ? "Money was spent on a free-only provider. Spending needs Humza's approval." : "Over this month's budget.")
      : budgetPence > 0 && spentPence >= budgetPence * 0.8 ? "80% or more of this month's budget is used." : null,
  };
}

export function formatPence(pence: number): string {
  return `£${(pence / 100).toFixed(2)}`;
}
