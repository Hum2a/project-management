// @vitest-environment jsdom
import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { describe, expect, it, vi } from "vitest";
import { QuickAddTicket } from "./quick-add-ticket";

vi.mock("@/components/write-auth-context", () => ({
  useWriteAuth: () => ({ signedIn: true, headers: () => ({}), openSignIn: vi.fn(), defaultAgent: "muse" }),
  SignInPrompt: () => null,
}));
vi.mock("@/lib/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/api")>();
  return { ...actual, useApi: () => ({ data: null, loading: false, error: null }) };
});

describe("QuickAddTicket form", () => {
  it("requires a title before creating", async () => {
    render(<MemoryRouter><QuickAddTicket /></MemoryRouter>);
    fireEvent.click(screen.getByRole("button", { name: /new ticket/i }));
    expect(await screen.findByText(/new native ticket/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /create/i }));
    expect(await screen.findByText(/title is required/i)).toBeInTheDocument();
  });
});
