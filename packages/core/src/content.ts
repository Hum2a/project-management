/**
 * Content management (PRJ-1834, phase 1 PRJ-1835): the pure rules shared by
 * the Worker, the web app and the MCP. Content types, pipeline stages and
 * platform rules are DATA here, so a new type is a registry entry, not a
 * switch statement scattered through the codebase.
 *
 * Non-negotiables encoded below:
 * - Nothing reaches scheduled / publishing / published without a recorded
 *   approval for that exact item, content version and platform (PRJ-1840).
 *   Publishing and later stages are never reached by a stage move.
 * - SYSTEM_PLATFORM_RULES are permanent: they cannot be edited or removed
 *   through the API, and every attempt they block is audited.
 */
import { canonicalAgentKey } from "./agents.ts";

// ---- Stages ----------------------------------------------------------------

export const CONTENT_FLOW_STAGES = [
  "idea", "brief", "script", "production", "review", "edit", "caption",
  "approval", "scheduled", "publishing", "published", "analytics", "archived",
] as const;
export const CONTENT_SIDE_STAGES = ["blocked", "on_hold", "rejected", "cancelled"] as const;
export type ContentFlowStage = (typeof CONTENT_FLOW_STAGES)[number];
export type ContentSideStage = (typeof CONTENT_SIDE_STAGES)[number];
export type ContentStage = ContentFlowStage | ContentSideStage;
export const CONTENT_STAGES: readonly ContentStage[] = [...CONTENT_FLOW_STAGES, ...CONTENT_SIDE_STAGES];

export const CONTENT_STAGE_LABELS: Record<ContentStage, string> = {
  idea: "Idea", brief: "Brief", script: "Script or storyboard", production: "Generation or production",
  review: "Review", edit: "Edit", caption: "Captions and metadata", approval: "Waiting for approval",
  scheduled: "Scheduled", publishing: "Publishing", published: "Published", analytics: "Analytics",
  archived: "Archived", blocked: "Blocked", on_hold: "On hold", rejected: "Rejected", cancelled: "Cancelled",
};

/** Stages that need a recorded approval (item + version + platform) to enter. */
export const APPROVAL_GATED_STAGES: readonly ContentFlowStage[] = ["scheduled", "publishing", "published", "analytics", "archived"];

export function isContentStage(value: unknown): value is ContentStage {
  return typeof value === "string" && (CONTENT_STAGES as readonly string[]).includes(value);
}
const isFlowStage = (value: string): value is ContentFlowStage => (CONTENT_FLOW_STAGES as readonly string[]).includes(value);

// ---- Platforms -------------------------------------------------------------

export const CONTENT_PLATFORMS = [
  "instagram", "threads", "tiktok", "youtube", "x", "reddit", "facebook",
  "podcast", "website", "github", "other",
] as const;
export type ContentPlatform = (typeof CONTENT_PLATFORMS)[number];
export const CONTENT_PLATFORM_LABELS: Record<ContentPlatform, string> = {
  instagram: "Instagram", threads: "Threads", tiktok: "TikTok", youtube: "YouTube", x: "X",
  reddit: "Reddit", facebook: "Facebook", podcast: "Podcast feed", website: "Website or blog",
  github: "GitHub", other: "Other",
};
export function isContentPlatform(value: unknown): value is ContentPlatform {
  return typeof value === "string" && (CONTENT_PLATFORMS as readonly string[]).includes(value);
}

// ---- Content types (registry) ---------------------------------------------

export interface ContentField { key: string; label: string; kind: "text" | "number" | "url" | "list" }
export interface ExportPreset { key: string; label: string; aspect?: string; maxSeconds?: number; minFps?: number; captions?: "burned" | "attached" | "either" }
export interface ContentTypeDef {
  key: string;
  label: string;
  description: string;
  /** Type-specific metadata that must be filled before the item waits for approval. */
  requiredFields: ContentField[];
  optionalFields: ContentField[];
  /** Default pipeline: a subset of CONTENT_FLOW_STAGES, in flow order. */
  stages: ContentFlowStage[];
  reviewChecklist: string[];
  rightsChecklist: string[];
  exportPresets: ExportPreset[];
  platforms: ContentPlatform[];
  /** Video and audio types need captions or transcripts before approval unless waived with a reason. */
  captionsRequired: boolean;
}

const ALL_FLOW: ContentFlowStage[] = [...CONTENT_FLOW_STAGES];
const without = (...skip: ContentFlowStage[]) => ALL_FLOW.filter((stage) => !skip.includes(stage));
const RIGHTS_BASE = [
  "Every visual is original, public domain, freely licensed or our own",
  "Every sound and song is original, public domain, freely licensed or our own",
  "No ripped or downloaded franchise assets or recordings (including yt-dlp)",
];
const RIGHTS_AI = [...RIGHTS_BASE, "AI generation is disclosed the way each platform requires", "Fan-inspired characters have an IP-risk decision from Humza"];
const VIDEO_REVIEW = ["Hook lands in the first seconds", "Frame rate checked on the actual exported file", "Captions burned in or attached", "Audio levels even, no clipping", "Thumbnail or cover chosen"];
const f = (key: string, label: string, kind: ContentField["kind"] = "text"): ContentField => ({ key, label, kind });

