/**
 * Effort & scope estimation fields for tickets.
 *
 * All fields are optional (nullable) and complement the existing integer
 * `estimate` (story points) column on `issues`.
 */

export const TICKET_DIFFICULTIES = [
  "trivial",
  "easy",
  "medium",
  "hard",
  "very_hard",
  "extreme",
] as const;

export type TicketDifficulty = (typeof TICKET_DIFFICULTIES)[number];

export const TICKET_DIFFICULTY_OPTIONS: readonly {
  id: TicketDifficulty;
  label: string;
  description: string;
  rank: number;
}[] = [
  { id: "trivial", label: "Trivial", description: "Routine tweak, minimal thought", rank: 1 },
  { id: "easy", label: "Easy", description: "Straightforward change with clear path", rank: 2 },
  { id: "medium", label: "Medium", description: "Moderate logic or multi-file work", rank: 3 },
  { id: "hard", label: "Hard", description: "Challenging design or tricky edge cases", rank: 4 },
  { id: "very_hard", label: "Very hard", description: "Deep systems work or high coordination", rank: 5 },
  { id: "extreme", label: "Extreme", description: "Breakthrough or major architectural effort", rank: 6 },
];

export const TICKET_COMPLEXITIES = [
  "low",
  "moderate",
  "high",
  "very_high",
] as const;

export type TicketComplexity = (typeof TICKET_COMPLEXITIES)[number];

export const TICKET_COMPLEXITY_OPTIONS: readonly {
  id: TicketComplexity;
  label: string;
  description: string;
  rank: number;
}[] = [
  { id: "low", label: "Low", description: "Isolated, well-understood code", rank: 1 },
  { id: "moderate", label: "Moderate", description: "Touches a few modules or contracts", rank: 2 },
  { id: "high", label: "High", description: "Cross-cutting logic or stateful behavior", rank: 3 },
  { id: "very_high", label: "Very high", description: "Concurrency, security, or core architecture", rank: 4 },
];

export const TICKET_TSHIRT_SIZES = ["xs", "s", "m", "l", "xl", "xxl"] as const;

export type TicketTShirtSize = (typeof TICKET_TSHIRT_SIZES)[number];

export const TICKET_TSHIRT_SIZE_OPTIONS: readonly {
  id: TicketTShirtSize;
  label: string;
  description: string;
  rank: number;
}[] = [
  { id: "xs", label: "XS", description: "Under an hour", rank: 1 },
  { id: "s", label: "S", description: "A few hours", rank: 2 },
  { id: "m", label: "M", description: "About a day", rank: 3 },
  { id: "l", label: "L", description: "A few days", rank: 4 },
  { id: "xl", label: "XL", description: "About a week", rank: 5 },
  { id: "xxl", label: "XXL", description: "Multiple weeks — consider splitting", rank: 6 },
];

export const TICKET_UNCERTAINTIES = ["low", "medium", "high"] as const;

export type TicketUncertainty = (typeof TICKET_UNCERTAINTIES)[number];

export const TICKET_UNCERTAINTY_OPTIONS: readonly {
  id: TicketUncertainty;
  label: string;
  description: string;
  rank: number;
}[] = [
  { id: "low", label: "Low", description: "Requirements & approach are clear", rank: 1 },
  { id: "medium", label: "Medium", description: "Some open questions or dependencies", rank: 2 },
  { id: "high", label: "High", description: "Significant unknowns — spike may help", rank: 3 },
];

export const TICKET_EFFORT_LIMITS = {
  maxHours: 10_000,
  notes: 500,
} as const;

function normalizeEnumKey(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const key = value.trim().toLowerCase().replace(/[\s-]+/g, "_");
  return key || null;
}

export function isTicketDifficulty(value: unknown): value is TicketDifficulty {
  return typeof value === "string" && (TICKET_DIFFICULTIES as readonly string[]).includes(value);
}

export function parseTicketDifficulty(value: unknown): TicketDifficulty | null {
  const key = normalizeEnumKey(value);
  if (!key) return null;
  return isTicketDifficulty(key) ? key : null;
}

