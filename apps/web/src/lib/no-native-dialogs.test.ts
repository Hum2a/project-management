import { describe, expect, it } from "vitest";

/** Catch window/global native blocking dialogs, including implicit window.confirm(). */
const NATIVE_DIALOG = /(?:^|[^A-Za-z0-9_$])(?:window\.|globalThis\.)?(?:alert|confirm|prompt)\s*\(/;

const sources = import.meta.glob("../**/*.{ts,tsx}", {
  query: "?raw",
  import: "default",
  eager: true,
}) as Record<string, string>;

describe("browser dialogs", () => {
  it("never calls native alert, confirm or prompt from UI code — use the modal confirm dialog", () => {
    const offenders: string[] = [];
    for (const [path, source] of Object.entries(sources)) {
      if (path.includes(".test.")) continue;
      const match = NATIVE_DIALOG.exec(source);
      if (!match) continue;
      const line = source.slice(0, match.index).split("\n").length;
      offenders.push(`${path}:${line} ${match[0].trim()}`);
    }
    expect(offenders).toEqual([]);
  });
});
