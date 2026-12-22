/**
 * Captions per platform, export packages and manual publish (PRJ-1841,
 * epic PRJ-1834).
 *
 * Projects never posts to a platform: a person or a named agent posts by
 * hand and records the post's URL here. Recording checks the live approval
 * for that exact content version and account plus every platform rule, and
 * is unique per item, account and version, so a retry never double-posts.
 */
import { CONTENT_PLATFORM_LABELS, isContentPlatform, type ContentPlatform, type PlatformRules } from "./content.ts";

/** The account rules a caption is checked against (PRJ-1849). */
export type CaptionRules = Pick<PlatformRules, "aiDisclosureRequired" | "forbiddenWords" | "keywordFirst" | "hashtagCount" | "fanDisclaimer">;

const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Account rules: names kept out of public text, keyword first, an exact hashtag count, a fan disclaimer. */
export function captionRuleProblems(caption: CaptionInput, rules: Partial<CaptionRules>, item: { ipRisk?: string | null } = {}): string[] {
  const out: string[] = [];
  const publicText = [caption.text, caption.title ?? "", caption.altText ?? "", ...caption.hashtags].join("\n");
  const named = (rules.forbiddenWords ?? []).filter((word) => new RegExp(`(^|[^\\p{L}\\p{N}])${escapeRegExp(word)}($|[^\\p{L}\\p{N}])`, "iu").test(publicText));
  if (named.length) out.push(`Keep these out of public text: ${named.join(", ")}`);
  if (rules.keywordFirst) {
    const first = caption.text.trim().split(/\s+/)[0] ?? "";
    if (!first || !/^[\p{L}\p{N}]/u.test(first) || /^https?:/i.test(first)) out.push("Start the caption with a keyword, not an emoji, hashtag, mention or link");
  }
  if (rules.hashtagCount != null) {
    const count = allHashtags(caption).length;
    if (count !== rules.hashtagCount) out.push(`This account uses exactly ${rules.hashtagCount} hashtags; this has ${count}`);
  }
  const risk = String(item.ipRisk ?? "unknown");
  if (rules.fanDisclaimer && risk !== "none" && !caption.text.toLowerCase().includes(rules.fanDisclaimer.toLowerCase())) {
    out.push(`Fan-made or unclear rights (IP risk ${risk}): the caption must include "${rules.fanDisclaimer}"`);
  }
  return out;
}

type Parse<T> = { ok: true; value: T } | { ok: false; error: string };
const asRecord = (input: unknown): Record<string, unknown> | null =>
  input && typeof input === "object" && !Array.isArray(input) ? input as Record<string, unknown> : null;

export interface CaptionLimits { text: number | null; title: number | null; hashtags: number | null; altText: number | null; titleRequired?: boolean }

/** Platform limits as published by each platform; data, so a change is one line. */
export const CAPTION_LIMITS: Record<ContentPlatform, CaptionLimits> = {
  instagram: { text: 2200, title: null, hashtags: 30, altText: 100 },
  threads: { text: 500, title: null, hashtags: 1, altText: 1000 },
  tiktok: { text: 2200, title: null, hashtags: null, altText: null },
  youtube: { text: 5000, title: 100, hashtags: 15, altText: null, titleRequired: true },
  x: { text: 280, title: null, hashtags: null, altText: 1000 },
  reddit: { text: 40000, title: 300, hashtags: null, altText: null, titleRequired: true },
  facebook: { text: 63206, title: null, hashtags: null, altText: null },
  podcast: { text: 4000, title: 200, hashtags: null, altText: null, titleRequired: true },
  website: { text: null, title: 200, hashtags: null, altText: 250, titleRequired: true },
  github: { text: 125000, title: 256, hashtags: null, altText: null },
  other: { text: null, title: null, hashtags: null, altText: null },
};

/** Hosts a post URL may be on, per platform. Website and other take any https link. */
export const PLATFORM_HOSTS: Partial<Record<ContentPlatform, string[]>> = {
  instagram: ["instagram.com"], threads: ["threads.net", "threads.com"], tiktok: ["tiktok.com"],
  youtube: ["youtube.com", "youtu.be"], x: ["x.com", "twitter.com"], reddit: ["reddit.com", "redd.it"],
  facebook: ["facebook.com", "fb.watch"], github: ["github.com"],
};

export interface CaptionInput { text: string; title: string | null; hashtags: string[]; altText: string | null; aiLabel: boolean }