export const CONTENT_TYPES: readonly ContentTypeDef[] = [
  {
    key: "animation", label: "AI animation or video", description: "Generated clips from Kling, Higgsfield, Muse Video and similar tools.",
    requiredFields: [f("provider", "Tool or provider"), f("durationSeconds", "Length in seconds", "number")],
    optionalFields: [f("model", "Model and version"), f("prompt", "Main prompt"), f("aspect", "Aspect ratio")],
    stages: ALL_FLOW, reviewChecklist: [...VIDEO_REVIEW, "No warped faces, hands or text"], rightsChecklist: RIGHTS_AI,
    exportPresets: [
      { key: "vertical-60", label: "Vertical 9:16, 60 fps", aspect: "9:16", minFps: 60, maxSeconds: 90, captions: "either" },
      { key: "landscape-30", label: "Landscape 16:9, 30 fps", aspect: "16:9", minFps: 30, captions: "attached" },
    ],
    platforms: ["instagram", "tiktok", "youtube", "x", "threads", "reddit", "website"], captionsRequired: true,
  },
  {
    key: "reel", label: "Short reel or clip", description: "Short-form vertical video such as Bounce Reels.",
    requiredFields: [f("durationSeconds", "Length in seconds", "number"), f("fps", "Frames per second on the exported file", "number")],
    optionalFields: [f("hook", "Opening hook"), f("music", "Music source")],
    stages: without("script"), reviewChecklist: VIDEO_REVIEW, rightsChecklist: RIGHTS_BASE,
    exportPresets: [{ key: "vertical-60", label: "Vertical 9:16, 60 fps", aspect: "9:16", minFps: 60, maxSeconds: 90, captions: "either" }],
    platforms: ["instagram", "tiktok", "youtube", "x", "threads"], captionsRequired: true,
  },
  {
    key: "social-post", label: "Social post", description: "Text, image, carousel or thread posts.",
    requiredFields: [f("format", "Text, image, carousel or thread")],
    optionalFields: [f("cta", "Call to action"), f("link", "Link", "url")],
    stages: without("script", "production", "edit"), reviewChecklist: ["Hook in the first line", "Alt text on every image", "Hashtags and mentions checked", "Link and call to action work"],
    rightsChecklist: RIGHTS_BASE, exportPresets: [{ key: "square", label: "Square 1:1 image", aspect: "1:1" }, { key: "portrait", label: "Portrait 4:5 image", aspect: "4:5" }],
    platforms: ["instagram", "threads", "x", "reddit", "facebook", "website"], captionsRequired: false,
  },
  {
    key: "podcast-episode", label: "Podcast episode", description: "Episodes of the Sunday Sproutcast and future shows.",
    requiredFields: [f("show", "Show"), f("episodeNumber", "Episode number", "number")],
    optionalFields: [f("guests", "Guests", "list"), f("durationSeconds", "Length in seconds", "number")],
    stages: ALL_FLOW, reviewChecklist: ["Loudness even across the episode", "Transcript attached", "Chapters and timestamps", "Show notes and links checked"],
    rightsChecklist: [...RIGHTS_BASE, "Every voice has consent on record"], exportPresets: [{ key: "mp3", label: "MP3 for the feed" }],
    platforms: ["podcast", "youtube", "website"], captionsRequired: true,
  },
  {
    key: "image", label: "Image or artwork", description: "Stills, artwork, covers and thumbnails.",
    requiredFields: [], optionalFields: [f("tool", "Tool or provider"), f("dimensions", "Dimensions")],
    stages: without("script", "edit"), reviewChecklist: ["Alt text written", "Resolution right for each platform", "No warped faces, hands or text"],
    rightsChecklist: RIGHTS_AI, exportPresets: [{ key: "square", label: "Square 1:1", aspect: "1:1" }, { key: "landscape", label: "Landscape 16:9", aspect: "16:9" }],
    platforms: ["instagram", "threads", "x", "reddit", "website"], captionsRequired: false,
  },
  {
    key: "article", label: "Article, devlog or blog post", description: "Written posts, devlogs and launch write-ups.",
    requiredFields: [], optionalFields: [f("seoTitle", "Title in search results"), f("seoDescription", "Description in search results"), f("wordCount", "Words", "number")],
    stages: without("production"), reviewChecklist: ["UK spelling", "Links checked", "Images have alt text", "Search title and description written"],
    rightsChecklist: RIGHTS_BASE, exportPresets: [], platforms: ["website", "github", "reddit", "x", "threads"], captionsRequired: false,
  },
  {
    key: "audio", label: "Audio, music or sound pack", description: "Music, sound effects and packs.",
    requiredFields: [f("format", "File format")], optionalFields: [f("durationSeconds", "Length in seconds", "number"), f("licence", "Licence offered")],
    stages: without("script", "caption"), reviewChecklist: ["Loudness even", "No clipping", "Files named consistently"],
    rightsChecklist: [...RIGHTS_BASE, "Every sample is cleared"], exportPresets: [{ key: "wav", label: "WAV master" }, { key: "mp3", label: "MP3 preview" }],
    platforms: ["website", "youtube", "github", "other"], captionsRequired: false,
  },
  {
    key: "long-video", label: "Long-form video", description: "Videos longer than a reel: tutorials, devlogs, trailers.",
    requiredFields: [f("durationSeconds", "Length in seconds", "number")], optionalFields: [f("chapters", "Chapters", "list"), f("seoTitle", "Title in search results")],
    stages: ALL_FLOW, reviewChecklist: [...VIDEO_REVIEW, "Chapters and timestamps"], rightsChecklist: RIGHTS_AI,
    exportPresets: [{ key: "landscape-30", label: "Landscape 16:9, 30 fps", aspect: "16:9", minFps: 30, captions: "attached" }],
    platforms: ["youtube", "website", "x"], captionsRequired: true,
  },
  {
    key: "announcement", label: "Livestream or announcement", description: "Planning for livestreams, launches and announcements.",
    requiredFields: [], optionalFields: [f("eventAt", "Event date and time"), f("link", "Link", "url")],
    stages: without("script", "production", "edit"), reviewChecklist: ["Date, time and time zone right", "Link works"],
    rightsChecklist: RIGHTS_BASE, exportPresets: [], platforms: ["instagram", "threads", "x", "youtube", "reddit", "website", "github"], captionsRequired: false,
  },
  {
    key: "other", label: "Other", description: "Anything else, so a new kind of content never waits for a code change.",
    requiredFields: [], optionalFields: [f("kind", "What it is")], stages: ALL_FLOW,
    reviewChecklist: ["Checked by a person before approval"], rightsChecklist: RIGHTS_BASE, exportPresets: [],
    platforms: [...CONTENT_PLATFORMS], captionsRequired: false,
  },
];