export function ticketDifficultyLabel(value: string | null | undefined): string {
  return TICKET_DIFFICULTY_OPTIONS.find((opt) => opt.id === value)?.label ?? value ?? "";
}

export function isTicketComplexity(value: unknown): value is TicketComplexity {
  return typeof value === "string" && (TICKET_COMPLEXITIES as readonly string[]).includes(value);
}

export function parseTicketComplexity(value: unknown): TicketComplexity | null {
  const key = normalizeEnumKey(value);
  if (!key) return null;
  return isTicketComplexity(key) ? key : null;
}

export function ticketComplexityLabel(value: string | null | undefined): string {
  return TICKET_COMPLEXITY_OPTIONS.find((opt) => opt.id === value)?.label ?? value ?? "";
}

export function isTicketTShirtSize(value: unknown): value is TicketTShirtSize {
  return typeof value === "string" && (TICKET_TSHIRT_SIZES as readonly string[]).includes(value);
}

export function parseTicketTShirtSize(value: unknown): TicketTShirtSize | null {
  const key = normalizeEnumKey(value);
  if (!key) return null;
  return isTicketTShirtSize(key) ? key : null;
}

export function ticketTShirtSizeLabel(value: string | null | undefined): string {
  return TICKET_TSHIRT_SIZE_OPTIONS.find((opt) => opt.id === value)?.label ?? (value ? value.toUpperCase() : "");
}

export function isTicketUncertainty(value: unknown): value is TicketUncertainty {
  return typeof value === "string" && (TICKET_UNCERTAINTIES as readonly string[]).includes(value);
}

export function parseTicketUncertainty(value: unknown): TicketUncertainty | null {
  const key = normalizeEnumKey(value);
  if (!key) return null;
  return isTicketUncertainty(key) ? key : null;
}

export function ticketUncertaintyLabel(value: string | null | undefined): string {
  return TICKET_UNCERTAINTY_OPTIONS.find((opt) => opt.id === value)?.label ?? value ?? "";
}

/**
 * Format hours concisely for badges and tables:
 * - `0.5` -> `"30m"`
 * - `1.5` -> `"1.5h"`
 * - `8`   -> `"8h"`
 * - `16`  -> `"16h"`
 */
export function formatEffortHours(hours: number | null | undefined): string {
  if (hours == null || !Number.isFinite(hours) || hours < 0) return "";
  if (hours === 0) return "0h";
  if (hours < 1) {
    const minutes = Math.round(hours * 60);
    return `${minutes}m`;
  }
  const rounded = Math.round(hours * 100) / 100;
  return `${rounded}h`;
}

/** Format a compact effort summary such as `"M · Hard · 4h"` when any field is set. */
export function formatEffortSummary(effort: {
  difficulty?: string | null;
  tShirtSize?: string | null;
  estimatedHours?: number | null;
  complexity?: string | null;
}): string {
  const parts: string[] = [];
  if (effort.tShirtSize) parts.push(ticketTShirtSizeLabel(effort.tShirtSize));
  if (effort.difficulty) parts.push(ticketDifficultyLabel(effort.difficulty));
  if (effort.estimatedHours != null) parts.push(formatEffortHours(effort.estimatedHours));
  if (effort.complexity) parts.push(`${ticketComplexityLabel(effort.complexity)} complexity`);
  return parts.join(" · ");
}

/** Parse a nullable numeric hour value in `[0, maxHours]`. Accepts finite numbers or decimal strings. */
export function parseEffortHoursValue(
  value: unknown,
  field: string,
): { ok: true; value: number | null } | { ok: false; status: 400; error: string } {
  if (value == null || value === "") return { ok: true, value: null };
  const parsed =
    typeof value === "string" && /^\d+(?:\.\d+)?$/.test(value.trim()) ? Number(value.trim()) : value;
  if (
    typeof parsed !== "number" ||
    !Number.isFinite(parsed) ||
    parsed < 0 ||
    parsed > TICKET_EFFORT_LIMITS.maxHours
  ) {
    return { ok: false, status: 400, error: `${field} must be a number 0-${TICKET_EFFORT_LIMITS.maxHours}` };
  }
  return { ok: true, value: Math.round(parsed * 100) / 100 };
}
