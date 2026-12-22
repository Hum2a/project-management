import { describe, expect, it } from "vitest";
import {
  CONTENT_FLOW_STAGES,
  CONTENT_STAGES,
  CONTENT_TYPES,
  DEFAULT_PLATFORM_RULES,
  checkPublish,
  contentRegistry,
  contentSlug,
  ipFlags,
  nextContentStage,
  parseContentDraft,
  parsePlatformRules,
  planStageTransition,
  systemRuleFor,
  type ContentStage,
} from "../src/content.ts";

const item = (over: Partial<Parameters<typeof planStageTransition>[0]> = {}) =>
  ({ type: "animation", stage: "idea" as ContentStage, resumeStage: null, metadata: {}, ...over });
const account = (over: Partial<Parameters<typeof checkPublish>[0]["account"]> = {}) =>
  ({ key: "ig-bounce", platform: "instagram", handle: "@bounceyballer", rules: { ...DEFAULT_PLATFORM_RULES }, ...over });
const publishItem = { type: "reel", series: "Bounce Reels", stage: "approval" as ContentStage, rightsStatus: "cleared", ipRisk: "none" };

describe("content type registry", () => {
  it("covers every required type, each well formed", () => {
    const keys = CONTENT_TYPES.map((t) => t.key);
    for (const key of ["animation", "reel", "social-post", "podcast-episode", "image", "article", "audio", "long-video", "announcement", "other"]) expect(keys).toContain(key);
    expect(new Set(keys).size).toBe(keys.length);
    for (const type of CONTENT_TYPES) {
      expect(type.stages[0], type.key).toBe("idea");
      expect(type.stages, type.key).toContain("approval");
      expect(type.stages, type.key).toContain("published");
      // Stages keep flow order.
      const order = type.stages.map((s) => CONTENT_FLOW_STAGES.indexOf(s));
      expect([...order].sort((a, b) => a - b), type.key).toEqual(order);
      expect(type.rightsChecklist.length, type.key).toBeGreaterThan(0);
      expect(type.platforms.length, type.key).toBeGreaterThan(0);
    }
  });
  it("registry payload lists stages, platforms and the system rule", () => {
    const registry = contentRegistry();
    expect(registry.stages).toHaveLength(CONTENT_STAGES.length);
    expect(registry.systemRules.map((r) => r.id)).toContain("turtwig-bounce-instagram");
  });
});

