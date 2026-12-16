import { describe, expect, it } from "vitest";
import {
  parseExpectedUpdatedAt,
  parseIdempotencyKey,
  parseIfMatchUpdatedAt,
  parseTicketPatch,
  updatedAtMatches,
} from "../src/index.ts";

describe("idempotency + optimistic concurrency parsing (PRJ-628)", () => {
  it("accepts printable keys and rejects absent/oversized/spaced ones", () => {
    expect(parseIdempotencyKey("550e8400-e29b-41d4-a716-446655440000")).toBe(
      "550e8400-e29b-41d4-a716-446655440000",
    );
    expect(parseIdempotencyKey(null)).toBeNull();
    expect(parseIdempotencyKey("")).toBeNull();
    expect(parseIdempotencyKey("has spaces")).toBeNull();
    expect(parseIdempotencyKey("x".repeat(201))).toBeNull();
  });

  it("parses If-Match as bare, quoted, weak or wildcard", () => {
    const at = "2026-12-16T13:29:36.062Z";
    expect(parseIfMatchUpdatedAt(at)).toBe(at);
    expect(parseIfMatchUpdatedAt(`"${at}"`)).toBe(at);
    expect(parseIfMatchUpdatedAt(`W/"${at}"`)).toBe(at);
    expect(parseIfMatchUpdatedAt("*")).toBe("*");
    expect(parseIfMatchUpdatedAt("not-a-date")).toBeNull();
    expect(parseIfMatchUpdatedAt(null)).toBeNull();
  });

  it("matches instants by value across offsets", () => {
    expect(updatedAtMatches("2026-12-16T13:00:00.000Z", "2026-12-16T14:00:00.000+01:00")).toBe(true);
    expect(updatedAtMatches("2026-12-16T13:00:00.000Z", "2026-12-16T13:00:01.000Z")).toBe(false);
    expect(updatedAtMatches("*", "2026-12-16T13:00:00.000Z")).toBe(true);
    expect(updatedAtMatches("*", null)).toBe(false);
    expect(parseExpectedUpdatedAt("2026-12-16T13:00:00Z")).toBe("2026-12-16T13:00:00.000Z");
    expect(parseExpectedUpdatedAt(42)).toBeNull();
  });

  it("parses expectedUpdatedAt as a precondition, not an update", () => {
    const ok = parseTicketPatch(
      { status: "done", expectedUpdatedAt: "2026-12-16T13:00:00Z" },
      "muse",
    );
    expect(ok.ok).toBe(true);
    if (ok.ok) expect(ok.value.expectedUpdatedAt).toBe("2026-12-16T13:00:00.000Z");
    expect(parseTicketPatch({ expectedUpdatedAt: "2026-12-16T13:00:00Z" }, "muse").ok).toBe(false);
    expect(parseTicketPatch({ status: "done", expectedUpdatedAt: "junk" }, "muse").ok).toBe(false);
  });
});
