/**
 * Captions per platform, export packages and manual publish (PRJ-1841,
 * epic PRJ-1834).
 *
 * Projects never posts to a platform. Whoever posted by hand records the
 * post's link; recording checks the live approval for that exact content
 * version and account and every platform rule (the Turtwig rule included),
 * and is unique per item, account and version so a retry never double-posts.
 */
import {
  buildExportPackage, captionProblems, checkPostUrl, checkPublish, checklistState, fullText, parseCaption, parsePublishRecord,
  type CaptionInput,
} from "@pm/core";
import type { Hono } from "hono";
import { approvalsOf, publishInputs } from "./content-approvals.ts";
import { loadAsset } from "./content-library.ts";
import { accountRow, loadItem, recordEvent, viaOf, type ContentItem, type PlatformAccount } from "./content.ts";
import { num, type Sql, text } from "./db.ts";
import type { Env } from "./env.ts";
import { agentWrite, dbJson } from "./http.ts";

type Via = ReturnType<typeof viaOf>;
const notFound = { status: 404, body: { error: "not found" } };

const captionRow = (r: Record<string, unknown>): CaptionInput & { updatedBy: string; updatedAt: string | null } => ({
  text: String(r.text ?? ""), title: text(r.title), hashtags: Array.isArray(r.hashtags) ? r.hashtags.map(String) : [], altText: text(r.alt_text),
  aiLabel: r.ai_label === true || r.ai_label === "t", updatedBy: String(r.updated_by), updatedAt: text(r.updated_at),
});
const publicationRow = (r: Record<string, unknown>) => ({
  id: String(r.id), platformAccount: String(r.platform_account), itemVersion: num(r.item_version), approvalId: String(r.approval_id), assetId: text(r.asset_id),
  postUrl: String(r.post_url), postedBy: String(r.posted_by), via: String(r.via), postedAt: text(r.posted_at), note: text(r.note),
});

async function targetAccounts(sql: Sql, itemId: string) {
  const rows = await sql`SELECT a.*, t.publish_state, t.post_url, t.planned_at FROM content_targets t
    JOIN content_platform_accounts a ON a.account_id = t.account_id AND a.key = t.platform_account
    WHERE t.item_id = ${itemId} ORDER BY a.platform, a.handle`;
  return rows.map((r) => ({ account: accountRow(r), publishState: String(r.publish_state), postUrl: text(r.post_url),
    plannedAt: r.planned_at == null ? null : new Date(String(r.planned_at instanceof Date ? r.planned_at.toISOString() : r.planned_at)).toISOString() }));
}

/** The file a post uses: the one named in the approval, else the item's current video or image. */
async function fileFor(sql: Sql, item: ContentItem, approvalAsset: string | null) {
  const asset = approvalAsset ? await loadAsset(sql, approvalAsset) : null;
  const row = asset ?? (await sql`SELECT id FROM content_assets WHERE item_id = ${item.id} AND archived_at IS NULL AND is_current
    ORDER BY is_final DESC, number DESC LIMIT 1`).map((r) => String(r.id)).at(0);
  const chosen = typeof row === "string" ? await loadAsset(sql, row) : row;
  return chosen ? { id: chosen.id, title: chosen.title, downloadUrl: chosen.downloadUrl, fpsMeasured: chosen.media.fpsMeasured ?? null, fpsMethod: chosen.media.fpsMethod ?? null } : null;
}

async function packageFor(sql: Sql, item: ContentItem, account: PlatformAccount) {
  const [captions, approvals, checks] = await Promise.all([
    sql`SELECT * FROM content_captions WHERE item_id = ${item.id} AND platform_account = ${account.key}`,
    approvalsOf(sql, item.id),
    sql`SELECT list, label, item_version, checked_by, checked_at FROM content_checks WHERE item_id = ${item.id}`,
  ]);
  const live = approvals.find((a) => a.platformAccount === account.key && !a.revokedAt && a.decision === "approved" && a.itemVersion === item.contentVersion) ?? null;
  const latest = approvals.find((a) => a.platformAccount === account.key && !a.revokedAt) ?? null;
  const approved = latest && latest.id === live?.id ? live : null;
  const checklist = checklistState(item.type, checks.map((r) => ({ list: String(r.list) as "review" | "rights", label: String(r.label), itemVersion: num(r.item_version), checkedBy: String(r.checked_by), checkedAt: text(r.checked_at) })), item.contentVersion);
  return buildExportPackage({
    item: { id: item.id, title: item.title, type: item.type, contentVersion: item.contentVersion, aiGenerated: item.aiGenerated, ipRisk: item.ipRisk },
    account: { key: account.key, platform: account.platform, handle: account.handle, aiDisclosureRequired: account.rules.aiDisclosureRequired, rules: account.rules },
    caption: captions[0] ? captionRow(captions[0]) : null,
    file: await fileFor(sql, item, approved?.assetId ?? null),
    approval: approved ? { id: approved.id, itemVersion: approved.itemVersion, decidedBy: approved.decidedBy } : null,
    checklistComplete: checklist.complete,
  });
}