export function contentType(key: string | null | undefined): ContentTypeDef | null {
  return CONTENT_TYPES.find((type) => type.key === key) ?? null;
}

// ---- Enumerations ----------------------------------------------------------

export const RIGHTS_ORIGINS = ["unknown", "original", "ai-generated", "licensed", "public-domain", "bring-your-own", "fan-inspired"] as const;
export const RIGHTS_STATUSES = ["unknown", "unchecked", "cleared", "needs-decision", "blocked"] as const;
export const IP_RISK_LEVELS = ["unknown", "none", "low", "medium", "high"] as const;
export const BLOCKER_KINDS = ["person", "agent", "decision", "asset", "rights", "platform", "money", "other"] as const;
export type RightsOrigin = (typeof RIGHTS_ORIGINS)[number];
export type RightsStatus = (typeof RIGHTS_STATUSES)[number];
export type IpRisk = (typeof IP_RISK_LEVELS)[number];
export type BlockerKind = (typeof BLOCKER_KINDS)[number];

export interface ContentBlocker { kind: BlockerKind; note: string; ref: string | null }

/** IP warnings that must stay visible; they never silently clear. */
export function ipFlags(item: { rightsOrigin: string; franchises: string[]; ipRisk: string }): string[] {
  const flags: string[] = [];
  if (item.rightsOrigin === "fan-inspired") flags.push("Fan-inspired: needs an IP-risk decision from Humza before approval.");
  if (item.franchises.length) flags.push(`References ${item.franchises.join(", ")}: check characters, names, music and likeness.`);
  if ((item.rightsOrigin === "fan-inspired" || item.franchises.length) && (item.ipRisk === "none" || item.ipRisk === "unknown")) {
    flags.push("IP risk is not assessed yet for content that references a franchise.");
  }
  if (item.ipRisk === "high") flags.push("High IP risk: cannot be approved without Humza's recorded decision.");
  return flags;
}

// ---- Stage transitions -----------------------------------------------------

export interface TransitionItem {
  type: string;
  stage: ContentStage;
  resumeStage: ContentStage | null;
  metadata: Record<string, unknown>;
}
export interface TransitionRequest {
  to: string; blocker?: ContentBlocker | null; reason?: string | null;
  /** Where the item's approvals stand for its current version (PRJ-1840). Absent means none. */
  approvals?: { ready: boolean; missing: string[] } | null;
  /** Whether a person confirmed generation for this version (PRJ-1849). Absent means not confirmed. */
  generationApproved?: boolean | null;
}

/** Types whose generation costs money, so a person confirms before it starts (Humza's standing rule). */
export const GENERATION_GATED_TYPES: readonly string[] = ["animation"];
export type TransitionPlan =
  | { ok: true; stage: ContentStage; resumeStage: ContentStage | null; blocker: ContentBlocker | null; reason: string | null }
  | { ok: false; status: 400 | 409; error: string; missing?: string[] };

export function missingRequiredFields(type: ContentTypeDef, metadata: Record<string, unknown>): string[] {
  return type.requiredFields
    .filter((field) => {
      const value = metadata[field.key];
      if (value == null) return true;
      if (typeof value === "string") return value.trim() === "";
      if (Array.isArray(value)) return value.length === 0;
      return false;
    })
    .map((field) => field.label);
}

