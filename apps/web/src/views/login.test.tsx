// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { LoginPage } from "./login";

vi.mock("@/lib/session", () => ({
  useSession: () => ({ session: { status: "signed-out" }, reload: vi.fn() }),
}));
vi.mock("next-themes", () => ({ useTheme: () => ({ resolvedTheme: "dark", setTheme: vi.fn() }) }));

describe("LoginPage sign-in form", () => {
  beforeEach(() => {
    vi.stubGlobal("fetch", vi.fn(async (path: string) => ({
      ok: true,
      json: async () => (path.includes("methods") ? { methods: { link: true, google: false } } : { ok: true }),
    })));
  });
  it("emails a sign-in link and code for the entered address", async () => {
    render(<MemoryRouter><LoginPage /></MemoryRouter>);
    const input = await screen.findByLabelText(/email/i);
    fireEvent.change(input, { target: { value: "friend@example.test" } });
    fireEvent.click(screen.getByRole("button", { name: /email|link|continue|sign in/i }));
    await waitFor(() => expect(fetch).toHaveBeenCalledWith("/api/auth/link", expect.objectContaining({ method: "POST" })));
    expect(await screen.findByLabelText(/sign-in code/i)).toBeInTheDocument();
  });

  it("signs in with the emailed 6-digit code", async () => {
    render(<MemoryRouter><LoginPage /></MemoryRouter>);
    const input = await screen.findByLabelText(/email/i);
    fireEvent.change(input, { target: { value: "friend@example.test" } });
    fireEvent.click(screen.getByRole("button", { name: /email|link|continue|sign in/i }));
    const code = await screen.findByLabelText(/sign-in code/i);
    fireEvent.change(code, { target: { value: "123 456" } });
    fireEvent.click(screen.getByRole("button", { name: /sign in with code/i }));
    await waitFor(() =>
      expect(fetch).toHaveBeenCalledWith(
        "/api/auth/code",
        expect.objectContaining({ method: "POST", body: JSON.stringify({ email: "friend@example.test", code: "123456" }) }),
      ),
    );
  });
});
