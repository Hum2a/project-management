// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { describe, expect, it, vi } from "vitest";
import { LinearCapacityIndicator } from "./linear-capacity";

vi.mock("@/lib/api", () => ({
  useApi: () => ({
    loading: false,
    error: null,
    data: {
      active: 6,
      cap: 250,
      remaining: 244,
      overBy: 0,
      percentUsed: 2.4,
      level: "ok",
      workspace: "Mudkips Army",
      source: "linear",
      stale: false,
      checkedAt: "2026-12-17T22:00:00.000Z",
      lastSyncAt: "2026-12-17T22:00:00.000Z",
      error: null,
    },
  }),
}));

describe("LinearCapacityIndicator", () => {
  it("accessible name is the visible label text (WCAG 2.5.3)", () => {
    render(
      <MemoryRouter>
        <LinearCapacityIndicator />
      </MemoryRouter>,
    );
    const link = screen.getByTestId("linear-capacity");
    expect(link.getAttribute("aria-label")).toBeNull();
    expect(link.textContent).toContain("Linear");
    expect(link.textContent).toContain("6 / 250 · 244 left");
  });
});