/**
 * Decide a stage move. Forward moves may skip stages within the type's
 * pipeline up to "approval"; backward moves are always allowed (send back);
 * side states need a blocker or reason. Scheduled needs a live approval
 * for the current version on every target (PRJ-1840); publishing and later
 * are recorded by manual publish, which checks again at that moment.
 */
export function planStageTransition(item: TransitionItem, request: TransitionRequest): TransitionPlan {
  const type = contentType(item.type) ?? (contentType("other") as ContentTypeDef);
  const to = request.to;
  if (!isContentStage(to)) return { ok: false, status: 400, error: `unknown stage "${to}"` };
  if (to === item.stage) return { ok: false, status: 409, error: `already ${CONTENT_STAGE_LABELS[to].toLowerCase()}` };
  const reason = typeof request.reason === "string" && request.reason.trim() ? request.reason.trim().slice(0, 1000) : null;

  if (item.stage === "archived") return { ok: false, status: 409, error: "archived items do not move; duplicate it to start again" };

  if (to === "blocked") {
    const blocker = request.blocker;
    if (!blocker || !(BLOCKER_KINDS as readonly string[]).includes(blocker.kind) || !blocker.note?.trim()) {
      return { ok: false, status: 400, error: "say what is blocking it: blocker.kind (person, agent, decision, asset, rights, platform, money, other) and blocker.note" };
    }
    return { ok: true, stage: "blocked", resumeStage: resumeOf(item), blocker: { kind: blocker.kind, note: blocker.note.trim().slice(0, 1000), ref: blocker.ref?.trim() || null }, reason };
  }
  if (to === "on_hold") return { ok: true, stage: "on_hold", resumeStage: resumeOf(item), blocker: null, reason };
  if (to === "rejected" || to === "cancelled") {
    if (!reason) return { ok: false, status: 400, error: `give a reason for marking it ${to}` };
    return { ok: true, stage: to, resumeStage: resumeOf(item), blocker: null, reason };
  }

  // A flow stage from here on.
  if (!isFlowStage(to) || !type.stages.includes(to)) {
    return { ok: false, status: 400, error: `${type.label} does not use the "${CONTENT_STAGE_LABELS[to as ContentStage]}" stage` };
  }
  if (APPROVAL_GATED_STAGES.includes(to)) {
    if (to !== "scheduled") {
      return { ok: false, status: 409, error: `"${CONTENT_STAGE_LABELS[to]}" is recorded by publishing each platform by hand, which checks its approval at that moment. Moving the stage alone never publishes.` };
    }
    const approvals = request.approvals;
    if (!approvals?.ready) {
      const missing = approvals?.missing ?? [];
      return { ok: false, status: 409, error: `"Scheduled" needs a recorded approval for this exact version on every platform${missing.length ? `: still missing ${missing.join(", ")}` : "; add a platform and get it approved"}. Scheduling is not approval.`, missing };
    }
    if (item.stage !== "approval") return { ok: false, status: 409, error: "only an item waiting for approval can be scheduled" };
    return { ok: true, stage: to, resumeStage: null, blocker: null, reason };
  }
  const from = isFlowStage(item.stage) ? item.stage : flowResume(item);
  const fromIndex = from ? type.stages.indexOf(from) : -1;
  const toIndex = type.stages.indexOf(to);
  const productionIndex = type.stages.indexOf("production");
  if (GENERATION_GATED_TYPES.includes(type.key) && productionIndex !== -1 && toIndex >= productionIndex && fromIndex < productionIndex && !request.generationApproved) {
    return { ok: false, status: 409, error: `${type.label} generation costs money, so Humza confirms before it starts. A person records that with "Approve generation" (POST /api/content/:id/generation-approval); then move it on.` };
  }
  if (to === "approval") {
    const missing = missingRequiredFields(type, item.metadata);
    if (missing.length) return { ok: false, status: 409, error: `fill these before asking for approval: ${missing.join(", ")}`, missing };
  }
  if (fromIndex !== -1 && toIndex < fromIndex && isFlowStage(item.stage)) {
    if (!reason) return { ok: false, status: 400, error: "say why it is going back a stage" };
  }
  return { ok: true, stage: to, resumeStage: null, blocker: null, reason };
}

function resumeOf(item: TransitionItem): ContentStage | null {
  return isFlowStage(item.stage) ? item.stage : item.resumeStage;
}
function flowResume(item: TransitionItem): ContentFlowStage | null {
  return item.resumeStage && isFlowStage(item.resumeStage) ? item.resumeStage : null;
}

/** The next stage in the type's pipeline (the one-tap "move on" action). */
export function nextContentStage(type: string, stage: ContentStage, resumeStage: ContentStage | null = null): ContentFlowStage | null {
  const def = contentType(type) ?? (contentType("other") as ContentTypeDef);
  const from = isFlowStage(stage) ? stage : resumeStage && isFlowStage(resumeStage) ? resumeStage : null;
  if (!from) return null;
  if (!isFlowStage(stage)) return from;
  const index = def.stages.indexOf(from);
  return index === -1 ? null : def.stages[index + 1] ?? null;
}

