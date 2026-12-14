import { describe, expect, it } from "vitest";
import {
  linearWorkspaceBySlug,
  linearWorkspaceFromPayload,
  linearWorkspacesConfigIgnored,
  planLinearSources,
} from "../src/linear-workspaces.ts";

describe("linear workspaces", () => {
  it("keeps the original workspace and skips LifeSmart when its key is missing", () => {
    const plans = planLinearSources({});
    expect(plans.map((plan) => plan.id)).toEqual(["linear"]);
    expect(plans[0]?.apiKey).toBeNull();
    expect(plans[0]?.config).toEqual({});
  });

  it("adds LifeSmart only when LINEAR_API_KEY_LIFESMART is set", () => {
    const plans = planLinearSources({ LINEAR_API_KEY: "lin_api_original", LINEAR_API_KEY_LIFESMART: "  lin_api_lifesmart  " });
    expect(plans.map((plan) => plan.id)).toEqual(["linear", "linear:lifesmart"]);
    expect(plans[1]).toMatchObject({
      name: "LifeSmart",
      apiKey: "lin_api_lifesmart",
      config: { workspace: "lifesmart", urlKey: "lifesmart" },
    });
  });

  it("ignores a bad workspace list and still recognises the built-in slug", () => {
    expect(linearWorkspacesConfigIgnored("{")).toBe(true);
    expect(linearWorkspacesConfigIgnored("")).toBe(false);
    const plans = planLinearSources({ LINEAR_API_KEY_LIFESMART: "lin_api_lifesmart" }, "{not json");
    expect(plans.map((plan) => plan.id)).toEqual(["linear", "linear:lifesmart"]);
    expect(linearWorkspaceBySlug("lifesmart")?.webhookSecretEnv).toBe("LINEAR_WEBHOOK_SECRET_LIFESMART");
    expect(linearWorkspaceBySlug("nope")).toBeNull();
  });

  it("reads a linear.app URL back to the workspace that sent it", () => {
    const body = { url: "https://linear.app/lifesmart/issue/ENG-15/junior", data: { url: "https://linear.app/lifesmart/issue/ENG-15/junior" } };
    expect(linearWorkspaceFromPayload(body)?.id).toBe("linear:lifesmart");
    expect(linearWorkspaceFromPayload({ url: "https://linear.app/mudkips-army/issue/MUD-1/a" })?.id).toBe("linear");
    expect(linearWorkspaceFromPayload({ url: "https://example.test/ENG-15" })).toBeNull();
  });

  it("accepts another workspace from JSON without taking a secret value", () => {
    const plans = planLinearSources(
      { LINEAR_API_KEY_ACME: "lin_api_acme" },
      JSON.stringify([{ slug: "acme", name: "Acme", urlKey: "acme-team" }]),
    );
    expect(plans.map((plan) => plan.id)).toEqual(["linear", "linear:acme"]);
    expect(plans[1]?.config).toEqual({ workspace: "acme", urlKey: "acme-team" });
    expect(plans[1]?.apiKey).toBe("lin_api_acme");
  });
});
