#!/usr/bin/env node
/**
 * Emit a deploy config with the ARCHIVE R2 binding added (PRJ-745).
 * The committed wrangler.jsonc stays binding-free so a deploy cannot
 * fail on a bucket that does not exist yet; CI runs this only after it
 * has verified/created the bucket with the deploy token.
 *
 *   node scripts/wrangler-with-r2.mjs <bucket-name> <output-path>
 */
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const [bucket, output] = process.argv.slice(2);
if (!bucket || !output) {
  console.error("usage: wrangler-with-r2.mjs <bucket-name> <output-path>");
  process.exit(2);
}

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const source = await readFile(path.join(root, "apps/worker/wrangler.jsonc"), "utf8");

// Strip // comments outside strings (SITE_ORIGIN contains https://).
let stripped = "";
let inString = false;
let escaped = false;
for (let i = 0; i < source.length; i += 1) {
  const char = source[i];
  const next = source[i + 1];
  if (inString) {
    stripped += char;
    if (escaped) escaped = false;
    else if (char === "\\") escaped = true;
    else if (char === '"') inString = false;
    continue;
  }
  if (char === '"') {
    inString = true;
    stripped += char;
    continue;
  }
  if (char === "/" && next === "/") {
    while (i < source.length && source[i] !== "\n") i += 1;
    stripped += "\n";
    continue;
  }
  stripped += char;
}

const config = JSON.parse(stripped);
config.r2_buckets = [{ binding: "ARCHIVE", bucket_name: bucket }];
await writeFile(output, `${JSON.stringify(config, null, 2)}\n`);
console.log(`wrote ${output} with ARCHIVE -> ${bucket}`);