// ---- Platform rules --------------------------------------------------------

export interface PlatformRules {
  /** Content types this account takes; empty means the platform's usual types. */
  allowedTypes: string[];
  /** Agent keys that may never post here. */
  blockedActors: string[];
  /** When non-empty, only these actors may post. */
  allowedActors: string[];
  maxPostsPerDay: number | null;
  minMinutesBetweenPosts: number | null;
  /** Europe/London clock times, e.g. "23:00"-"07:00". */
  quietHours: { start: string; end: string } | null;
  aiDisclosureRequired: boolean;
  /** Words or names that must never appear in public text (caption, title, alt text), matched as whole words. */
  forbiddenWords: string[];
  /** The caption must open with a plain keyword, not an emoji, hashtag, mention or link. */
  keywordFirst: boolean;
  /** Exactly this many hashtags, or null for no rule. */
  hashtagCount: number | null;
  /** Text the caption must contain when the item's IP risk is anything but "none" (a fan-made disclaimer). */
  fanDisclaimer: string | null;
  notes: string | null;
}
export const DEFAULT_PLATFORM_RULES: PlatformRules = {
  allowedTypes: [], blockedActors: [], allowedActors: [], maxPostsPerDay: null,
  minMinutesBetweenPosts: null, quietHours: null, aiDisclosureRequired: true,
  forbiddenWords: [], keywordFirst: false, hashtagCount: null, fanDisclaimer: null, notes: null,
};

export interface SystemPlatformRule {
  id: string;
  actors: string[];
  platform: ContentPlatform;
  handle: string;
  types: string[];
  seriesMatch: string | null;
  reason: string;
  decidedBy: string;
  decidedOn: string;
}

/**
 * Permanent rules. Humza, 2026-12-18, after a laggy ~10 fps Bounce Reel was
 * posted: Turtwig must never upload to Instagram @bounceyballer for Bounce
 * Reels again. Any video type is covered, and so is anything in a series
 * whose name contains "bounce", so a mislabelled type cannot slip through.
 */
export const SYSTEM_PLATFORM_RULES: readonly SystemPlatformRule[] = [
  {
    id: "turtwig-bounce-instagram",
    actors: ["muse"],
    platform: "instagram",
    handle: "bounceyballer",
    types: ["reel", "animation", "long-video"],
    seriesMatch: "bounce",
    reason: "Turtwig (Muse) may never upload Bounce Reels to Instagram @bounceyballer (Humza, 18 Dec 2026, after a laggy ~10 fps reel went out). Humza or another named agent posts these after checking the frame rate on the actual file.",
    decidedBy: "humza",
    decidedOn: "2026-12-18",
  },
];

export function normalizeHandle(handle: string | null | undefined): string {
  return String(handle ?? "").trim().replace(/^@+/, "").toLowerCase();
}

export interface PublishCheckInput {
  actor: string;
  account: { key: string; platform: string; handle: string; rules: PlatformRules };
  item: { type: string; series: string | null; stage: ContentStage; rightsStatus: string; ipRisk: string; captionsWaived?: boolean };
  /** The live approval for this account and the item's current version (PRJ-1840), or null. */
  approval?: { version: number } | null;
  /** Humza's latest IP decision on the item, if any. Only "allow" lifts the high-IP-risk block. */
  ipDecision?: "allow" | "deny" | null;
}
export interface PublishBlock { rule: string; reason: string; system: boolean }
export interface PublishCheckResult { allowed: boolean; blocks: PublishBlock[]; warnings: string[]; systemRuleHit: string | null }

export function systemRuleFor(actor: string, platform: string, handle: string, type: string, series: string | null): SystemPlatformRule | null {
  const who = canonicalAgentKey(actor) ?? actor.trim().toLowerCase();
  const where = normalizeHandle(handle);
  const seriesKey = String(series ?? "").toLowerCase();
  return SYSTEM_PLATFORM_RULES.find((rule) =>
    rule.actors.includes(who) && rule.platform === platform && rule.handle === where &&
    (rule.types.includes(type) || (rule.seriesMatch != null && seriesKey.includes(rule.seriesMatch)))) ?? null;
}

