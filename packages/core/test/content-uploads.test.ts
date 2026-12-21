import { describe, expect, it } from "vitest";
import { UPLOAD_LIMITS, contentTypeOf, parseManifest, parseUploadInit, partCount, partSize } from "../src/index.ts";

const SHA = "a".repeat(64);
const MB = 1024 * 1024;

describe("chunked uploads for agents (PRJ-1848)", () => {
  it("splits a file into 5 MiB parts with a shorter last part", () => {
    expect(partCount(1)).toBe(1);
    expect(partCount(5 * MB)).toBe(1);
    expect(partCount(98 * MB)).toBe(20);
    expect(partSize(98 * MB, 1)).toBe(5 * MB);
    expect(partSize(98 * MB, 20)).toBe(3 * MB);
    expect(partSize(98 * MB, 21)).toBeNull();
    expect(partSize(62_000, 1)).toBe(62_000);
  });

  it("reads a manifest entry, folding top-level media into media", () => {
    const parsed = parseUploadInit({ filename: "stef-sheet.png", sizeBytes: 62_000, sha256: SHA.toUpperCase(), title: "Stef sheet", width: 2048, height: 1024,
      characterSheet: { character: "CHAR-2" }, rightsOrigin: "original", collection: "COL-1" });
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.value.sha256).toBe(SHA);
    expect(parsed.value.contentType).toBe("image/png");
    expect(parsed.value.collection).toBe("COL-1");
    expect(parsed.value.characterSheet).toEqual({ character: "CHAR-2", slot: "other", label: "Character sheet" });
    expect(parsed.value.draft).toMatchObject({ title: "Stef sheet", role: "character-sheet", rightsOrigin: "original", media: { width: 2048, height: 1024 } });
  });

  it("treats fps as measured on the file", () => {
    const parsed = parseUploadInit({ filename: "duel.mp4", sizeBytes: 40 * MB, sha256: SHA, fps: 60, fpsMethod: "ffprobe", durationSeconds: 14.5 });
    expect(parseUploadInit({ filename: "duel.mp4", sizeBytes: 40 * MB, sha256: SHA, fps: 60 })).toMatchObject({ ok: false });
    expect(parsed.ok && parsed.value.draft.media).toMatchObject({ fpsMeasured: 60, durationSeconds: 14.5 });
  });

  it("refuses what cannot be checked", () => {
    expect(parseUploadInit({ filename: "a.mp4", sizeBytes: 10, sha256: "abc" })).toMatchObject({ ok: false });
    expect(parseUploadInit({ filename: "a.mp4", sha256: SHA })).toMatchObject({ ok: false });
    expect(parseUploadInit({ filename: "a.mp4", sizeBytes: UPLOAD_LIMITS.maxBytes + 1, sha256: SHA })).toMatchObject({ ok: false });
    expect(parseUploadInit({ sizeBytes: 10, sha256: SHA })).toMatchObject({ ok: false });
    expect(parseUploadInit({ filename: "a.png", sizeBytes: 10, sha256: SHA, characterSheet: { character: "CHAR-2", slot: "hat" } })).toMatchObject({ ok: false });
    expect(parseUploadInit({ filename: "a.png", sizeBytes: 10, sha256: SHA, rightsOrigin: "stolen" })).toMatchObject({ ok: false });
  });

  it("starts a file listed twice only once and caps a manifest", () => {
    const parsed = parseManifest({ files: [{ filename: "a.png", sizeBytes: 10, sha256: SHA }, { filename: "a-copy.png", sizeBytes: 10, sha256: SHA }] });
    expect(parsed.ok && parsed.value.files.length).toBe(1);
    expect(parsed.ok && parsed.value.repeated).toEqual(["a-copy.png"]);
    expect(parseManifest({ files: [] })).toMatchObject({ ok: false });
    expect(parseManifest({ files: Array.from({ length: 51 }, () => ({})) })).toMatchObject({ ok: false });
    expect(contentTypeOf("x.MOV")).toBe("video/quicktime");
  });
});
