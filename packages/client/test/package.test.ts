import { readdirSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");

describe("@pm/client packaging", () => {
  it("has no runtime dependencies", () => {
    const manifest = JSON.parse(readFileSync(resolve(root, "package.json"), "utf8")) as Record<string, unknown>;
    expect(manifest.dependencies).toBeUndefined();
    expect(manifest.peerDependencies).toBeUndefined();
  });

  it("src only imports its own files (no packages, no node: builtins)", () => {
    for (const file of readdirSync(resolve(root, "src")).filter((name) => name.endsWith(".ts"))) {
      const source = readFileSync(resolve(root, "src", file), "utf8");
      for (const match of source.matchAll(/(?:from|import)\s+["']([^"']+)["']/g)) {
        expect(match[1], `${file} imports ${match[1]}`).toMatch(/^\.\//);
      }
    }
  });
});