/** Dry-run: may this actor publish this item to this account right now? */
export function checkPublish(input: PublishCheckInput): PublishCheckResult {
  const blocks: PublishBlock[] = [];
  const warnings: string[] = [];
  const actor = canonicalAgentKey(input.actor) ?? input.actor.trim().toLowerCase();
  const system = systemRuleFor(actor, input.account.platform, input.account.handle, input.item.type, input.item.series);
  if (system) blocks.push({ rule: system.id, reason: system.reason, system: true });
  const rules = input.account.rules;
  if (rules.blockedActors.map((a) => canonicalAgentKey(a) ?? a).includes(actor)) {
    blocks.push({ rule: "account-blocked-actor", reason: `${actor} is not allowed to post to @${normalizeHandle(input.account.handle)}.`, system: false });
  }
  if (rules.allowedActors.length && !rules.allowedActors.map((a) => canonicalAgentKey(a) ?? a).includes(actor)) {
    blocks.push({ rule: "account-allowed-actors", reason: `Only ${rules.allowedActors.join(", ")} may post to @${normalizeHandle(input.account.handle)}.`, system: false });
  }
  if (rules.allowedTypes.length && !rules.allowedTypes.includes(input.item.type)) {
    blocks.push({ rule: "account-allowed-types", reason: `@${normalizeHandle(input.account.handle)} does not take ${contentType(input.item.type)?.label ?? input.item.type}.`, system: false });
  }
  const type = contentType(input.item.type);
  if (type && isContentPlatform(input.account.platform) && !type.platforms.includes(input.account.platform)) {
    blocks.push({ rule: "type-platform", reason: `${type.label} is not set up for ${CONTENT_PLATFORM_LABELS[input.account.platform]}.`, system: false });
  }
  if (input.item.ipRisk === "high") {
    if (input.ipDecision === "allow") warnings.push("High IP risk: allowed by Humza's recorded IP decision.");
    else blocks.push({ rule: "ip-risk-high", reason: input.ipDecision === "deny" ? "Humza's recorded IP decision says no." : "High IP risk needs Humza's recorded decision first.", system: false });
  }
  if (input.item.rightsStatus === "blocked") blocks.push({ rule: "rights-blocked", reason: "Rights are marked blocked.", system: false });
  if (input.item.rightsStatus !== "cleared") warnings.push("Rights are not marked cleared yet.");
  if (!input.approval) {
    blocks.push({ rule: "approval-required", reason: "No recorded approval for this version and platform. Scheduling is not approval.", system: false });
  }
  if (rules.aiDisclosureRequired) warnings.push("This account needs AI-generated content labelled.");
  return { allowed: blocks.length === 0, blocks, warnings, systemRuleHit: system?.id ?? null };
}

// ---- Parsing ---------------------------------------------------------------

export const CONTENT_LIMITS = { title: 200, summary: 4000, list: 50, listItem: 120, metadataBytes: 16_000, note: 1000 } as const;

export interface ContentDraft {
  title?: string;
  type?: string;
  summary?: string | null;
  projectId?: string | null;
  series?: string | null;
  owner?: string | null;
  assignees?: string[];
  priority?: number;
  dueAt?: string | null;
  timezone?: string;
  language?: string;
  tags?: string[];
  topics?: string[];
  franchises?: string[];
  /** Character names or character-sheet ids appearing in the piece (sheets arrive with the library phase). */
  characters?: string[];
  collaborators?: string[];
  rightsOrigin?: RightsOrigin;
  rightsStatus?: RightsStatus;
  ipRisk?: IpRisk;
  licenceNotes?: string | null;
  aiGenerated?: boolean | null;
  parentId?: string | null;
  metadata?: Record<string, unknown>;
  targets?: string[];
}
export type ParseResult<T> = { ok: true; value: T } | { ok: false; error: string };

const CREATE_KEYS = new Set(["title", "type", "summary", "projectId", "series", "owner", "assignees", "priority", "dueAt", "timezone", "language", "tags", "topics", "franchises", "characters", "collaborators", "rightsOrigin", "rightsStatus", "ipRisk", "licenceNotes", "aiGenerated", "parentId", "metadata", "targets"]);

function optText(body: Record<string, unknown>, key: string, max: number): ParseResult<string | null | undefined> {
  if (!(key in body)) return { ok: true, value: undefined };
  const value = body[key];
  if (value === null) return { ok: true, value: null };
  if (typeof value !== "string") return { ok: false, error: `${key} must be a string` };
  const trimmed = value.trim();
  if (trimmed.length > max) return { ok: false, error: `${key} is longer than ${max} characters` };
  return { ok: true, value: trimmed || null };
}
function optList(body: Record<string, unknown>, key: string): ParseResult<string[] | undefined> {
  if (!(key in body)) return { ok: true, value: undefined };
  const value = body[key];
  if (!Array.isArray(value) || value.some((entry) => typeof entry !== "string")) return { ok: false, error: `${key} must be a list of strings` };
  const cleaned = [...new Set((value as string[]).map((entry) => entry.trim()).filter(Boolean))];
  if (cleaned.length > CONTENT_LIMITS.list) return { ok: false, error: `${key} has more than ${CONTENT_LIMITS.list} entries` };
  if (cleaned.some((entry) => entry.length > CONTENT_LIMITS.listItem)) return { ok: false, error: `${key} entries are at most ${CONTENT_LIMITS.listItem} characters` };
  return { ok: true, value: cleaned };
}
function optEnum<T extends string>(body: Record<string, unknown>, key: string, values: readonly T[]): ParseResult<T | undefined> {
  if (!(key in body)) return { ok: true, value: undefined };
  const value = body[key];
  if (typeof value !== "string" || !(values as readonly string[]).includes(value)) return { ok: false, error: `${key} must be one of ${values.join(", ")}` };
  return { ok: true, value: value as T };
}
function validTimeZone(zone: string): boolean {
  try { new Intl.DateTimeFormat("en-GB", { timeZone: zone }); return true; } catch { return false; }
}

