import { calendarDay, DEFAULT_TIME_ZONE, resolveTimeZone } from "./metrics.ts";

export type RangeKey = "7d" | "30d" | "90d" | "year" | "all" | "custom";

export interface ResolvedScope {
  range: RangeKey;
  /** Inclusive start. Null means unbounded. */
  from: string | null;
  /** Exclusive end. Null means unbounded. */
  to: string | null;
  agent: string | null;
  timeZone: string;
}

const RANGE_KEYS = new Set<RangeKey>(["7d", "30d", "90d", "year", "all", "custom"]);

function shiftDay(isoDate: string, days: number): string {
  const date = new Date(`${isoDate}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function dateOnly(value: string | null | undefined): string | null {
  if (!value) return null;
  const match = /^(\d{4}-\d{2}-\d{2})/.exec(value.trim());
  return match?.[1] ?? null;
}

/** UTC instant of midnight on a calendar day in `timeZone`. */
export function startOfZonedDay(day: string, timeZone = DEFAULT_TIME_ZONE): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) throw new Error("expected YYYY-MM-DD");
  let utc = Date.parse(`${day}T00:00:00.000Z`);
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const local = calendarDay(new Date(utc), timeZone);
    const parts = new Intl.DateTimeFormat("en-GB", {
      timeZone,
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hourCycle: "h23",
    }).formatToParts(new Date(utc));
    const read = (type: Intl.DateTimeFormatPartTypes) => parts.find((part) => part.type === type)?.value ?? "00";
    let hour = read("hour");
    if (hour === "24") hour = "00";
    const asUtc = Date.parse(`${local}T${hour}:${read("minute")}:${read("second")}.000Z`);
    const target = Date.parse(`${day}T00:00:00.000Z`);
    const delta = asUtc - target;
    if (delta === 0) break;
    utc -= delta;
  }
  return new Date(utc).toISOString();
}

/**
 * Shared dashboard window. Presets are calendar days in the workspace zone and include today.
 * Custom `from` / `to` are inclusive dates.
 */
export function resolveScope(
  input: {
    range?: string | null;
    from?: string | null;
    to?: string | null;
    agent?: string | null;
    timeZone?: string | null;
  },
  now = new Date(),
): ResolvedScope {
  const timeZone = resolveTimeZone(input.timeZone);
  const agent = input.agent?.trim() ? input.agent.trim() : null;
  const today = calendarDay(now, timeZone);
  const requested = input.range && RANGE_KEYS.has(input.range as RangeKey)
    ? (input.range as RangeKey)
    : input.from || input.to
      ? "custom"
      : "all";
  if (requested === "all") return { range: "all", from: null, to: null, agent, timeZone };
  if (requested === "year") {
    return {
      range: "year",
      from: startOfZonedDay(`${today.slice(0, 4)}-01-01`, timeZone),
      to: startOfZonedDay(shiftDay(today, 1), timeZone),
      agent,
      timeZone,
    };
  }
  if (requested === "custom") {
    const fromDay = dateOnly(input.from);
    const toDay = dateOnly(input.to);
    return {
      range: "custom",
      from: fromDay ? startOfZonedDay(fromDay, timeZone) : null,
      to: toDay ? startOfZonedDay(shiftDay(toDay, 1), timeZone) : null,
      agent,
      timeZone,
    };
  }
  const days = requested === "7d" ? 7 : requested === "90d" ? 90 : 30;
  return {
    range: requested,
    from: startOfZonedDay(shiftDay(today, 1 - days), timeZone),
    to: startOfZonedDay(shiftDay(today, 1), timeZone),
    agent,
    timeZone,
  };
}
