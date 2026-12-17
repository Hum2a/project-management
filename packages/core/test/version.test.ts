import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { APP_VERSION } from "../src/version.ts";

// PRJ-736: scripts/release.mjs must bump every workspace, including
// packages/client, and internal @pm/* references must not drift.
const PACKAGE_FILES = [
  "../../../package.json",
  "../../../apps/web/package.json",
  "../../../apps/worker/package.json",
  "../package.json",
  "../../client/package.json",
];

describe("workspace versions", () => {
  it("all package.json versions and internal refs match APP_VERSION", () => {
    for (const rel of PACKAGE_FILES) {
      const pkg = JSON.parse(readFileSync(new URL(rel, import.meta.url), "utf8")) as {
        version: string;
        dependencies?: Record<string, string>;
        devDependencies?: Record<string, string>;
      };
      expect(pkg.version, rel).toBe(APP_VERSION);
      for (const section of [pkg.dependencies, pkg.devDependencies]) {
        for (const internal of ["@pm/core", "@pm/client"]) {
          if (section?.[internal]) expect(section[internal], `${rel} ${internal}`).toBe(APP_VERSION);
        }
      }
    }
  });

  it("release script lists every workspace package file", () => {
    const script = readFileSync(new URL("../../../scripts/release.mjs", import.meta.url), "utf8");
    for (const rel of [
      "package.json",
      "apps/web/package.json",
      "apps/worker/package.json",
      "packages/core/package.json",
      "packages/client/package.json",
    ]) {
      expect(script, rel).toContain(`"${rel}"`);
    }
  });
});
