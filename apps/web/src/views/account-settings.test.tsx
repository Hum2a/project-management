// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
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
  const writeText = vi.fn(async () => undefined);

  beforeEach(() => {
    writeText.mockClear();
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    vi.stubGlobal("fetch", vi.fn(async (path: string, init?: RequestInit) => ({
      ok: true,
      json: async () => {
        if (path === "/api/account") return { members: [{ id: "u1", email: "friend@example.test", name: "Friend", role: "owner" }], invitations: [] };
        if (path === "/api/account/tokens" && (!init || init.method === undefined || init.method === "GET")) {
          return {
            agents: ["muse", "tepig"],
            encryptionConfigured: true,
            tokens: [
              { id: "t1", agent: "muse", label: "laptop", createdAt: "2026-12-17T00:00:00Z", createdBy: "friend@example.test", lastUsedAt: null, expiresAt: null, copyable: true },
              { id: "t2", agent: "tepig", createdAt: "2026-12-17T00:00:00Z", createdBy: "friend@example.test", lastUsedAt: null, expiresAt: null, copyable: false },
            ],
          };
        }
        if (path === "/api/account/tokens" && init?.method === "POST") return { id: "t3", agent: "tepig", token: "pmb_minted_example" };
        if (path === "/api/account/tokens/t1/reveal") return { id: "t1", agent: "muse", token: "pmb_copyable_example" };
        if (path === "/api/account/tokens/t2/rotate") return { id: "t2", agent: "tepig", token: "pmb_rotated_example", copyable: true };
        if (path === "/api/account/connections") return { connections: [{ provider: "linear", label: null, lastSyncAt: null, lastError: null }] };
        if (path === "/api/account/audit") return { entries: [{ id: "e1", actor: "friend@example.test", action: "token.create", target: "muse", createdAt: "2026-12-17T00:00:00Z" }] };
        return {};
      },
    })));
  });

  it("shows token creator/last-used, audit log and data export/delete", async () => {
    render(<MemoryRouter><AccountSettingsPage /></MemoryRouter>);
    expect((await screen.findAllByText(/never used/)).length).toBeGreaterThan(0);
    expect(await screen.findByText("token.create")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /export my data/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /delete my account/i })).toBeInTheDocument();
    expect(screen.getByLabelText(/token expiry/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^mint$/i })).toBeInTheDocument();
    expect(screen.getByRole("option", { name: /tepig \(hermes\)/i })).toBeInTheDocument();
  });

  it("copies a stored token and offers rotate for hash-only rows", async () => {
    render(<MemoryRouter><AccountSettingsPage /></MemoryRouter>);
    expect(await screen.findByText(/hash-only/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /^copy$/i }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith("pmb_copyable_example"));
    fireEvent.click(screen.getByRole("button", { name: /rotate & copy/i }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith("pmb_rotated_example"));
  });
});
