// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { MemoryRouter } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { MetaResponse } from "@/lib/types";
import { MobileIssues } from "./issues";

vi.mock("@/components/mobile-frame", () => ({
  MobileFrame: ({ children }: { children: ReactNode }) => <main>{children}</main>,
}));

const meta: MetaResponse = {
  agents: ["dot"], projects: [{ id: "p1", name: "LifeSmart" }], milestones: [],
  states: [], labels: [], teams: [], assignees: [], cycles: [], estimates: [],
};

function setup(query: string) {
  const setParams = vi.fn();
  render(
    <MemoryRouter>
      <MobileIssues params={new URLSearchParams(query)} setParams={setParams} meta={meta}
        issues={[]} total={0} page={1} pages={1} />
    </MemoryRouter>,
  );
  return setParams;
}

afterEach(cleanup);

describe("mobile issue browsing", () => {
  it("searches within the current filters and starts at page one", () => {
    const setParams = setup("project=p1&page=3");
    fireEvent.change(screen.getByRole("searchbox", { name: "Search issues" }), { target: { value: "checkout" } });
    fireEvent.click(screen.getByRole("button", { name: /^Search$/ }));
    expect(setParams).toHaveBeenCalledWith(new URLSearchParams("project=p1&q=checkout"));
  });

  it("makes active filters removable without clearing the query", () => {
    const setParams = setup("project=p1&q=checkout");
    expect(screen.getByText("Project · LifeSmart")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Remove Project filter" }));
    expect(setParams).toHaveBeenCalledWith(new URLSearchParams("q=checkout"));
  });

  it("recovers from an empty filtered view without losing the selected source", () => {
    const setParams = setup("source=github&state=review&notState=done&q=checkout");
    expect(screen.getByText("No matching issues")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Next" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Reset search and filters" }));
    expect(setParams).toHaveBeenCalledWith(new URLSearchParams("source=github"));
  });

  it("finds reviews across sources even when the metadata has no review status", () => {
    const setParams = setup("state=started");
    fireEvent.click(screen.getByRole("button", { name: "In review" }));
    expect(setParams).toHaveBeenCalledWith(new URLSearchParams("state=review"));
  });
});
