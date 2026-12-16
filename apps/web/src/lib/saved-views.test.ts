import { describe, expect, it } from "vitest";
import { mergeSavedViews } from "@/lib/saved-views";
import type { SavedView } from "@/lib/types";

const view = (id: string, name = id): SavedView => ({ id, name, query: "", pinned: false } as SavedView);

describe("mergeSavedViews", () => {
  it("keeps a just-created local view missing from a stale fetch", () => {
    expect(mergeSavedViews([], [view("new", "Grok blocked")]).map((v) => v.name)).toEqual(["Grok blocked"]);
    expect(mergeSavedViews([view("a")], [view("a"), view("new")]).map((v) => v.id)).toEqual(["a", "new"]);
  });

  it("remote order and fields win for shared ids", () => {
    const merged = mergeSavedViews([view("b", "Remote B"), view("a")], [view("a"), view("b", "Local B")]);
    expect(merged.map((v) => v.id)).toEqual(["b", "a"]);
    expect(merged[0]?.name).toBe("Remote B");
  });

  it("empty inputs stay empty", () => {
    expect(mergeSavedViews([], [])).toEqual([]);
  });
});
