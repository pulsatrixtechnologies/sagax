// M-20261216-012: four personal switches, off by default, each off changes
// nothing. Lot L0 only poses them: every registry entry stays unwired, so no
// row shows until the interface lot that delivers the behaviour wires it.
import { afterEach, describe, expect, it } from "vitest";

import { USER_PREFERENCE_KEYS } from "../../shared/user-preferences";
import { PERSONALIZE_PREFERENCES, personalizeVisible } from "./personalize-preferences";

const KEYS = {
  sidePanelLibrary: "sagax.sidePanelLibrary.v1",
  composerSuggestions: "sagax.composerSuggestions.v1",
  projectPlaces: "sagax.projectPlaces.v1",
  lightModelMenu: "sagax.lightModelMenu.v1",
} as const;

const ctx = { followUpsOn: true, remoteActive: false };

afterEach(() => {
  try { localStorage.clear(); } catch { /* no storage in this environment */ }
});

describe("the personalization registry (M-20261216-012)", () => {
  it("poses the four options, each in the one synced preference list", () => {
    expect(PERSONALIZE_PREFERENCES.map((entry) => entry.key).sort()).toEqual(Object.values(KEYS).sort());
    for (const key of Object.values(KEYS)) expect(USER_PREFERENCE_KEYS).toContain(key);
    const groups = PERSONALIZE_PREFERENCES.map((entry) => `${entry.id}:${entry.group}`).sort();
    expect(groups).toEqual([
      "composerSuggestions:conversation",
      "lightModelMenu:conversation",
      "projectPlaces:sidebar",
      "sidePanelLibrary:sidebar",
    ]);
  });

  it("reads off when absent and keeps the choice", () => {
    for (const entry of PERSONALIZE_PREFERENCES) {
      expect(entry.choice.get(), entry.id).toBe("off");
      entry.choice.set("on");
      expect(entry.choice.get(), entry.id).toBe("on");
      entry.choice.set("off");
      expect(entry.choice.get(), entry.id).toBe("off");
    }
  });

  it("wires each entry only when its lot delivers the behaviour", () => {
    // L0 posed every entry unwired; the composerSuggestions entry went wired
    // with its interface lot L2b (M-20261216-012), the other three wait for
    // their own lots, so only that one reaches the screen.
    const unwired = PERSONALIZE_PREFERENCES.filter((entry) => entry.id !== "composerSuggestions");
    for (const entry of unwired) {
      expect(entry.wired, entry.id).toBe(false);
      expect(personalizeVisible(entry, ctx), entry.id).toBe(false);
    }
    const composer = PERSONALIZE_PREFERENCES.find((entry) => entry.id === "composerSuggestions")!;
    expect(composer.wired).toBe(true);
    expect(personalizeVisible(composer, ctx)).toBe(true);
    expect(personalizeVisible(composer, { followUpsOn: false, remoteActive: false }), "follow-ups off hides the row").toBe(false);
  });

  it("shows a row only once wired, and hides an impossible option", () => {
    const byId = new Map(PERSONALIZE_PREFERENCES.map((entry) => [entry.id, entry]));
    const composer = byId.get("composerSuggestions")!;
    const light = byId.get("lightModelMenu")!;
    const projects = byId.get("projectPlaces")!;
    expect(composer.wired = true).toBe(true);
    expect(personalizeVisible(composer, ctx)).toBe(true);
    expect(personalizeVisible(composer, { followUpsOn: false, remoteActive: false }), "no follow-ups, no row").toBe(false);
    expect(light.wired = true).toBe(true);
    expect(personalizeVisible(light, { followUpsOn: true, remoteActive: true }), "remote client has no model pill").toBe(false);
    expect(personalizeVisible(light, ctx)).toBe(true);
    expect(personalizeVisible(projects, ctx), "unwired still hidden").toBe(false);
    expect(projects.wired = true).toBe(true);
    expect(personalizeVisible(projects, ctx)).toBe(true);
    composer.wired = false;
    light.wired = false;
    projects.wired = false;
  });
});