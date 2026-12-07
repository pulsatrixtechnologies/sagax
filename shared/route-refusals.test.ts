import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import { isRouteRefusal, ROUTE_REFUSAL } from "./route-refusals.ts";

describe("route refusals (M-20261207-060)", () => {
  it("knows each reason whatever its spaces, and nothing else", () => {
    for (const reason of Object.values(ROUTE_REFUSAL)) {
      expect(isRouteRefusal(reason), reason).toBe(true);
      expect(isRouteRefusal(` ${reason.replace(/ /g, "\n ")} `), reason).toBe(true);
    }
    expect(isRouteRefusal("Claude is overloaded right now. Try again in a few minutes.")).toBe(false);
    expect(isRouteRefusal(`${ROUTE_REFUSAL.otherPersonRoom}: nothing was sent`)).toBe(false);
  });

  it("the iPhone hides the same reasons (ios/Sources/CompanionCore/FailureDedup.swift)", () => {
    const swift = readFileSync(new URL("../ios/Sources/CompanionCore/FailureDedup.swift", import.meta.url), "utf8");
    const block = /static let routeRefusals: Set<String> = \[([\s\S]*?)\]/.exec(swift)?.[1] ?? "";
    const listed = [...block.matchAll(/"((?:[^"\\]|\\.)*)"/g)].map((match) => match[1]);
    expect(listed.sort()).toEqual(Object.values(ROUTE_REFUSAL).sort());
  });
});
