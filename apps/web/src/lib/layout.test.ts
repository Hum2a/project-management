import { describe, expect, it } from "vitest";
import { layoutMode } from "./layout";

describe("layoutMode", () => {
  it("uses the phone shell under 768px", () => {
    expect(layoutMode(390, false)).toBe("mobile");
    expect(layoutMode(767, false)).toBe("mobile");
  });

  it("uses the phone shell for a coarse pointer under 1024px", () => {
    expect(layoutMode(820, true)).toBe("mobile");
    expect(layoutMode(1024, true)).toBe("desktop");
  });

  it("keeps the dense shell on a wide fine pointer", () => {
    expect(layoutMode(1440, false)).toBe("desktop");
    expect(layoutMode(768, false)).toBe("desktop");
  });
});
