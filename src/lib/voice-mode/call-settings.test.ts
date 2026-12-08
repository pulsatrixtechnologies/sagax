import { describe, expect, it } from "vitest";

import { cleanCallSettings, DEFAULT_CALL_SETTINGS } from "./call-settings";

describe("CallSettings.fullDuplex default", () => {
  it("is on, and a stored off does not turn it off", () => {
    expect(DEFAULT_CALL_SETTINGS.fullDuplex).toBe(true);
    expect(cleanCallSettings({ input: "auto", pause: "short" }).fullDuplex).toBe(true);
    expect(cleanCallSettings({ fullDuplex: true, fullDuplexRev: 3 }).fullDuplex).toBe(true);
    expect(cleanCallSettings({ fullDuplex: false, fullDuplexRev: 3 }).fullDuplex).toBe(true);
  });

  it("ignores an older stored on or off the same way", () => {
    expect(cleanCallSettings({ fullDuplex: true, fullDuplexRev: 2 }).fullDuplex).toBe(true);
    expect(cleanCallSettings({ fullDuplex: false }).fullDuplex).toBe(true);
    expect(cleanCallSettings({ fullDuplex: "yes" }).fullDuplex).toBe(true);
  });
});
