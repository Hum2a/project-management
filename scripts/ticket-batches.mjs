import { readFile } from "node:fs/promises";
import { setTimeout as sleep } from "node:timers/promises";

/** Plan every chunk before sending the first write, including UTF-8 envelope overhead. */
export function planTicketBatches(input, { maxTickets, maxBytes }, size = maxTickets) {
  if (!Number.isInteger(maxTickets) || !Number.isInteger(maxBytes) || maxBytes < 1 ||
      !Number.isInteger(size) || size < 1 || size > maxTickets) {
    throw new Error("Choose a batch size between 1 and the server's maxTickets");
  }
  const { tickets, ...shared } = input;
  if (!Array.isArray(tickets) || !tickets.length) throw new Error("Expected a non-empty tickets array");
  const overhead = Buffer.byteLength(JSON.stringify({ ...shared, tickets: [] }));
  const batches = [];
  let bytes = overhead;
  let batch;
  for (const [index, draft] of tickets.entries()) {
    const width = Buffer.byteLength(JSON.stringify(draft));
    if (overhead + width > maxBytes) throw new Error(`Ticket #${index} exceeds the request size limit`);
    if (!batch || batch.tickets.length === size || bytes + width + 1 > maxBytes) {
      batch = { ...shared, tickets: [] };
      batches.push(batch);
      bytes = overhead;
    }
    bytes += width + (batch.tickets.length ? 1 : 0);
    batch.tickets.push(draft);
  }
  return batches;
}

export async function importTicketFile(file, flags, request) {
  const input = JSON.parse(await readFile(file, "utf8"));
  const body = Array.isArray(input) ? { tickets: input } : input;
  if (flags["dry-run"]) body.dryRun = true;
  // Older servers ignored dryRun. Require discovery before submitting any drafts.
  const limits = await request("/api/tickets/types?type=task");
  const batches = planTicketBatches(body, limits, flags["batch-size"] === undefined ? undefined : Number(flags["batch-size"]));
  const key = flags["idempotency-key"];
  if (key !== undefined && (typeof key !== "string" || !/^[!-~]+$/.test(key) ||
      (batches.length > 1 ? `${key}:${batches.length}` : key).length > 200)) {
    throw new Error("Use a printable idempotency key of up to 200 characters including batch suffixes");
  }
  let offset = 0;
  for (const [index, batch] of batches.entries()) {
    if (index && index % 10 === 0) await sleep(61_000);
    const retryKey = batches.length > 1 ? `${key}:${index + 1}` : key;
    const result = await request("/api/tickets/import", {
      method: "POST",
      headers: key ? { "Idempotency-Key": retryKey } : {},
      body: JSON.stringify(batch),
    });
    for (const row of [...result.results, ...result.failed]) row.index += offset;
    console.log(JSON.stringify({ batch: index + 1, batches: batches.length, ...result }));
    if (result.failed.length) process.exitCode = 1;
    offset += batch.tickets.length;
  }
}