export function parseContentDraft(input: unknown, mode: "create" | "patch"): ParseResult<ContentDraft> {
  if (!input || typeof input !== "object" || Array.isArray(input)) return { ok: false, error: "body must be a JSON object" };
  const body = input as Record<string, unknown>;
  const allowed = mode === "patch" ? new Set([...CREATE_KEYS, "expectedVersion"]) : CREATE_KEYS;
  const unknown = Object.keys(body).filter((key) => !allowed.has(key));
  if (unknown.length) return { ok: false, error: `unknown field(s): ${unknown.join(", ")}` };
  if (mode === "patch" && "targets" in body) return { ok: false, error: "change targets with PUT /api/content/:id/targets" };
  const draft: ContentDraft = {};

  const title = optText(body, "title", CONTENT_LIMITS.title);
  if (!title.ok) return title;
  if (mode === "create" && !title.value) return { ok: false, error: "title is required" };
  if (mode === "patch" && title.value === null) return { ok: false, error: "title cannot be empty" };
  if (title.value) draft.title = title.value;

  if ("type" in body) {
    if (typeof body.type !== "string" || !contentType(body.type)) return { ok: false, error: `type must be one of ${CONTENT_TYPES.map((t) => t.key).join(", ")}` };
    draft.type = body.type;
  } else if (mode === "create") return { ok: false, error: "type is required" };

  for (const [key, max] of [["summary", CONTENT_LIMITS.summary], ["projectId", 200], ["series", 120], ["owner", 80], ["licenceNotes", CONTENT_LIMITS.note], ["parentId", 80]] as const) {
    const parsed = optText(body, key, max);
    if (!parsed.ok) return parsed;
    if (parsed.value !== undefined) (draft as Record<string, unknown>)[key] = parsed.value;
  }
  if (draft.owner) draft.owner = canonicalAgentKey(draft.owner) ?? draft.owner.toLowerCase();

  for (const key of ["assignees", "tags", "topics", "franchises", "characters", "collaborators", "targets"] as const) {
    const parsed = optList(body, key);
    if (!parsed.ok) return parsed;
    if (parsed.value !== undefined) draft[key] = parsed.value;
  }
  if (draft.assignees) draft.assignees = [...new Set(draft.assignees.map((a) => canonicalAgentKey(a) ?? a.toLowerCase()))];

  if ("priority" in body) {
    if (!Number.isInteger(body.priority) || (body.priority as number) < 0 || (body.priority as number) > 4) return { ok: false, error: "priority must be 0 (none) to 4 (low), like tickets" };
    draft.priority = body.priority as number;
  }
  if ("dueAt" in body) {
    if (body.dueAt === null) draft.dueAt = null;
    else if (typeof body.dueAt !== "string" || Number.isNaN(Date.parse(body.dueAt))) return { ok: false, error: "dueAt must be an ISO date or null" };
    else draft.dueAt = new Date(body.dueAt).toISOString();
  }
  if ("timezone" in body) {
    if (typeof body.timezone !== "string" || !validTimeZone(body.timezone)) return { ok: false, error: "timezone must be an IANA time zone such as Europe/London" };
    draft.timezone = body.timezone;
  }
  if ("language" in body) {
    if (typeof body.language !== "string" || !/^[a-z]{2,3}(-[A-Z]{2})?$/.test(body.language)) return { ok: false, error: "language must look like en-GB" };
    draft.language = body.language;
  }
  const origin = optEnum(body, "rightsOrigin", RIGHTS_ORIGINS);
  if (!origin.ok) return origin;
  if (origin.value) draft.rightsOrigin = origin.value;
  const status = optEnum(body, "rightsStatus", RIGHTS_STATUSES);
  if (!status.ok) return status;
  if (status.value) draft.rightsStatus = status.value;
  const risk = optEnum(body, "ipRisk", IP_RISK_LEVELS);
  if (!risk.ok) return risk;
  if (risk.value) draft.ipRisk = risk.value;
  if ("aiGenerated" in body) {
    if (body.aiGenerated !== null && typeof body.aiGenerated !== "boolean") return { ok: false, error: "aiGenerated must be true, false or null (unknown)" };
    draft.aiGenerated = body.aiGenerated as boolean | null;
  }
  if ("metadata" in body) {
    const meta = body.metadata;
    if (!meta || typeof meta !== "object" || Array.isArray(meta)) return { ok: false, error: "metadata must be an object" };
    if (JSON.stringify(meta).length > CONTENT_LIMITS.metadataBytes) return { ok: false, error: `metadata is larger than ${CONTENT_LIMITS.metadataBytes} bytes` };
    draft.metadata = meta as Record<string, unknown>;
  }
  // A fan-inspired item can never be marked "no IP risk".
  if (draft.rightsOrigin === "fan-inspired" && draft.ipRisk === "none") return { ok: false, error: "fan-inspired content cannot have IP risk none; choose low, medium or high" };
  return { ok: true, value: draft };
}

