#!/usr/bin/env node
/**
 * Regenerate docs/agent-api-guide.md from the endpoint catalog.
 * The guide is generated (never hand-edited) so it cannot drift from the
 * API: packages/core/src/api-guide.ts + api-catalog.ts are the source,
 * GET /api/agent-guide serves the same document live.
 *
 *   node scripts/generate-agent-guide.mjs           # docs/agent-api-guide.md
 *   node scripts/generate-agent-guide.mjs --out ~/workspace/projects-agent-api-guide.md
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { agentGuideMarkdown } from "../packages/core/src/api-guide.ts";
import { APP_VERSION } from "../packages/core/src/version.ts";

const args = process.argv.slice(2);
const outIndex = args.indexOf("--out");
const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const out =
  outIndex >= 0 && args[outIndex + 1]
    ? resolve(args[outIndex + 1].replace(/^~/, process.env.HOME ?? "~"))
    : resolve(repoRoot, "docs/agent-api-guide.md");

const markdown = agentGuideMarkdown(APP_VERSION);
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, markdown);
console.log(`wrote ${out} (${markdown.length} bytes, ${markdown.split("\n").length} lines)`);
