import { describe, expect, it } from "vitest";

import { registerSettingsLeaveGuard, runAfterSettingsLeave, settingsLeaveAllowed } from "./settings-leave-guard";

describe("runAfterSettingsLeave", () => {
  it("leaves at once when no editor holds a draft", () => {
    let left = false;
    runAfterSettingsLeave(() => { left = true; });
    expect(left).toBe(true);
  });

  it("asks the editor and leaves only when the person agrees", async () => {
    let answer = false;
    const unregister = registerSettingsLeaveGuard(() => Promise.resolve(answer));
    let left = false;
    runAfterSettingsLeave(() => { left = true; });
    await Promise.resolve();
    expect(left).toBe(false);
    answer = true;
    runAfterSettingsLeave(() => { left = true; });
    await Promise.resolve();
    expect(left).toBe(true);
    unregister();
  });

  it("keeps the other draft guarded when one editor is closed", async () => {
    let prompts = 0;
    const first = registerSettingsLeaveGuard(async () => { prompts += 1; return false; });
    const second = registerSettingsLeaveGuard(async () => { prompts += 1; return false; });
    try {
      expect(await settingsLeaveAllowed()).toBe(false);
      expect(prompts).toBe(1);
      first();
      expect(await settingsLeaveAllowed()).toBe(false);
      expect(prompts).toBe(2);
    } finally {
      first();
      second();
    }
  });
});
