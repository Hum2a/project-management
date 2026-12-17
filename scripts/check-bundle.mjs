import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { gzipSync } from "node:zlib";

const assets = path.resolve("apps/web/dist/assets");
const files = (await readdir(assets)).filter((name) => name.endsWith(".js"));
const rows = [];
for (const name of files) {
  const source = await readFile(path.join(assets, name));
  rows.push({ name, gzip: gzipSync(source).length });
}
rows.sort((left, right) => right.gzip - left.gzip);
const entry = rows.find((row) => row.name.startsWith("index-"));
const chart = rows.find((row) => row.name.startsWith("series-chart-"));
const galaxy = rows.find((row) => row.name.startsWith("galaxy-scene-"));
const limits = { entry: 120_000, chart: 160_000, galaxy: 260_000, other: 80_000 };
const failures = [];
if (!entry) failures.push("missing entry chunk");
else if (entry.gzip > limits.entry) failures.push(`entry ${entry.name} is ${entry.gzip} bytes gzip`);
if (!chart) failures.push("chart chunk was not split out of the entry");
else if (chart.gzip > limits.chart) failures.push(`chart ${chart.name} is ${chart.gzip} bytes gzip`);
if (galaxy && galaxy.gzip > limits.galaxy) failures.push(`galaxy ${galaxy.name} is ${galaxy.gzip} bytes gzip`);
for (const row of rows) {
  if (row === entry || row === chart || row === galaxy) continue;
  if (row.gzip > limits.other) failures.push(`${row.name} is ${row.gzip} bytes gzip`);
}
console.log(rows.map((row) => `${row.name}\t${row.gzip}`).join("\n"));
if (failures.length > 0) {
  console.error(failures.join("\n"));
  process.exit(1);
}
