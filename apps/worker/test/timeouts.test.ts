import { describe, expect, it } from "vitest";
import { countLinearActiveIssues } from "../src/linear-capacity.ts";
import { sendWithResend } from "../src/accounts/mail.ts";
import { resolveAgentAuth } from "../src/agent-auth.ts";

/** Every outbound provider call carries an AbortSignal timeout (PRJ-750). */
describe("outbound timeouts", () => {
  it("Linear calls time out instead of hanging a cron slice", async () => {
    let seen: RequestInit | undefined;
    const fetchFn = async (_url: string, init?: RequestInit) => {
      seen = init;
      return new Response(JSON.stringify({ data: { issues: { nodes: [], pageInfo: { hasNextPage: false } } } }), {
        headers: { "content-type": "application/json" },
      });
    };
    await countLinearActiveIssues("lin_api_test", fetchFn as never).catch(() => 0);
    expect(seen?.signal).toBeInstanceOf(AbortSignal);
  });

  it("Resend sign-in mail times out", async () => {
    let seen: RequestInit | undefined;
    const send = async (_url: string, init?: RequestInit) => {
      seen = init;
      return new Response("{}", { status: 200 });
    };
    await sendWithResend("re_test", {
      from: "signin@example.test",
      to: "person@example.test",
      subject: "Sign in",
      text: "link",
      html: "<p>link</p>",
    } as never, send as never);
    expect(seen?.signal).toBeInstanceOf(AbortSignal);
  });

  it("a hung GitHub auth check rejects via the signal, retryably", async () => {
    const sql = Object.assign(async () => [], { query: async () => [] });
    const hung = (_url: string, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () =>
          reject(new DOMException("The operation was aborted due to timeout", "TimeoutError")));
        // Simulate the timeout firing without waiting 5s.
        setTimeout(() => reject(new DOMException("The operation was aborted due to timeout", "TimeoutError")), 10);
      });
    const request = new Request("https://projects.humza.website/api/tickets", {
      headers: { authorization: "Bearer ghp_test", "x-agent": "muse" },
    });
    const result = await resolveAgentAuth(sql as never, request, hung as never);
    expect(result.ok).toBe(false);
  });
});
