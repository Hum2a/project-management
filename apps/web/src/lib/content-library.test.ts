import { describe, expect, it } from "vitest";
import { formatDuration, libraryQuery, mediaLine, uploadProblem, type ContentAsset } from "@/lib/content-library";
import { assetEditBody } from "@/lib/content-library-edit";

const asset = (over: Partial<ContentAsset> = {}): ContentAsset => ({
  id: "ASSET-1", number: 1, title: "Duel", kind: "video", role: "other", storage: "postgres", filename: "duel.mp4", contentType: "video/mp4",
  sizeBytes: 4_400_000, sha256: null, url: null, source: "Library", fileUrl: "/api/content/library/ASSET-1/file", downloadUrl: null,
  description: null, tags: ["kling"], characters: [], franchises: [], series: null, itemId: null, familyId: "ASSET-1", isCurrent: true, isFinal: false,
  provider: null, model: null, prompt: null, costPence: null, rightsOrigin: "unknown", rightsStatus: "unknown", ipRisk: "unknown", aiGenerated: null, owner: null,
  media: { durationSeconds: 5, width: 1080, height: 1920, fpsClaimed: 60 }, qaFlags: [], ipFlags: [], notes: null, version: 3, createdBy: "humza",
  createdAt: null, updatedAt: null, archivedAt: null, ...over,
});
const form = (values: Record<string, string>) => {
  const data = new FormData();
  for (const [key, value] of Object.entries(values)) data.set(key, value);
  return data;
};

describe("content library (web)", () => {
  it("builds list queries without empty filters", () => {
    expect(libraryQuery({})).toBe("limit=120");
    expect(libraryQuery({ q: " duel ", kind: "video", current: true, archived: "hide" })).toBe("q=duel&kind=video&current=1&limit=120");
    expect(libraryQuery({ archived: "only", collection: "COL-1" })).toBe("collection=COL-1&archived=only&limit=120");
  });
  it("formats media lines and never claims a frame rate that was not measured", () => {
    expect(formatDuration(65.4)).toBe("1:05");
    expect(mediaLine(asset())).toBe("0:05 · 1080×1920 · 4.2 MB");
    expect(mediaLine(asset({ media: { fpsMeasured: 59.94, fpsMethod: "ffprobe" } }))).toContain("59.94 fps measured");
  });
  it("explains why a file is too big for the storage in use", () => {
    expect(uploadProblem({ name: "a.mp4", size: 0 }, null)).toMatch(/empty/);
    expect(uploadProblem({ name: "a.mp4", size: 6 * 1024 * 1024 }, { mode: "postgres", maxFileBytes: 5 * 1024 * 1024 })).toMatch(/import it as a link/);
    expect(uploadProblem({ name: "a.mp4", size: 6 * 1024 * 1024 }, { mode: "r2", maxFileBytes: 95 * 1024 * 1024 })).toBeNull();
  });
  it("sends only changed fields with the version, and refuses a measured fps without a method", () => {
    expect(assetEditBody(asset(), form({ title: "Duel", tags: "kling" }))).toEqual({ body: null, error: null });
    expect(assetEditBody(asset(), form({ title: "Duel 2", tags: "kling, anime", series: "" })).body).toEqual({ title: "Duel 2", tags: ["kling", "anime"], expectedVersion: 3 });
    expect(assetEditBody(asset(), form({ fpsClaimed: "60", fpsMeasured: "10", fpsMethod: "" })).error).toMatch(/how the frame rate was measured/);
    expect(assetEditBody(asset(), form({ fpsClaimed: "60", fpsMeasured: "10", fpsMethod: "ffprobe" })).body).toEqual({ media: { fpsMeasured: 10, fpsMethod: "ffprobe" }, expectedVersion: 3 });
    expect(assetEditBody(asset(), form({ aiGenerated: "yes" })).body).toEqual({ aiGenerated: true, expectedVersion: 3 });
    expect(assetEditBody(asset(), form({ title: "" })).error).toMatch(/title/);
  });
});
