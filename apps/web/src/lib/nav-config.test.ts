import { describe, expect, it } from "vitest";
import { COMMAND_PAGES, isGroupActive, MOBILE_MORE_GROUPS, NAV_GROUPS, resolveRouteRecent } from "./nav-config";

describe("nav-config", () => {
  it("keeps human work first and groups Fun routes under Fun", () => {
    expect(NAV_GROUPS[0]?.id).toBe("workspace");
    expect(NAV_GROUPS[0]?.items[0]?.to).toBe("/desk");
    expect(NAV_GROUPS[0]?.collapsible).toBe(false);

    const fun = NAV_GROUPS.find((group) => group.id === "fun");
    expect(fun?.collapsible).toBe(true);
    expect(fun?.items.map((item) => item.label)).toEqual(["Achievements", "Year recap", "Galaxy"]);
  });

  it("puts Swarm Launcher in desktop nav, mobile More and the command menu (PRJ-988)", () => {
    expect(NAV_GROUPS[0]?.items.map((item) => item.to)).toContain("/swarm");
    expect(MOBILE_MORE_GROUPS.flatMap((group) => group.items.map((item) => item.to))).toContain("/swarm");
    expect(COMMAND_PAGES).toContainEqual({ to: "/swarm", label: "Swarm Launcher" });
    expect(resolveRouteRecent("/swarm")).toEqual({ path: "/swarm", label: "Swarm Launcher", group: "Workspace" });
  });

  it("detects active collapsible groups by route prefix", () => {
    const insights = NAV_GROUPS.find((group) => group.id === "insights")!;
    expect(isGroupActive(insights, "/analytics")).toBe(true);
    expect(isGroupActive(insights, "/digests/2026-W50")).toBe(true);
    expect(isGroupActive(insights, "/desk")).toBe(false);
  });

  it("resolves recent route labels for top-level and detail routes", () => {
    expect(resolveRouteRecent("/desk")).toEqual({ path: "/desk", label: "Your desk", group: "Workspace" });
    expect(resolveRouteRecent("/issues/PRJ-622")).toEqual({ path: "/issues/PRJ-622", label: "PRJ-622", group: "Issue" });
    expect(resolveRouteRecent("/projects/project-ledger")).toEqual({
      path: "/projects/project-ledger",
      label: "project-ledger",
      group: "Project",
    });
    expect(resolveRouteRecent("/agents/agent%3Aquill")).toEqual({
      path: "/agents/agent%3Aquill",
      label: "quill",
      group: "Agent",
    });
    expect(resolveRouteRecent("/agents/compare")).toEqual({
      path: "/agents/compare",
      label: "Compare agents",
      group: "Insights",
    });
  });
});
