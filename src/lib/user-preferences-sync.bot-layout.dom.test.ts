// @vitest-environment happy-dom
// #10518 C: a bot that writes the layout is not an older app: its reset of a
// placed context and its explicit hidden list stand as written on this device.
import { afterEach, describe, expect, it } from "vitest";

import { defaultUiLayout, getUiLayout, resetUiLayoutStoreForTests, setUiLayout } from "./ui-layout/preference";
import type { UiLayoutV1, ZoneLayout } from "./ui-layout/types";
import { applyBotPreference } from "./user-preferences-sync";

const zone = (over: Partial<ZoneLayout> = {}): ZoneLayout => ({ order: ["plus", "model", "usage", "voice"], hidden: [], left: 1, usagePlacement: "inBar", ...over });
const withBar = (next: ZoneLayout): UiLayoutV1 => { const layout = defaultUiLayout(); return { ...layout, zones: { ...layout.zones, composerBar: next } }; };
const bar = () => getUiLayout().zones.composerBar;
const botWrites = (composerBar: Record<string, unknown>) =>
  applyBotPreference("sagax.uiLayout.v1", JSON.stringify({ version: 1, zones: { composerBar } }));

afterEach(() => resetUiLayoutStoreForTests());

describe("a bot's layout write on this device (#10518 C)", () => {
  it("resets a placed context and shows a hidden context again", () => {
    setUiLayout(withBar(zone({ order: ["plus", "context", "model", "usage", "voice"], left: 1 })));
    expect(bar().order).toContain("context");
    botWrites({ order: ["plus", "model", "usage", "voice"], hidden: [], left: 1 });
    expect(bar().order).not.toContain("context");
    // hidden, it comes back with an explicit hidden list
    setUiLayout(withBar(zone({ order: ["plus", "model", "usage", "voice"], hidden: ["context"] })));
    expect(bar().hidden).toContain("context");
    botWrites({ order: ["plus", "model", "usage", "voice"], hidden: [] });
    expect(bar().hidden).not.toContain("context");
  });
});
