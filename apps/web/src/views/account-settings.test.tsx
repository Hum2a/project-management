// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AccountSettingsPage } from "./account-settings";

vi.mock("@/lib/session", () => ({
  useSession: () => ({
    session: {
      status: "signed-in",
      user: { id: "u1", email: "friend@example.test", name: "Friend" },
      account: { id: "a1", name: "Friend account", role: "owner" },
      accounts: [{ id: "a1", name: "Friend account", role: "owner" }],
      siteAdmin: false,
    },
    reload: vi.fn(),
  }),
}));

describe("AccountSettingsPage", () => {
  beforeEach(() => {
    vi.stubGlobal("fetch", vi.fn(async (path: string) => ({
      ok: true,
      json: async () => {
        if (path === "/api/account") return { members: [{ id: "u1", email: "friend@example.test", name: "Friend", role: "owner" }], invitations: [] };
        if (path === "/api/account/tokens") return { agents: ["muse"], tokens: [{ id: "t1", agent: "muse", createdAt: "2026-12-17T00:00:00Z", createdBy: "friend@example.test", lastUsedAt: null, expiresAt: null }] };
        if (path === "/api/account/connections") return { connections: [{ provider: "linear", label: null, lastSyncAt: null, lastError: null }] };
        if (path === "/api/account/audit") return { entries: [{ id: "e1", actor: "friend@example.test", action: "token.create", target: "muse", createdAt: "2026-12-17T00:00:00Z" }] };
        return {};
      },
    })));
  });
  it("shows token creator/last-used, audit log and data export/delete", async () => {
    render(<MemoryRouter><AccountSettingsPage /></MemoryRouter>);
    expect(await screen.findByText(/never used/)).toBeInTheDocument();
    expect(await screen.findByText("token.create")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /export my data/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /delete my account/i })).toBeInTheDocument();
    expect(screen.getByLabelText(/token expiry/i)).toBeInTheDocument();
  });
});