describe("stage transitions", () => {
  it("moves forward within the pipeline, skipping allowed up to approval", () => {
    expect(planStageTransition(item(), { to: "brief" })).toMatchObject({ ok: true, stage: "brief" });
    expect(planStageTransition(item(), { to: "review", generationApproved: true })).toMatchObject({ ok: true, stage: "review" });
  });
  it("animation generation waits for a person to confirm it (PRJ-1849)", () => {
    expect(planStageTransition(item({ stage: "script" }), { to: "production" })).toMatchObject({ ok: false, status: 409 });
    expect(planStageTransition(item(), { to: "review" })).toMatchObject({ ok: false, status: 409 });
    expect(planStageTransition(item({ stage: "script" }), { to: "production", generationApproved: true })).toMatchObject({ ok: true, stage: "production" });
    // Sending back past production, or a type that costs nothing to make, is never gated.
    expect(planStageTransition(item({ stage: "review" }), { to: "production", reason: "retake" })).toMatchObject({ ok: true });
    expect(planStageTransition(item({ type: "reel", stage: "script" }), { to: "production" })).toMatchObject({ ok: true });
  });
  it("schedules only with a live approval on every target, and never publishes by a stage move (PRJ-1840)", () => {
    const waiting = item({ stage: "approval" });
    expect(planStageTransition(waiting, { to: "scheduled", approvals: { ready: false, missing: ["bounce-ig"] } })).toMatchObject({ ok: false, status: 409, missing: ["bounce-ig"] });
    expect(planStageTransition(waiting, { to: "scheduled", approvals: { ready: true, missing: [] } })).toMatchObject({ ok: true, stage: "scheduled" });
    expect(planStageTransition(item({ stage: "edit" }), { to: "scheduled", approvals: { ready: true, missing: [] } })).toMatchObject({ ok: false, status: 409 });
    for (const to of ["publishing", "published", "analytics"]) {
      expect(planStageTransition(waiting, { to, approvals: { ready: true, missing: [] } }), to).toMatchObject({ ok: false, status: 409 });
    }
  });

  it("refuses every approval-gated stage until approvals exist", () => {
    for (const to of ["scheduled", "publishing", "published", "analytics", "archived"]) {
      const plan = planStageTransition(item({ stage: "approval", metadata: { provider: "Kling", durationSeconds: 5 } }), { to });
      expect(plan, to).toMatchObject({ ok: false, status: 409 });
    }
  });
  it("needs required metadata before approval and lists what is missing", () => {
    const plan = planStageTransition(item({ stage: "caption" }), { to: "approval" });
    expect(plan).toMatchObject({ ok: false, status: 409, missing: ["Tool or provider", "Length in seconds"] });
    expect(planStageTransition(item({ stage: "caption", metadata: { provider: "Kling", durationSeconds: 5 } }), { to: "approval" })).toMatchObject({ ok: true });
    expect(planStageTransition(item({ stage: "caption", metadata: { provider: "  ", durationSeconds: 5 } }), { to: "approval" })).toMatchObject({ ok: false });
  });
  it("going back needs a reason", () => {
    expect(planStageTransition(item({ stage: "edit" }), { to: "production" })).toMatchObject({ ok: false, status: 400 });
    expect(planStageTransition(item({ stage: "edit" }), { to: "production", reason: "fps too low" })).toMatchObject({ ok: true, stage: "production", reason: "fps too low" });
  });
  it("blocked needs a named blocker and remembers where to resume", () => {
    expect(planStageTransition(item({ stage: "edit" }), { to: "blocked" })).toMatchObject({ ok: false, status: 400 });
    expect(planStageTransition(item({ stage: "edit" }), { to: "blocked", blocker: { kind: "nope" as never, note: "x", ref: null } })).toMatchObject({ ok: false });
    const plan = planStageTransition(item({ stage: "edit" }), { to: "blocked", blocker: { kind: "rights", note: "music licence", ref: "PRJ-1" } });
    expect(plan).toMatchObject({ ok: true, stage: "blocked", resumeStage: "edit", blocker: { kind: "rights", ref: "PRJ-1" } });
    // Resume to the remembered stage without a reason.
    expect(planStageTransition(item({ stage: "blocked", resumeStage: "edit" }), { to: "edit" })).toMatchObject({ ok: true, stage: "edit" });
    expect(nextContentStage("animation", "blocked", "edit")).toBe("edit");
  });
  it("rejected and cancelled need a reason; archived never moves", () => {
    expect(planStageTransition(item({ stage: "review" }), { to: "rejected" })).toMatchObject({ ok: false });
    expect(planStageTransition(item({ stage: "review" }), { to: "cancelled", reason: "dropped" })).toMatchObject({ ok: true, resumeStage: "review" });
    expect(planStageTransition(item({ stage: "archived" }), { to: "idea" })).toMatchObject({ ok: false, status: 409 });
  });
  it("refuses stages a type does not use, unknown stages and no-op moves", () => {
    expect(planStageTransition(item({ type: "image" }), { to: "script" })).toMatchObject({ ok: false, status: 400 });
    expect(planStageTransition(item(), { to: "nowhere" })).toMatchObject({ ok: false, status: 400 });
    expect(planStageTransition(item(), { to: "idea" })).toMatchObject({ ok: false, status: 409 });
  });
  it("next stage follows the type's own pipeline", () => {
    expect(nextContentStage("image", "brief")).toBe("production");
    expect(nextContentStage("reel", "brief")).toBe("production");
    expect(nextContentStage("animation", "brief")).toBe("script");
  });
});

describe("platform rules: Turtwig never posts Bounce Reels to @bounceyballer", () => {
  const actors = ["muse", "turtwig", "Turtwig", "agent:muse"];
  const handles = ["bounceyballer", "@bounceyballer", "@BounceyBaller", " bounceyballer "];
  it("blocks every alias and handle spelling, for every video type and any bounce series", () => {
    for (const actor of actors) for (const handle of handles) {
      for (const type of ["reel", "animation", "long-video"]) {
        expect(systemRuleFor(actor, "instagram", handle, type, null)?.id, `${actor} ${handle} ${type}`).toBe("turtwig-bounce-instagram");
      }
      expect(systemRuleFor(actor, "instagram", handle, "image", "Bounce Reels")?.id).toBe("turtwig-bounce-instagram");
    }
  });
  it("is a system block in the publish check, even with an approval", () => {
    const result = checkPublish({ actor: "turtwig", account: account(), item: publishItem, approval: { version: 1 } });
    expect(result.allowed).toBe(false);
    expect(result.systemRuleHit).toBe("turtwig-bounce-instagram");
    expect(result.blocks.find((b) => b.system)?.reason).toMatch(/never upload Bounce Reels/);
  });
  it("does not block other agents, other accounts or other platforms", () => {
    expect(systemRuleFor("humza", "instagram", "bounceyballer", "reel", "Bounce Reels")).toBeNull();
    expect(systemRuleFor("grok", "instagram", "bounceyballer", "reel", null)).toBeNull();
    expect(systemRuleFor("muse", "instagram", "humza.exe", "reel", null)).toBeNull();
    expect(systemRuleFor("muse", "tiktok", "bounceyballer", "reel", null)).toBeNull();
    expect(systemRuleFor("muse", "instagram", "bounceyballer", "image", null)).toBeNull();
  });
});

