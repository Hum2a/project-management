import { describe, expect, it } from "vitest";
import { ticketIdFromPathname } from "./ticket-route";

describe("ticket routes", () => {
  it("reads a GitHub display id after an encoded slash is redirected to a real slash", () => {
    expect(ticketIdFromPathname("/issues/github:Hum2a/postmark-valley%23180")).toBe("github:Hum2a/postmark-valley#180");
    expect(ticketIdFromPathname("/issues/github%3AHum2a%2Fpostmark-valley%23180")).toBe("github:Hum2a/postmark-valley#180");
    expect(ticketIdFromPathname("/issues/LAB-1")).toBe("LAB-1");
  });
});
