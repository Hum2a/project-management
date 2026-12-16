/**
 * Pure helpers for the notification bell (PRJ-617), kept out of the
 * component so the error copy and recommended-rule logic are unit
 * tested without a DOM.
 */

export interface BellRule {
  id: string;
  label: string;
  description: string;
  enabled: boolean;
  recommended?: boolean;
}

/** True when at least one recommended rule is still off. */
export function hasRecommendedOff(rules: readonly BellRule[]): boolean {
  return rules.some((rule) => rule.recommended && !rule.enabled);
}

/**
 * Visible, actionable copy for a failed bell request. A 401 must not
 * read as an ADMIN_TOKEN dead end: the header identity chip (board
 * token, or GitHub token + agent key) is enough.
 */
export function bellErrorMessage(error: unknown, action: string): string {
  const status =
    error && typeof error === "object" && "status" in error
      ? Number((error as { status: unknown }).status)
      : null;
  if (status === 401) {
    return `Could not ${action}: you are not signed in for writes. Use the identity chip in the header (board token, or GitHub token + agent key) — no admin token needed.`;
  }
  if (status === 429) {
    return `Could not ${action}: too many changes just now. Wait a minute and try again.`;
  }
  const detail = error instanceof Error && error.message ? ` (${error.message})` : "";
  return `Could not ${action}${detail}. Nothing was changed; try again.`;
}
