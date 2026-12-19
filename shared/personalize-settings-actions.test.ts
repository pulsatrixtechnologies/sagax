// M-20261216-012: the personal switches are bot-reachable settings that
// write the one synced preference store, like every other appearance pref.
import { describe, expect, it } from "vitest";

import { settingSpec } from "./settings-actions.ts";
import { USER_PREFERENCE_KEYS } from "./user-preferences.ts";

const PREFS = {
  "appearance.sidePanelLibrary": "sagax.sidePanelLibrary.v1",
  "appearance.composerSuggestions": "sagax.composerSuggestions.v1",
  "appearance.projects": "sagax.projects.v1",
  "appearance.lightModelMenu": "sagax.lightModelMenu.v1",
  "appearance.hideSidebarAvatars": "sagax.hideSidebarAvatars.v1",
} as const;

describe("the personalization settings", () => {
  it("each reads and writes its own key of the person's preference store", () => {
    for (const [key, storage] of Object.entries(PREFS)) {
      const spec = settingSpec(key);
      expect(spec, key).toBeDefined();
      expect(spec!.value, key).toBe("enum:on|off");
      expect(USER_PREFERENCE_KEYS).toContain(storage);
      expect(spec!.read!({}), key).toMatchObject({ path: "/api/me/preferences", preference: storage });
      expect(spec!.write!({ target: "t1", botId: "b1" }, "on"), key).toEqual({ ui: "setPreference", input: { key: storage, value: "on" } });
    }
  });

  // #8695: the accent of a 1:1 conversation is the person's own, bot-reachable like the switches
  it("carries the accent of a 1:1 conversation, the bot's color or black", () => {
    const spec = settingSpec("appearance.chatAccent");
    expect(spec!.value).toBe("enum:bot|black");
    expect(USER_PREFERENCE_KEYS).toContain("sagax.chatAccent.v1");
    expect(spec!.read!({})).toMatchObject({ path: "/api/me/preferences", preference: "sagax.chatAccent.v1" });
    expect(spec!.write!({ target: "t1", botId: "b1" }, "black")).toEqual({ ui: "setPreference", input: { key: "sagax.chatAccent.v1", value: "black" } });
  });

  it("no longer carries the old projectPlaces row", () => {
    expect(settingSpec("appearance.projectPlaces")).toBeUndefined();
  });
});