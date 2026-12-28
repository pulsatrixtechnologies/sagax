import { describe, expect, it } from "vitest";
import { PERSPICAX_UNAVAILABLE_WHY, perspicaxUnavailableRow, perspicaxUnavailableWhy } from "./mcp-availability.ts";

describe("PERSPICAX_UNAVAILABLE_WHY", () => {
  it("no_delegation says the person has no recent sign-in and what to do, never that they refused routines (Perspicax 1.8.15)", () => {
    const why = PERSPICAX_UNAVAILABLE_WHY.no_delegation;
    expect(why).toContain("no recent sign-in to Sagax");
    expect(why).toContain("sign in to Sagax again");
    expect(why).not.toMatch(/allow/i);
  });
});

describe("perspicaxUnavailableRow", () => {
  it("says the rate limit sentence on the activity row, and the code for the other reasons (fix 2, e2e S6-14b)", () => {
    expect(perspicaxUnavailableRow(["Dispatch"], "bob", "rate_limited")).toBe("Perspicax: Dispatch unavailable for bob: Perspicax is rate limiting this server; try again in a minute");
    expect(perspicaxUnavailableRow(["Dispatch", "Billing"], "Carol", "not_held")).toBe("Perspicax: Dispatch, Billing unavailable for Carol (not_held)");
  });

  it("surfaces Perspicax's invalid_target description when present", () => {
    expect(perspicaxUnavailableWhy("not_held", "Carol does not hold profile Dispatch")).toBe("Carol does not hold profile Dispatch");
    expect(perspicaxUnavailableWhy("not_held")).toBe(PERSPICAX_UNAVAILABLE_WHY.not_held);
    expect(perspicaxUnavailableRow(["Dispatch"], "Carol", "not_held", "Carol does not hold profile Dispatch"))
      .toBe("Perspicax: Dispatch unavailable for Carol: Carol does not hold profile Dispatch");
  });
});
