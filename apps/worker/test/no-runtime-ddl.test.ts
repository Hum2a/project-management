import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// The live site connects as pm_app, which may read and write rows but not change
// the schema. Postgres checks the CREATE right before IF NOT EXISTS, so even
// "harmless" lazy DDL fails there with "permission denied for schema public".
// Schema changes belong in migrations/, which deploys run as the owner role.
// SQL here is written in capitals, so the match is case-sensitive.
const DDL = /\b(CREATE|ALTER|DROP)\s+(TABLE|INDEX|UNIQUE\s+INDEX|SEQUENCE|TYPE|FUNCTION|VIEW|EXTENSION|SCHEMA|POLICY)\b|\bTRUNCATE\b|\bGRANT\s+[A-Z]/;

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return sources(path);
    return /\.ts$/.test(entry.name) ? [path] : [];
  });
}

describe("no runtime DDL", () => {
  it("Worker and core code never change the schema at request time", () => {
    const offenders: string[] = [];
    for (const dir of [join(__dirname, "../src"), join(__dirname, "../../../packages/core/src")]) {
      for (const file of sources(dir)) {
        readFileSync(file, "utf8").split(/\r?\n/).forEach((line, index) => {
          if (/^\s*(\/\/|\*)/.test(line)) return;
          if (DDL.test(line)) offenders.push(`${file}:${index + 1}: ${line.trim()}`);
        });
      }
    }
    expect(offenders).toEqual([]);
  });
});
