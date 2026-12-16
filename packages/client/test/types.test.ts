import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, expectTypeOf, it } from "vitest";
import { createClient, type ProjectsClient, type QueryOf, type ResponseOf, type Ticket, type TicketDetail } from "../src/index.ts";
import { generateTypes } from "../scripts/generate-types.ts";

const here = dirname(fileURLToPath(import.meta.url));

describe("generated types", () => {
  it("types.generated.ts is up to date with the OpenAPI component schemas (run `npm run generate -w @pm/client`)", () => {
    const committed = readFileSync(resolve(here, "../src/types.generated.ts"), "utf8").replace(/\r\n/g, "\n");
    expect(committed).toBe(generateTypes());
  });

  it("infers response and query types from the operation table (compile-time)", () => {
    expectTypeOf<ResponseOf<"tickets.get">>().toEqualTypeOf<TicketDetail>();
    expectTypeOf<ResponseOf<"tickets.exportCsv">>().toEqualTypeOf<string>();
    expectTypeOf<ResponseOf<"agentGuide">>().toEqualTypeOf<string>();
    expectTypeOf<QueryOf<"tickets.list">>().toHaveProperty("agent");
    expectTypeOf<QueryOf<"tickets.list">>().not.toHaveProperty("nonsense");
    expectTypeOf<ProjectsClient["tickets"]["list"]>().returns.resolves.toHaveProperty("tickets");
    expectTypeOf<Ticket["status"]>().toEqualTypeOf<"backlog" | "todo" | "in_progress" | "in_review" | "done" | "cancelled">();
    expectTypeOf<Ticket["agent"]>().toEqualTypeOf<string | null>();
    // Never invoked: compile-time check only, so nothing touches the network.
    const rejectedAtCompileTime = () => {
      const client = createClient({ fetch: () => Promise.reject(new Error("no network in type tests")) });
      // @ts-expect-error unknown ticket status is rejected at compile time
      return client.tickets.setStatus("PRJ-1", "wip");
    };
    expect(typeof rejectedAtCompileTime).toBe("function");
  });
});
