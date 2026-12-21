import { describe, expect, it } from "vitest";
import {
  LIBRARY_LIMITS, assetIpFlags, assetKindOf, assetQaFlags, checkAssetUrl, chooseStorage, linkSource, parseAssetDraft, renameTag, titleFromFilename,
} from "../src/index.ts";

describe("content library rules (PRJ-1837)", () => {
  it("works out the kind from the MIME type, then the extension", () => {
    expect(assetKindOf("video/mp4", "x.bin")).toBe("video");
    expect(assetKindOf("", "turnaround.PNG")).toBe("image");
    expect(assetKindOf("application/octet-stream", "voice.wav")).toBe("audio");
    expect(assetKindOf(null, "mystery")).toBe("other");
  });

  it("makes a readable title from a filename", () => {
    expect(titleFromFilename("C:\\renders\\Moonlit_ruins-duel  v3.mp4")).toBe("Moonlit ruins duel v3");
    expect(titleFromFilename(".mp4")).toBe("Untitled");
  });

  it("accepts only public https links without credentials", () => {
    expect(checkAssetUrl("https://drive.google.com/file/d/abc/view")).toMatchObject({ ok: true, host: "drive.google.com" });
    expect(checkAssetUrl("http://example.com/a.mp4").ok).toBe(false);
    expect(checkAssetUrl("https://user:pw@example.com/a.mp4").ok).toBe(false);
    expect(checkAssetUrl("https://localhost/a.mp4").ok).toBe(false);
    expect(checkAssetUrl("https://192.168.1.4/a.mp4").ok).toBe(false);
    expect(checkAssetUrl("not a url").ok).toBe(false);
    expect(linkSource("youtu.be")).toBe("YouTube");
    expect(linkSource("drive.google.com")).toBe("Google Drive");
  });

  it("flags video frame rate until it is measured on the actual file", () => {
    expect(assetQaFlags("video", {}, 10)).toContain("Frame rate not checked on the actual file");
    expect(assetQaFlags("video", { fpsClaimed: 60 }, 10)[0]).toMatch(/claimed as 60 fps but not checked/);
    expect(assetQaFlags("video", { fpsMeasured: 10, fpsClaimed: 60 }, 10)).toEqual(expect.arrayContaining([
      "Measured 10 fps: will look laggy", "Claimed 60 fps but measured 10 fps",
    ]));
    expect(assetQaFlags("video", { fpsMeasured: 60, fpsClaimed: 60, width: 1080, height: 1920 }, 10)).toEqual([]);
    expect(assetQaFlags("video", { fpsMeasured: 30, width: 480, height: 854 }, 10)).toEqual(["Low resolution (480×854)"]);
    expect(assetQaFlags("image", { width: 300, height: 300 }, 0)).toEqual(["Small image (300×300)", "Empty file"]);
  });

  it("parses import metadata with everything optional and refuses unknown or unsafe values", () => {
    expect(parseAssetDraft({})).toEqual({ ok: true, value: {} });
    const parsed = parseAssetDraft({ title: " Duel ", tags: ["kling", "Kling", " duel "], owner: "Turtwig", costPence: 120, media: { durationSeconds: 8.04, fpsClaimed: 60 } });
    expect(parsed).toEqual({ ok: true, value: { title: "Duel", tags: ["kling", "duel"], owner: "muse", costPence: 120, media: { durationSeconds: 8.04, fpsClaimed: 60 } } });
    expect(parseAssetDraft({ colour: "red" })).toMatchObject({ ok: false });
    expect(parseAssetDraft({ kind: "hologram" })).toMatchObject({ ok: false });
    expect(parseAssetDraft({ rightsOrigin: "fan-inspired", ipRisk: "none" })).toMatchObject({ ok: false });
    expect(parseAssetDraft({ media: { fpsMeasured: 60 } })).toMatchObject({ ok: false, error: expect.stringMatching(/fpsMethod/) });
    expect(parseAssetDraft({ media: { fpsMeasured: 59.94, fpsMethod: "ffprobe r_frame_rate" } })).toMatchObject({ ok: true });
    expect(parseAssetDraft({ costPence: 1.5 })).toMatchObject({ ok: false });
  });

  it("keeps rights and IP visible", () => {
    expect(assetIpFlags({ rightsOrigin: "fan-inspired", rightsStatus: "unchecked", ipRisk: "medium", franchises: ["Persona"] })[0]).toMatch(/Persona/);
    expect(assetIpFlags({ rightsOrigin: "original", rightsStatus: "cleared", ipRisk: "none", franchises: [] })).toEqual([]);
  });

  it("renames and merges tags without duplicates", () => {
    expect(renameTag(["Kling", "duel", "kling 2"], "kling", "kling 2")).toEqual(["kling 2", "duel"]);
    expect(renameTag(["a", "b"], "c", "d")).toEqual(["a", "b"]);
  });

  it("chooses storage honestly: R2 when bound, small files in Postgres under a quota, else a link", () => {
    expect(chooseStorage(50 * 1048576, { r2: true, postgresUsedBytes: 0 })).toEqual({ ok: true, storage: "r2" });
    expect(chooseStorage(200 * 1048576, { r2: true, postgresUsedBytes: 0 })).toMatchObject({ ok: false, status: 413 });
    expect(chooseStorage(1024, { r2: false, postgresUsedBytes: 0 })).toEqual({ ok: true, storage: "postgres" });
    expect(chooseStorage(6 * 1048576, { r2: false, postgresUsedBytes: 0 })).toMatchObject({ ok: false, error: expect.stringMatching(/link/) });
    expect(chooseStorage(1024, { r2: false, postgresUsedBytes: LIBRARY_LIMITS.postgresQuotaBytes })).toMatchObject({ ok: false });
  });
});