export function parseExpectedVersion(input: unknown): number | null {
  if (!input || typeof input !== "object") return null;
  const value = (input as Record<string, unknown>).expectedVersion;
  return Number.isInteger(value) && (value as number) >= 1 ? (value as number) : null;
}

export function parsePlatformRules(input: unknown): ParseResult<PlatformRules> {
  if (input == null) return { ok: true, value: { ...DEFAULT_PLATFORM_RULES } };
  if (typeof input !== "object" || Array.isArray(input)) return { ok: false, error: "rules must be an object" };
  const raw = input as Record<string, unknown>;
  const known = new Set(Object.keys(DEFAULT_PLATFORM_RULES));
  const unknown = Object.keys(raw).filter((key) => !known.has(key));
  if (unknown.length) return { ok: false, error: `unknown rule(s): ${unknown.join(", ")}` };
  const rules: PlatformRules = { ...DEFAULT_PLATFORM_RULES };
  for (const key of ["allowedTypes", "blockedActors", "allowedActors"] as const) {
    if (!(key in raw)) continue;
    const parsed = optList(raw, key);
    if (!parsed.ok) return parsed;
    rules[key] = key === "allowedTypes" ? (parsed.value ?? []) : (parsed.value ?? []).map((a) => canonicalAgentKey(a) ?? a.toLowerCase());
  }
  if (rules.allowedTypes.some((type) => !contentType(type))) return { ok: false, error: "allowedTypes has an unknown content type" };
  for (const key of ["maxPostsPerDay", "minMinutesBetweenPosts"] as const) {
    if (!(key in raw)) continue;
    const value = raw[key];
    if (value !== null && (!Number.isInteger(value) || (value as number) < 0 || (value as number) > 10_000)) return { ok: false, error: `${key} must be a whole number or null` };
    rules[key] = value as number | null;
  }
  if ("quietHours" in raw) {
    const q = raw.quietHours;
    const clock = /^([01]\d|2[0-3]):[0-5]\d$/;
    if (q === null) rules.quietHours = null;
    else if (!q || typeof q !== "object" || !clock.test(String((q as Record<string, unknown>).start)) || !clock.test(String((q as Record<string, unknown>).end))) {
      return { ok: false, error: "quietHours must be { start: \"HH:MM\", end: \"HH:MM\" } or null" };
    } else rules.quietHours = { start: String((q as Record<string, unknown>).start), end: String((q as Record<string, unknown>).end) };
  }
  for (const key of ["aiDisclosureRequired", "keywordFirst"] as const) {
    if (!(key in raw)) continue;
    if (typeof raw[key] !== "boolean") return { ok: false, error: `${key} must be true or false` };
    rules[key] = raw[key] as boolean;
  }
  if ("forbiddenWords" in raw) {
    const parsed = optList(raw, "forbiddenWords");
    if (!parsed.ok) return parsed;
    rules.forbiddenWords = parsed.value ?? [];
  }
  if ("hashtagCount" in raw) {
    const value = raw.hashtagCount;
    if (value !== null && (!Number.isInteger(value) || (value as number) < 0 || (value as number) > 30)) return { ok: false, error: "hashtagCount must be a whole number from 0 to 30, or null" };
    rules.hashtagCount = value as number | null;
  }
  if ("fanDisclaimer" in raw) {
    const text = optText(raw, "fanDisclaimer", 300);
    if (!text.ok) return text;
    rules.fanDisclaimer = text.value ?? null;
  }
  if ("notes" in raw) {
    const notes = optText(raw, "notes", CONTENT_LIMITS.note);
    if (!notes.ok) return notes;
    rules.notes = notes.value ?? null;
  }
  return { ok: true, value: rules };
}

export function contentSlug(title: string, id: string): string {
  const base = title.toLowerCase().normalize("NFKD").replace(/[^\w\s-]/g, "").trim().replace(/[\s_-]+/g, "-").slice(0, 60).replace(/-+$/, "");
  return `${base || "content"}-${id.replace(/-/g, "").slice(0, 6)}`;
}

/** Public registry payload for GET /api/content/types. */
export function contentRegistry() {
  return {
    types: CONTENT_TYPES,
    stages: CONTENT_STAGES.map((key) => ({ key, label: CONTENT_STAGE_LABELS[key], side: (CONTENT_SIDE_STAGES as readonly string[]).includes(key), approvalGated: (APPROVAL_GATED_STAGES as readonly string[]).includes(key) })),
    platforms: CONTENT_PLATFORMS.map((key) => ({ key, label: CONTENT_PLATFORM_LABELS[key] })),
    rightsOrigins: RIGHTS_ORIGINS, rightsStatuses: RIGHTS_STATUSES, ipRiskLevels: IP_RISK_LEVELS, blockerKinds: BLOCKER_KINDS,
    systemRules: SYSTEM_PLATFORM_RULES,
  };
}
