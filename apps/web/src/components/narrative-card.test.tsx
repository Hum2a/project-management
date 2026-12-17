// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { describe, expect, it } from "vitest";
import { NarrativeCard } from "./narrative-card";

describe("NarrativeCard", () => {
  it("explains the site-wide AI limit and still shows the structured summary", () => {
    render(<MemoryRouter><NarrativeCard title="Summary" structured="3 done" narrative={null} aiConfigured narrativeLimited="site" /></MemoryRouter>);
    expect(screen.getByText(/Daily AI limit reached for the whole site/)).toBeInTheDocument();
    expect(screen.getByText("3 done")).toBeInTheDocument();
  });
  it("shows pending state", () => {
    render(<MemoryRouter><NarrativeCard title="Summary" structured="x" narrative={null} aiConfigured narrativePending /></MemoryRouter>);
    expect(screen.getByText(/not generated yet/)).toBeInTheDocument();
  });
});
