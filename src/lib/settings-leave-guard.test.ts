import { describe, expect, it } from "vitest";

import { runAfterSettingsLeave, setSettingsLeaveGuard } from "./settings-leave-guard";

describe("runAfterSettingsLeave", () => {
  it("leaves at once when no editor holds a draft", () => {
    setSettingsLeaveGuard(null);
    let left = false;
    runAfterSettingsLeave(() => { left = true; });
    expect(left).toBe(true);
  });

  it("asks the editor and leaves only when the person agrees", async () => {
    let answer = false;
    setSettingsLeaveGuard(() => Promise.resolve(answer));
    let left = false;
    runAfterSettingsLeave(() => { left = true; });
    await Promise.resolve();
    expect(left).toBe(false);
    answer = true;
    runAfterSettingsLeave(() => { left = true; });
    await Promise.resolve();
    expect(left).toBe(true);
    setSettingsLeaveGuard(null);
  });
});