export function parseCaption(input: unknown): Parse<CaptionInput> {
  const body = asRecord(input);
  if (!body) return { ok: false, error: "send a JSON object" };
  for (const key of Object.keys(body)) {
    if (!["text", "title", "hashtags", "altText", "aiLabel"].includes(key)) return { ok: false, error: `unknown field ${key}` };
  }
  if (typeof body.text !== "string") return { ok: false, error: "text is required (it may be empty)" };
  if (body.text.length > 130_000) return { ok: false, error: "text is too long" };
  const title = typeof body.title === "string" && body.title.trim() ? body.title.trim().slice(0, 1000) : null;
  if (body.hashtags != null && !Array.isArray(body.hashtags)) return { ok: false, error: "hashtags must be a list" };
  const hashtags = [...new Set(((body.hashtags as unknown[]) ?? []).map((h) => String(h).trim().replace(/^#+/, "")).filter(Boolean))];
  if (hashtags.length > 100 || hashtags.some((h) => !/^[\p{L}\p{N}_]{1,100}$/u.test(h))) return { ok: false, error: "hashtags are words without spaces or symbols, at most 100" };
  const altText = typeof body.altText === "string" && body.altText.trim() ? body.altText.trim().slice(0, 5000) : null;
  if (body.aiLabel != null && typeof body.aiLabel !== "boolean") return { ok: false, error: "aiLabel must be true or false" };
  return { ok: true, value: { text: body.text, title, hashtags, altText, aiLabel: body.aiLabel === true } };
}

/** Hashtags written in the text as well as the list, counted once each. */
export function allHashtags(caption: Pick<CaptionInput, "text" | "hashtags">): string[] {
  const inText = [...caption.text.matchAll(/#([\p{L}\p{N}_]+)/gu)].map((m) => m[1]!);
  return [...new Set([...caption.hashtags, ...inText].map((h) => h.toLowerCase()))];
}

/** What is wrong with a caption for this platform. Problems block publishing; the caption still saves. */
export function captionProblems(platform: string, caption: CaptionInput, opts: { aiGenerated?: boolean | null; aiDisclosureRequired?: boolean; rules?: Partial<CaptionRules>; ipRisk?: string | null } = {}): string[] {
  const limits = isContentPlatform(platform) ? CAPTION_LIMITS[platform] : CAPTION_LIMITS.other;
  const name = isContentPlatform(platform) ? CONTENT_PLATFORM_LABELS[platform] : platform;
  const out: string[] = [];
  const full = fullText(caption);
  if (limits.text != null && [...full].length > limits.text) out.push(`${name} takes at most ${limits.text} characters; this is ${[...full].length}`);
  if (limits.titleRequired && !caption.title) out.push(`${name} needs a title`);
  if (limits.title != null && caption.title && [...caption.title].length > limits.title) out.push(`${name} titles are at most ${limits.title} characters`);
  const tags = allHashtags(caption).length;
  if (limits.hashtags != null && tags > limits.hashtags) out.push(`${name} takes at most ${limits.hashtags} hashtags; this has ${tags}`);
  if (limits.altText != null && caption.altText && [...caption.altText].length > limits.altText) out.push(`${name} alt text is at most ${limits.altText} characters`);
  if ((opts.aiDisclosureRequired || opts.aiGenerated) && !caption.aiLabel) out.push("AI-generated content must be labelled: turn on the AI label");
  if (opts.rules) out.push(...captionRuleProblems(caption, opts.rules, { ipRisk: opts.ipRisk }));
  return out;
}

/** The text as it is pasted: caption, then any listed hashtags not already in it. */
export function fullText(caption: Pick<CaptionInput, "text" | "hashtags">): string {
  const inText = new Set([...caption.text.matchAll(/#([\p{L}\p{N}_]+)/gu)].map((m) => m[1]!.toLowerCase()));
  const extra = caption.hashtags.filter((h) => !inText.has(h.toLowerCase())).map((h) => `#${h}`);
  return extra.length ? `${caption.text.trimEnd()}${caption.text.trim() ? "\n\n" : ""}${extra.join(" ")}` : caption.text;
}

export interface PublishRecordInput { platformAccount: string; postUrl: string; postedAt: string | null; note: string | null }

export function parsePublishRecord(input: unknown): Parse<PublishRecordInput> {
  const body = asRecord(input);
  if (!body) return { ok: false, error: "send a JSON object" };
  for (const key of Object.keys(body)) {
    if (!["platformAccount", "postUrl", "postedAt", "note"].includes(key)) return { ok: false, error: `unknown field ${key}` };
  }
  const platformAccount = typeof body.platformAccount === "string" ? body.platformAccount.trim() : "";
  if (!platformAccount) return { ok: false, error: "platformAccount is required" };
  const postUrl = typeof body.postUrl === "string" ? body.postUrl.trim() : "";
  if (!postUrl) return { ok: false, error: "postUrl is required: the link to the post you made" };
  let postedAt: string | null = null;
  if (body.postedAt != null) {
    const at = Date.parse(String(body.postedAt));
    if (Number.isNaN(at)) return { ok: false, error: "postedAt must be a date and time" };
    if (at > Date.now() + 5 * 60_000) return { ok: false, error: "postedAt is in the future: record a post after it is live" };
    postedAt = new Date(at).toISOString();
  }
  const note = typeof body.note === "string" && body.note.trim() ? body.note.trim().slice(0, 1000) : null;
  return { ok: true, value: { platformAccount, postUrl, postedAt, note } };
}

/** The post URL must be an https link on the platform's own site. Returns the cleaned URL or why not. */
export function checkPostUrl(platform: string, raw: string): Parse<string> {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return { ok: false, error: "postUrl must be a link" };
  }
  if (url.protocol !== "https:") return { ok: false, error: "postUrl must be an https link" };
  if (url.username || url.password) return { ok: false, error: "postUrl must not contain a sign-in" };
  const hosts = isContentPlatform(platform) ? PLATFORM_HOSTS[platform] : undefined;
  const host = url.hostname.toLowerCase();
  if (hosts && !hosts.some((h) => host === h || host.endsWith(`.${h}`))) {
    const label = CONTENT_PLATFORM_LABELS[platform as ContentPlatform];
    return { ok: false, error: `that is not ${/^[AEIOU]/i.test(label) ? "an" : "a"} ${label} link (expected ${hosts.join(" or ")})` };
  }
  url.hash = "";
  return { ok: true, value: url.toString() };
}

export interface PackageInput {
  item: { id: string; title: string; type: string; contentVersion: number; aiGenerated: boolean | null; ipRisk?: string | null };
  account: { key: string; platform: string; handle: string; aiDisclosureRequired: boolean; rules?: Partial<CaptionRules> };
  caption: CaptionInput | null;
  file: { id: string; title: string; downloadUrl: string | null; fpsMeasured: number | null; fpsMethod: string | null } | null;
  approval: { id: string; itemVersion: number; decidedBy: string } | null;
  checklistComplete: boolean;
}

/** Everything needed to post by hand, and whether it is ready. Nothing here uploads anything. */
export function buildExportPackage(input: PackageInput) {
  const problems: string[] = [];
  if (!input.approval) problems.push(`No live approval for version ${input.item.contentVersion} on ${input.account.key}`);
  if (!input.checklistComplete) problems.push("Checklists are not finished for this version");
  if (!input.caption) problems.push("No caption written for this platform yet");
  else problems.push(...captionProblems(input.account.platform, input.caption, { aiGenerated: input.item.aiGenerated, aiDisclosureRequired: input.account.aiDisclosureRequired, rules: input.account.rules, ipRisk: input.item.ipRisk }));
  const text = input.caption ? fullText(input.caption) : "";
  const handle = input.account.handle.replace(/^@+/, "");
  const lines = [
    `${input.item.id} · ${input.item.title} · version ${input.item.contentVersion}`,
    `Post to: ${isContentPlatform(input.account.platform) ? CONTENT_PLATFORM_LABELS[input.account.platform] : input.account.platform} @${handle}`,
    input.file ? `File: ${input.file.id} ${input.file.title}${input.file.downloadUrl ? ` (${input.file.downloadUrl})` : ""}${input.file.fpsMeasured != null ? `, measured ${input.file.fpsMeasured} fps` : ""}` : "File: none",
    input.caption?.title ? `Title: ${input.caption.title}` : null,
    "Caption:", text || "(empty)",
    input.caption?.altText ? `Alt text: ${input.caption.altText}` : null,
    input.caption?.aiLabel ? "Turn on the platform's AI-generated label." : null,
    input.approval ? `Approved by ${input.approval.decidedBy} (${input.approval.id}).` : "NOT APPROVED: do not post.",
    "After posting, record the post's link in Projects.",
  ].filter((l): l is string => l != null);
  return {
    item: input.item, account: input.account, file: input.file, approval: input.approval,
    caption: input.caption ? { ...input.caption, fullText: text } : null,
    ready: problems.length === 0, problems, text: lines.join("\n"),
  };
}
