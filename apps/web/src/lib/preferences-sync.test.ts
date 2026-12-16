import { describe, expect, it, vi } from "vitest";
import { PREFERENCE_KEYS } from "@pm/core";
import { PREFERENCE_STORAGE, applyServerPreferences, pushPreference } from "@/lib/preferences-sync";

function memoryStorage() {
  const map = new Map<string, string>();
  return { map, setItem: (key: string, value: string) => void map.set(key, value) };
}

describe("preferences sync", () => {
  it("maps every server preference to a localStorage key", () => {
    expect(Object.keys(PREFERENCE_STORAGE).sort()).toEqual([...PREFERENCE_KEYS].sort());
  });

  it("writes server values in the format the UI already reads", () => {
    const storage = memoryStorage();
    const changed = applyServerPreferences(
      {
        projectFavourites: ["p1"],
        density: "compact",
        pageEffects: false,
        colorblindCharts: true,
        commandRecent: [{ label: "Issues", path: "/issues", group: "Views" }],
      },
      storage,
    );
    expect(changed).toHaveLength(5);
    expect(storage.map.get("pm-project-favourites")).toBe('["p1"]');
    expect(storage.map.get("pm-density")).toBe("compact");
    expect(storage.map.get("pm-page-effects")).toBe("0");
    expect(storage.map.get("pm-colorblind-charts")).toBe("1");
    expect(JSON.parse(storage.map.get("pm-command-recent") ?? "[]")).toEqual([
      { label: "Issues", path: "/issues", group: "Views", id: "Views:/issues" },
    ]);
  });
});

describe("pushPreference", () => {
  it("does not push anonymously (the server requires agent-or-admin)", () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    try {
      pushPreference("commandRecent", [{ label: "Issues", path: "/issues", group: "Views" }]);
      expect(fetchMock).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