export async function publishingView(sql: Sql, item: ContentItem) {
  const [targets, captions, publications] = await Promise.all([
    targetAccounts(sql, item.id),
    sql`SELECT * FROM content_captions WHERE item_id = ${item.id}`,
    sql`SELECT * FROM content_publications WHERE item_id = ${item.id} ORDER BY posted_at DESC`,
  ]);
  const byAccount = new Map(captions.map((r) => [String(r.platform_account), captionRow(r)]));
  return {
    item: { id: item.id, title: item.title, stage: item.stage, contentVersion: item.contentVersion, aiGenerated: item.aiGenerated },
    targets: targets.map(({ account, publishState, postUrl, plannedAt }) => {
      const caption = byAccount.get(account.key) ?? null;
      return {
        platformAccount: account.key, platform: account.platform, handle: account.handle, publishState, postUrl, plannedAt,
        caption: caption ? { ...caption, fullText: fullText(caption) } : null,
        problems: caption ? captionProblems(account.platform, caption, { aiGenerated: item.aiGenerated, aiDisclosureRequired: account.rules.aiDisclosureRequired, rules: account.rules, ipRisk: item.ipRisk }) : ["No caption written yet"],
      };
    }),
    publications: publications.map(publicationRow),
  };
}

async function saveCaption(sql: Sql, ref: string, key: string, body: unknown, actor: string, via: Via) {
  const item = await loadItem(sql, ref);
  if (!item) return notFound;
  if (item.archivedAt) return { status: 409, body: { error: "archived items do not change; restore it first" } };
  const parsed = parseCaption(body);
  if (!parsed.ok) return { status: 400, body: { error: parsed.error } };
  const target = (await targetAccounts(sql, item.id)).find((t) => t.account.key === key);
  if (!target) return { status: 400, body: { error: `${key} is not one of this item's platforms; add it first` } };
  const c = parsed.value;
  const before = (await sql`SELECT * FROM content_captions WHERE item_id = ${item.id} AND platform_account = ${key}`)[0];
  const changed = !before || ["text", "title", "hashtags", "altText", "aiLabel"].some((k) =>
    JSON.stringify((captionRow(before) as unknown as Record<string, unknown>)[k]) !== JSON.stringify((c as unknown as Record<string, unknown>)[k]));
  await sql`INSERT INTO content_captions (item_id, platform_account, text, title, hashtags, alt_text, ai_label, updated_by)
    VALUES (${item.id}, ${key}, ${c.text}, ${c.title}, ${c.hashtags}, ${c.altText}, ${c.aiLabel}, ${actor})
    ON CONFLICT (account_id, item_id, platform_account) DO UPDATE SET text = EXCLUDED.text, title = EXCLUDED.title, hashtags = EXCLUDED.hashtags,
      alt_text = EXCLUDED.alt_text, ai_label = EXCLUDED.ai_label, updated_by = EXCLUDED.updated_by, updated_at = now()`;
  // A caption is part of what gets published: changing it makes earlier approvals and ticks stale.
  if (changed) await sql`UPDATE content_items SET content_version = content_version + 1, version = version + 1, updated_at = now() WHERE id = ${item.id}`;
  await recordEvent(sql, { itemId: item.id, platformAccount: key, actor, via, action: "caption_saved", after: { hashtags: c.hashtags.length, chars: c.text.length, aiLabel: c.aiLabel } });
  return { status: 200, body: await publishingView(sql, (await loadItem(sql, item.id))!) };
}

