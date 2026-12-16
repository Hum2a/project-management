import { describe, expect, it } from "vitest";
import { attachmentProblem, formatBytes } from "./attachments";

describe("attachmentProblem (PRJ-631)", () => {
  it("accepts allow-listed files within the cap", () => {
    expect(attachmentProblem({ name: "shot.png", size: 1024 })).toBeNull();
    expect(attachmentProblem({ name: "run.log", size: 5 * 1024 * 1024 })).toBeNull();
  });
  it("rejects empty, oversized and unsupported files", () => {
    expect(attachmentProblem({ name: "a.txt", size: 0 })).toContain("empty");
    expect(attachmentProblem({ name: "a.txt", size: 5 * 1024 * 1024 + 1 })).toContain("5 MB");
    expect(attachmentProblem({ name: "a.exe", size: 10 })).toContain("Unsupported");
    expect(attachmentProblem({ name: "a.html", size: 10 })).toContain("Unsupported");
  });
  it("formats sizes", () => {
    expect(formatBytes(512)).toBe("512 B");
    expect(formatBytes(2048)).toBe("2.0 KB");
    expect(formatBytes(3 * 1024 * 1024)).toBe("3.0 MB");
  });
});
