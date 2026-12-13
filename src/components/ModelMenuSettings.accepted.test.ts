// A saved effort the provider no longer accepts stays visible and is not applied.
import { describe, expect, it } from "vitest";

import { effortMenuView } from "./ModelMenuSettings";

describe("accepted choices on the effort line", () => {
  it("keeps a saved effort the list no longer accepts, and Default is not current", () => {
    const refused = effortMenuView(["low", "medium"], "max");
    expect(refused.unavailable).toBe("max");
    expect(refused.applied).toBeUndefined();
    expect(refused.defaultCurrent).toBe(false);
    const kept = effortMenuView(["low", "medium"], "low");
    expect(kept).toMatchObject({ applied: "low", defaultCurrent: false });
    expect(kept.unavailable).toBeUndefined();
    expect(effortMenuView(["low", "medium"], undefined).defaultCurrent).toBe(true);
  });
});
