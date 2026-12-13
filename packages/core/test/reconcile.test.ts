import { describe, expect, it } from "vitest";
import { diffArchive } from "../src/reconcile.ts";

describe("reconciliation diff", () => {
  it("reports ids Linear has that the archive is missing or behind", () => {
    const diff = diffArchive(
      [
        { id: "a", updatedAt: "2026-06-02T00:00:00.000Z" },
        { id: "b", updatedAt: "2026-06-03T00:00:00.000Z" },
        { id: "c", updatedAt: "2026-06-01T00:00:00.000Z" },
      ],
      [
        { id: "b", updatedAt: "2026-06-01T00:00:00.000Z" },
        { id: "c", updatedAt: "2026-06-01T00:00:00.000Z" },
      ],
    );
    expect(diff.missingIds).toEqual(["a"]);
    expect(diff.staleIds).toEqual(["b"]);
  });
});
