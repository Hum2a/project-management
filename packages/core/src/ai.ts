/** Workers AI instruct model. The binding needs no API key. */
export const WORKERS_AI_MODEL = "@cf/meta/llama-3.3-70b-instruct-fp8-fast";

/** Hard stop so a busy day cannot exhaust the Workers AI free tier. Cache hits do not count. */
export const AI_DAILY_CALL_CAP = 24;

/** Site-wide ceiling across every account (PRJ-774): invited accounts cannot multiply free-tier use. */
export const AI_SITE_DAILY_CALL_CAP = 48;

export const AI_CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export const AI_GENERATED_LABEL = "AI-generated";

const SYSTEM = [
  "You summarise a project archive for its owner.",
  "Use only the JSON facts. Do not invent issues, people, counts, or dates.",
  "Every digit you write must appear in the JSON.",
  "Write two to four short sentences.",
  "Do not mention that you are a model, and do not write SQL.",
].join(" ");

export function summaryPrompt(facts: unknown): { system: string; user: string } {
  return {
    system: SYSTEM,
    user: stableJson(facts),
  };
}

export function stableJson(value: unknown): string {
  return JSON.stringify(sortValue(value));
}

function sortValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortValue);
  if (value && typeof value === "object") {
    const record = value as Record<string, unknown>;
    const sorted: Record<string, unknown> = {};
    for (const key of Object.keys(record).sort()) sorted[key] = sortValue(record[key]);
    return sorted;
  }
  return value;
}

export async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

export function numbersInText(text: string): string[] {
  return text.match(/\d+/g) ?? [];
}

/** A narrative is usable when every number in it already appears in the facts. */
export function narrativeIsGrounded(narrative: string, facts: unknown): boolean {
  const clean = narrative.trim();
  if (clean.length === 0 || clean.length > 1200) return false;
  if (/```|\b(select|insert|update|delete|drop|alter)\b/i.test(clean)) return false;
  const allowed = new Set(numbersInText(stableJson(facts)));
  return numbersInText(clean).every((number) => allowed.has(number));
}

export function readAiText(result: unknown): string | null {
  if (typeof result === "string") return result.trim() || null;
  if (!result || typeof result !== "object") return null;
  const record = result as Record<string, unknown>;
  if (typeof record.response === "string" && record.response.trim()) return record.response.trim();
  const nested = record.result;
  if (nested && typeof nested === "object" && typeof (nested as { response?: unknown }).response === "string") {
    const text = (nested as { response: string }).response.trim();
    return text || null;
  }
  const choices = record.choices;
  if (Array.isArray(choices) && choices[0] && typeof choices[0] === "object") {
    const message = (choices[0] as { message?: { content?: unknown } }).message;
    if (typeof message?.content === "string" && message.content.trim()) return message.content.trim();
  }
  return null;
}

/** The nightly email includes an AI paragraph only when this var is the string "true". */
export function aiDigestParagraphEnabled(value: string | undefined): boolean {
  return value === "true";
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/**
 * Inserts a labeled paragraph into an already rendered digest.
 * This does not send mail. The caller decides whether a message goes out.
 */
export function insertAiParagraph(
  html: string,
  text: string,
  paragraph: string | null,
): { html: string; text: string } {
  const clean = paragraph?.replace(/\s+/g, " ").trim() ?? "";
  if (!clean) return { html, text };
  const block = `<div style="margin-top:16px;font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.5;color:#202124;"><div style="font-size:11px;letter-spacing:0.06em;text-transform:uppercase;color:#6b6f76;font-weight:600;">${AI_GENERATED_LABEL}</div><p style="margin:6px 0 0;">${escapeHtml(clean)}</p></div>`;
  const marker = "Open the dashboard";
  const index = html.indexOf(marker);
  const htmlOut = index === -1 ? `${html}${block}` : `${html.slice(0, index)}${block}${html.slice(index)}`;
  return { html: htmlOut, text: `${text.trimEnd()}\n\n${AI_GENERATED_LABEL}\n${clean}\n` };
}
