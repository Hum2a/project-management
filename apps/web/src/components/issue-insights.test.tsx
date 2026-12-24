// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, describe, expect, it } from "vitest";
import type { IssueStatsResponse } from "@/lib/types";
import { IssueInsights } from "./issue-insights";

const stats: IssueStatsResponse = {
  total: 306,
  open: 40,
  done: 120,
  blocked: 3,
  archived: 9,
  deleted: 1,
  inFlight: 40,
  inProgress: 28,
  inReview: 12,
  canceled: 4,
  stale: 2,
  bySource: [
    { key: "linear", count: 220 },
    { key: "projects", count: 36 },
  ],
  byState: [
    { key: "Done", count: 120 },
    { key: "Backlog", count: 80 },
    { key: "Todo", count: 52 },
    { key: "In Progress", count: 28 },
    { key: "In Review", count: 12 },
    { key: "Canceled", count: 4 },
    { key: "Waiting", count: 3 },
    { key: "Triage", count: 2 },
    { key: "Queued", count: 1 },
  ],
  openByAgent: [{ key: "muse", count: 3 }],
  byAgent: [
    { key: "muse", open: 3, inProgress: 2, inReview: 1, done: 40, blocked: 0, canceled: 0 },
    { key: "quill", open: 4, inProgress: 1, inReview: 1, done: 12, blocked: 1, canceled: 0 },
  ],
  byPriority: [
    { key: "1", count: 3 },
    { key: "2", count: 12 },
  ],
  byProject: [
    { key: "project-ledger", name: "Ledger", open: 12, done: 8, total: 20 },
    { key: "", name: "No project", open: 2, done: 0, total: 2 },
  ],
};

const states = [
  { name: "Done", type: "completed" },
  { name: "In Progress", type: "started" },
  { name: "In Review", type: "started" },
  { name: "Todo", type: "unstarted" },
];

function setup(query = "view=table&state=Done&priority=1") {
  const params = new URLSearchParams(query);
  render(
    <MemoryRouter initialEntries={[`/issues?${query}`]}>
      <IssueInsights stats={stats} params={params} states={states} />
    </MemoryRouter>,
  );
  return params;
}

afterEach(cleanup);

describe("IssueInsights", () => {
  it("surfaces totals, completion, in-flight and blocked signals", () => {
    setup();
    expect(screen.getByRole("region", { name: "Issue insights" })).toBeInTheDocument();
    expect(screen.getByText("306")).toBeInTheDocument();
    expect(screen.getByText("39% complete · 4 canceled")).toBeInTheDocument();
    expect(screen.getByText("28 in progress · 12 in review")).toBeInTheDocument();
    expect(screen.getByText("2 stale · 3 urgent")).toBeInTheDocument();
  });

  it("links status, priority, source, agent and project slices and toggles active filters", () => {
    setup();
    expect(screen.getByRole("link", { name: "Done: 120 issues, 40%" })).toHaveAttribute(
      "href",
      "/issues?view=table&priority=1",
    );
    expect(screen.getByRole("link", { name: "In Review: 12 issues, 4%" })).toHaveAttribute(
      "href",
      "/issues?view=table&state=In+Review&priority=1",
    );
    expect(screen.getByRole("link", { name: "Urgent priority: 3 open issues" })).toHaveAttribute(
      "href",
      "/issues?view=table&state=Done",
    );
    expect(screen.getByRole("link", { name: "linear: 220 issues" })).toHaveAttribute(
      "href",
      "/issues?view=table&state=Done&priority=1&source=linear",
    );
    expect(screen.getByRole("link", { name: "Turtwig (Muse): 3 open, 40 done, 2 in progress, 1 in review" })).toHaveAttribute(
      "href",
      "/issues?view=table&state=Done&priority=1&agent=muse",
    );
    expect(screen.getByRole("link", { name: "Ledger: 12 open, 8 done" })).toHaveAttribute(
      "href",
      "/issues?view=table&state=Done&priority=1&project=project-ledger",
    );
    expect(screen.getByRole("link", { name: "No project: 2 open, 0 done" })).toHaveAttribute(
      "href",
      "/issues?view=table&state=Done&priority=1&noproject=1",
    );
  });

  it("expands long state and agent lists on demand", () => {
    setup("");
    expect(screen.queryByText("Queued")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Show all 9 states" }));
    expect(screen.getByText("Queued")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Show fewer states" })).toBeInTheDocument();
  });

  it("starts with collapsed breakdown cards in compact mode", () => {
    const params = new URLSearchParams("");
    render(
      <MemoryRouter>
        <IssueInsights compact stats={stats} params={params} states={states} />
      </MemoryRouter>,
    );
    expect(screen.getByRole("button", { name: "Expand Status breakdown" })).toHaveAttribute("aria-expanded", "false");
    expect(screen.getByRole("button", { name: "Expand Agent workload" })).toHaveAttribute("aria-expanded", "false");
  });
});