describe("publish check", () => {
  it("never allows publishing without an approval", () => {
    const result = checkPublish({ actor: "humza", account: account({ handle: "humza.exe" }), item: publishItem });
    expect(result.allowed).toBe(false);
    expect(result.blocks.map((b) => b.rule)).toEqual(["approval-required"]);
  });
  it("allows a clean approved item and still warns about AI labels", () => {
    const result = checkPublish({ actor: "humza", account: account({ handle: "humza.exe" }), item: publishItem, approval: { version: 2 } });
    expect(result).toMatchObject({ allowed: true, blocks: [] });
    expect(result.warnings.join(" ")).toMatch(/AI-generated/);
  });
  it("applies account rules, type-platform fit, IP risk and rights", () => {
    const rules = { ...DEFAULT_PLATFORM_RULES, blockedActors: ["mudkip"], allowedTypes: ["image"] };
    const result = checkPublish({ actor: "grok", account: account({ handle: "x", rules }), item: { ...publishItem, ipRisk: "high", rightsStatus: "blocked" }, approval: { version: 1 } });
    expect(result.blocks.map((b) => b.rule).sort()).toEqual(["account-allowed-types", "account-blocked-actor", "ip-risk-high", "rights-blocked"]);
    const onlyHumza = checkPublish({ actor: "dot", account: account({ handle: "x", rules: { ...DEFAULT_PLATFORM_RULES, allowedActors: ["humza"] } }), item: publishItem, approval: { version: 1 } });
    expect(onlyHumza.blocks.map((b) => b.rule)).toEqual(["account-allowed-actors"]);
    const podcastOnInstagram = checkPublish({ actor: "humza", account: account({ handle: "x" }), item: { ...publishItem, type: "podcast-episode" }, approval: { version: 1 } });
    expect(podcastOnInstagram.blocks.map((b) => b.rule)).toEqual(["type-platform"]);
  });
});

describe("parsing", () => {
  it("creates with defaults left to the database and canonical agent keys", () => {
    const parsed = parseContentDraft({ title: " Moonlit ruins duel ", type: "animation", owner: "Turtwig", assignees: ["mudkip", "grok"], franchises: ["Pokémon"], characters: ["Mudkip-like water hero"] }, "create");
    expect(parsed).toMatchObject({ ok: true, value: { title: "Moonlit ruins duel", owner: "muse", assignees: ["grok"], characters: ["Mudkip-like water hero"] } });
  });
  it("rejects bad input with plain messages", () => {
    const cases: [unknown, RegExp][] = [
      [null, /object/], [{ type: "animation" }, /title/], [{ title: "x" }, /type/], [{ title: "x", type: "hologram" }, /type must be/],
      [{ title: "x", type: "reel", priority: 9 }, /priority/], [{ title: "x", type: "reel", dueAt: "soon" }, /dueAt/],
      [{ title: "x", type: "reel", timezone: "Mars/Base" }, /timezone/], [{ title: "x", type: "reel", tags: "a" }, /list/],
      [{ title: "x", type: "reel", metadata: [] }, /metadata/], [{ title: "x", type: "reel", rightsOrigin: "stolen" }, /rightsOrigin/],
      [{ title: "x", type: "reel", rightsOrigin: "fan-inspired", ipRisk: "none" }, /fan-inspired/], [{ title: "x", type: "reel", hack: 1 }, /unknown field/],
      [{ title: "x".repeat(201), type: "reel" }, /longer/],
    ];
    for (const [body, error] of cases) {
      const parsed = parseContentDraft(body, "create");
      expect(parsed.ok, JSON.stringify(body)).toBe(false);
      if (!parsed.ok) expect(parsed.error).toMatch(error);
    }
    expect(parseContentDraft({ title: null }, "patch")).toMatchObject({ ok: false });
    expect(parseContentDraft({ targets: [] }, "patch")).toMatchObject({ ok: false });
    expect(parseContentDraft({ summary: "new", expectedVersion: 3 }, "patch")).toMatchObject({ ok: true, value: { summary: "new" } });
  });
  it("parses platform rules strictly", () => {
    expect(parsePlatformRules(undefined)).toMatchObject({ ok: true, value: DEFAULT_PLATFORM_RULES });
    expect(parsePlatformRules({ blockedActors: ["Turtwig"], quietHours: { start: "23:00", end: "07:00" } })).toMatchObject({ ok: true, value: { blockedActors: ["muse"], quietHours: { start: "23:00", end: "07:00" } } });
    expect(parsePlatformRules({ quietHours: { start: "25:00", end: "07:00" } })).toMatchObject({ ok: false });
    expect(parsePlatformRules({ allowedTypes: ["hologram"] })).toMatchObject({ ok: false });
    expect(parsePlatformRules({ wat: true })).toMatchObject({ ok: false });
  });
  it("IP flags stay visible for franchise and fan content", () => {
    expect(ipFlags({ rightsOrigin: "fan-inspired", franchises: ["Pokémon"], ipRisk: "unknown" })).toHaveLength(3);
    expect(ipFlags({ rightsOrigin: "original", franchises: [], ipRisk: "none" })).toEqual([]);
  });
  it("slugs are readable and unique-ish", () => {
    expect(contentSlug("Mudkip vs Darkrai: moonlit ruins!", "1234abcd-0000")).toBe("mudkip-vs-darkrai-moonlit-ruins-1234ab");
  });
});
