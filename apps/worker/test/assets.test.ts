import { describe, expect, it } from "vitest";
import worker from "../src/index.ts";

const serve = (type: string) =>
  worker.fetch(
    new Request("https://example.test/assets/index-abc123.js"),
    { ASSETS: { fetch: async () => new Response("body", { headers: { "content-type": type } }) } } as never,
    {} as ExecutionContext,
  );

describe("built asset caching", () => {
  it("lets browsers keep a hashed file for good", async () => {
    const response = await serve("text/javascript");
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("public, max-age=31536000, immutable");
  });

  it("answers a missing file with an uncached 404, not the app's HTML", async () => {
    const response = await serve("text/html; charset=utf-8");
    expect(response.status).toBe(404);
    expect(response.headers.get("cache-control")).toBe("no-store");
  });
});
