// M-20261216-012: the personal switches (that request's four, then Hide bot
// avatars), off by default, each off changes nothing. Lot L0 posed them
// unwired, so no row shows until the interface lot that delivers the
// behaviour wires it.
import { afterEach, describe, expect, it } from "vitest";

import { USER_PREFERENCE_KEYS } from "../../shared/user-preferences";
import { PERSONALIZE_PREFERENCES, personalizeVisible } from "./personalize-preferences";

const KEYS = {
  sidePanelLibrary: "sagax.sidePanelLibrary.v1",
  composerSuggestions: "sagax.composerSuggestions.v1",
  projects: "sagax.projects.v1",
  lightModelMenu: "sagax.lightModelMenu.v1",
  hideSidebarAvatars: "sagax.hideSidebarAvatars.v1",
} as const;

const ctx = { followUpsOn: true, remoteActive: false };

afterEach(() => {
  try { localStorage.clear(); } catch { /* no storage in this environment */ }
});

describe("the personalization registry (M-20261216-012)", () => {
  it("poses the options, each in the one synced preference list", () => {
    expect(PERSONALIZE_PREFERENCES.map((entry) => entry.key).sort()).toEqual(Object.values(KEYS).sort());
    for (const key of Object.values(KEYS)) expect(USER_PREFERENCE_KEYS).toContain(key);
    const groups = PERSONALIZE_PREFERENCES.map((entry) => `${entry.id}:${entry.group}`).sort();
    expect(groups).toEqual([
      "composerSuggestions:conversation",
      "hideSidebarAvatars:sidebar",
      "lightModelMenu:conversation",
      "projects:sidebar",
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

  // Lot L0 kept every entry unwired so no row reached the screen before a
  // behaviour shipped. Lot L1a delivers the side-panel Library-first opening
  // and lot L2b the message-box follow-up suggestions (D-20261216-035,
  // D-20261216-036) and lot L4b the light model menu, Hide bot avatars ships
  // wired with its behaviour, and the projects' last lot (P10, #8195) wires
  // the Projects switch, so all five entries are wired; an entry outside this
  // list would stay unwired until its lot.
  it("shows only the wired options: L1a, L2b, L4b, Hide bot avatars and P10 wire their switches", () => {
    const wiredIds = ["sidePanelLibrary", "composerSuggestions", "lightModelMenu", "hideSidebarAvatars", "projects"];
    for (const entry of PERSONALIZE_PREFERENCES) {
      if (!wiredIds.includes(entry.id)) {
        expect(entry.wired, entry.id).toBe(false);
        expect(personalizeVisible(entry, ctx), entry.id).toBe(false);
      }
    }
    for (const id of wiredIds) {
      const entry = PERSONALIZE_PREFERENCES.find((e) => e.id === id)!;
      expect(entry.wired, id).toBe(true);
      expect(personalizeVisible(entry, ctx), id).toBe(true);
    }
    const composer = PERSONALIZE_PREFERENCES.find((entry) => entry.id === "composerSuggestions")!;
    expect(personalizeVisible(composer, { followUpsOn: false, remoteActive: false }), "follow-ups off hides the row").toBe(false);
  });

  it("shows a row only once wired, and hides an impossible option", () => {
    const byId = new Map(PERSONALIZE_PREFERENCES.map((entry) => [entry.id, entry]));
    const composer = byId.get("composerSuggestions")!;
    const light = byId.get("lightModelMenu")!;
    const projects = byId.get("projects")!;
    expect(composer.wired = true).toBe(true);
    expect(personalizeVisible(composer, ctx)).toBe(true);
    expect(personalizeVisible(composer, { followUpsOn: false, remoteActive: false }), "no follow-ups, no row").toBe(false);
    expect(light.wired = true).toBe(true);
    expect(personalizeVisible(light, { followUpsOn: true, remoteActive: true }), "remote client has no model pill").toBe(false);
    expect(personalizeVisible(light, ctx)).toBe(true);
    projects.wired = false;
    expect(personalizeVisible(projects, ctx), "unwired still hidden").toBe(false);
    expect(projects.wired = true).toBe(true);
    expect(personalizeVisible(projects, ctx)).toBe(true);
    composer.wired = false;
    light.wired = false;
  });
});