async function recordPublish(sql: Sql, ref: string, body: unknown, actor: string, via: Via) {
  const item = await loadItem(sql, ref);
  if (!item) return notFound;
  if (item.archivedAt) return { status: 409, body: { error: "archived items are not published" } };
  const parsed = parsePublishRecord(body);
  if (!parsed.ok) return { status: 400, body: { error: parsed.error } };
  const input = parsed.value;
  const targets = await targetAccounts(sql, item.id);
  const target = targets.find((t) => t.account.key === input.platformAccount);
  if (!target) return { status: 400, body: { error: `${input.platformAccount} is not one of this item's platforms` } };
  const account = target.account;
  const url = checkPostUrl(account.platform, input.postUrl);
  if (!url.ok) return { status: 400, body: { error: url.error } };

  // Retries never double-count: one record per item, account and content version.
  const existing = (await sql`SELECT * FROM content_publications WHERE item_id = ${item.id} AND platform_account = ${account.key} AND item_version = ${item.contentVersion}`)[0];
  if (existing) {
    if (String(existing.post_url) === url.value) return { status: 200, body: { publication: publicationRow(existing), duplicate: true, view: await publishingView(sql, item) } };
    return { status: 409, body: { error: `version ${item.contentVersion} is already recorded as posted to ${account.key} (${String(existing.post_url)})` } };
  }

  const inputs = await publishInputs(sql, item, account.key);
  const check = checkPublish({ actor, account, item: { type: item.type, series: item.series, stage: item.stage, rightsStatus: item.rightsStatus, ipRisk: item.ipRisk },
    approval: inputs.approval, ipDecision: inputs.ipDecision });
  if (check.systemRuleHit) {
    await recordEvent(sql, { itemId: item.id, platformAccount: account.key, actor, via, action: "rule_blocked",
      after: { rules: check.blocks.map((b) => b.rule), attempted: "publish" }, note: `System rule ${check.systemRuleHit} stopped ${actor} recording a post` });
    return { status: 403, body: { error: check.blocks.find((b) => b.system)?.reason ?? "a system rule stops this", blocks: check.blocks } };
  }
  if (!check.allowed) return { status: 409, body: { error: `not allowed to publish: ${check.blocks.map((b) => b.reason).join(" ")}`, blocks: check.blocks } };
  if (!["approval", "scheduled", "publishing", "published"].includes(item.stage)) return { status: 409, body: { error: "only approved items are published" } };
  const pack = await packageFor(sql, item, account);
  const captionIssues = pack.problems.filter((p) => !p.startsWith("No live approval"));
  if (captionIssues.length) return { status: 409, body: { error: `fix these first: ${captionIssues.join("; ")}`, problems: captionIssues } };

  const approvalId = inputs.approvalId!;
  const approvalAsset = (await approvalsOf(sql, item.id)).find((a) => a.id === approvalId)?.assetId ?? pack.file?.id ?? null;
  const counter = await sql`INSERT INTO account_counters (name, value) VALUES ('content-publication', 1)
    ON CONFLICT (account_id, name) DO UPDATE SET value = account_counters.value + 1 RETURNING value`;
  const number = num(counter[0]?.value);
  const rows = await sql`INSERT INTO content_publications (id, number, item_id, platform_account, item_version, approval_id, asset_id, post_url, posted_by, via, posted_at, note)
    VALUES (${`PUB-${number}`}, ${number}, ${item.id}, ${account.key}, ${item.contentVersion}, ${approvalId}, ${approvalAsset}, ${url.value}, ${actor}, ${via},
      ${input.postedAt ?? new Date().toISOString()}, ${input.note})
    ON CONFLICT (account_id, item_id, platform_account, item_version) DO NOTHING RETURNING *`;
  if (!rows[0]) return { status: 409, body: { error: "someone recorded this post at the same moment; reload" } };
  await sql`UPDATE content_targets SET publish_state = 'published', post_url = ${url.value}, updated_at = now() WHERE item_id = ${item.id} AND platform_account = ${account.key}`;
  const remaining = targets.filter((t) => t.account.key !== account.key && t.publishState !== "published" && t.publishState !== "cancelled").length;
  const stage = remaining ? "publishing" : "published";
  if (item.stage !== stage) {
    await sql`UPDATE content_items SET stage = ${stage}, resume_stage = NULL, version = version + 1, updated_at = now() WHERE id = ${item.id}`;
    await recordEvent(sql, { itemId: item.id, actor, via, action: "stage", before: { stage: item.stage }, after: { stage }, note: `Recorded post on ${account.key}` });
  }
  await recordEvent(sql, { itemId: item.id, platformAccount: account.key, actor, via, action: "published",
    after: { publication: String(rows[0].id), url: url.value, version: item.contentVersion, approval: approvalId } });
  return { status: 201, body: { publication: publicationRow(rows[0]), duplicate: false, view: await publishingView(sql, (await loadItem(sql, item.id))!) } };
}

export function registerContentPublishingRoutes(app: Hono<{ Bindings: Env }>) {
app.get("/api/content/:id/publishing", (c) => dbJson(c, async (sql) => {
  const item = await loadItem(sql, c.req.param("id"));
  return item ? publishingView(sql, item) : { error: "not found" };
}));
app.get("/api/content/:id/package/:account", (c) => dbJson(c, async (sql) => {
  const item = await loadItem(sql, c.req.param("id"));
  if (!item) return { error: "not found" };
  const account = (await targetAccounts(sql, item.id)).find((t) => t.account.key === c.req.param("account"))?.account;
  return account ? packageFor(sql, item, account) : { error: "not found" };
}));
app.put("/api/content/:id/captions/:account", (c) => agentWrite(c, "content-captions", 120, (sql, agent, body, auth) => saveCaption(sql, c.req.param("id"), c.req.param("account"), body, agent, viaOf(auth))));
app.post("/api/content/:id/publish", (c) => agentWrite(c, "content-publish", 30, (sql, agent, body, auth) => recordPublish(sql, c.req.param("id"), body, agent, viaOf(auth))));
}

