import { describe, expect, it } from "vitest";
import {
  ATTACHMENT_LIMITS,
  attachmentDisposition,
  attachmentMarkdown,
  decodeBase64Attachment,
  encodeBase64,
  safeAttachmentFilename,
  sniffAttachmentType,
  validateAttachment,
} from "../src/attachments.ts";

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2]);
const GIF = new TextEncoder().encode("GIF89a....");
const WEBP = new Uint8Array([...new TextEncoder().encode("RIFF"), 0, 0, 0, 0, ...new TextEncoder().encode("WEBP")]);
const text = (value: string) => new TextEncoder().encode(value);

describe("validateAttachment (PRJ-631)", () => {
  it("accepts allow-listed images whose contents match the extension", () => {
    expect(validateAttachment("shot.png", "image/png", PNG)).toMatchObject({ ok: true, contentType: "image/png" });
    expect(validateAttachment("shot.jpg", "image/jpeg", JPEG)).toMatchObject({ ok: true });
    expect(validateAttachment("anim.gif", "image/gif", GIF)).toMatchObject({ ok: true });
    expect(validateAttachment("pic.webp", "image/webp", WEBP)).toMatchObject({ ok: true });
  });

  it("accepts text, markdown, json, log and diff", () => {
    for (const name of ["a.txt", "a.md", "a.log", "a.diff", "a.patch"]) {
      expect(validateAttachment(name, "text/plain", text("hello\n"))).toMatchObject({ ok: true });
    }
    expect(validateAttachment("a.json", "application/json", text('{"a":1}'))).toMatchObject({ ok: true });
    expect(validateAttachment("a.json", "application/json", text("{nope"))).toMatchObject({ ok: false, status: 400 });
  });

  it("rejects executables, HTML and SVG outright", () => {
    for (const name of ["x.exe", "x.sh", "x.html", "x.svg", "x.js", "x.zip", "noext"]) {
      expect(validateAttachment(name, "application/octet-stream", text("hi"))).toMatchObject({ ok: false, status: 415 });
    }
  });

  it("rejects content/extension mismatches (renamed payloads)", () => {
    expect(validateAttachment("fake.png", "image/png", text("<script>alert(1)</script>"))).toMatchObject({ ok: false, status: 415 });
    expect(validateAttachment("fake.txt", "text/plain", PNG)).toMatchObject({ ok: false, status: 415 });
    expect(validateAttachment("fake.png", "text/html", PNG)).toMatchObject({ ok: false, status: 415 });
    expect(validateAttachment("bin.txt", "text/plain", new Uint8Array([65, 0, 66]))).toMatchObject({ ok: false, status: 415 });
  });

  it("enforces empty and size limits", () => {
    expect(validateAttachment("a.txt", "text/plain", new Uint8Array())).toMatchObject({ ok: false, status: 400 });
    const big = new Uint8Array(ATTACHMENT_LIMITS.maxBytes + 1).fill(97);
    expect(validateAttachment("a.txt", "text/plain", big)).toMatchObject({ ok: false, status: 413 });
  });

  it("strips path traversal from filenames", () => {
    expect(safeAttachmentFilename("../../etc/passwd.txt")).toBe("passwd.txt");
    expect(safeAttachmentFilename("..\\..\\evil.png")).toBe("evil.png");
    expect(safeAttachmentFilename("...hidden.txt")).toBe("hidden.txt");
    expect(safeAttachmentFilename("")).toBeNull();
    expect(validateAttachment("../shot.png", "image/png", PNG)).toMatchObject({ ok: true, filename: "shot.png" });
  });
});

describe("attachment helpers", () => {
  it("sniffs image magic bytes", () => {
    expect(sniffAttachmentType(PNG)).toBe("image/png");
    expect(sniffAttachmentType(text("plain"))).toBeNull();
  });

  it("round-trips base64 and rejects junk/oversized input", () => {
    expect(decodeBase64Attachment(encodeBase64(PNG))).toEqual(PNG);
    expect(decodeBase64Attachment("data:image/png;base64," + encodeBase64(PNG))).toEqual(PNG);
    expect(decodeBase64Attachment("!!!not base64!!!")).toBeNull();
    expect(decodeBase64Attachment("A".repeat(ATTACHMENT_LIMITS.payloadBytes))).toBeNull();
    expect(decodeBase64Attachment(42)).toBeNull();
  });

  it("only images may inline; text always downloads", () => {
    expect(attachmentDisposition("a.png", "image/png", true)).toContain("inline;");
    expect(attachmentDisposition("a.png", "image/png", false)).toContain("attachment;");
    expect(attachmentDisposition("a.txt", "text/plain", true)).toContain("attachment;");
    expect(attachmentDisposition('a"b.txt', "text/plain", true)).not.toContain('a"b');
  });

  it("builds copy-markdown snippets", () => {
    expect(attachmentMarkdown("shot.png", "/api/attachments/x", "image/png")).toBe("![shot.png](/api/attachments/x)");
    expect(attachmentMarkdown("log.txt", "/api/attachments/x", "text/plain")).toBe("[log.txt](/api/attachments/x)");
  });
});
