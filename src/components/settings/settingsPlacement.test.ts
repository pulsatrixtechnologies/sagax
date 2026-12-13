import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Available } from "../SettingsPrimitives";
import { CARD_KEYWORDS, SECTIONS } from "./settings-nav";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

describe("Settings placement (the owner 2026-11-08)", () => {
  it("Available renders nothing for an option made impossible by context", () => {
    expect(renderToStaticMarkup(createElement(Available, { when: false, children: createElement("p", null, "My Chrome") }))).toBe("");
    expect(renderToStaticMarkup(createElement(Available, { when: true, children: createElement("p", null, "ok") }))).toBe("<p>ok</p>");
  });

  it("Developer holds the moved cards, whatever Advanced mode says", () => {
    const dev = read("./DeveloperSettings.tsx");
    for (const needle of ["ModelsDeveloperCards", "OrgGrokBridgePolicy", "OrgGithubApp", "resetOnly", 'part="schedule"', "InterfaceModeRow"]) {
      expect(dev, needle).toContain(needle);
    }
    // D-20261208-057: Release notes opens the version browser from Updates.
    expect(dev).not.toContain("requestReleaseNotes");
    const modal = read("../SettingsModal.tsx");
    for (const needle of ['rowId="releaseNotes"', 'requestReleaseNotes("browse")', '<SubPageEntry id="updates.about"']) expect(modal, needle).toContain(needle);
    expect(modal).not.toContain('<SubPageEntry id="updates.advanced"');
    // D-20261208-043: Advanced is the last row of General > System
    const general = read("./AppPage.tsx");
    expect(general).toContain('<SubPageEntry id="general.advanced"');
    expect(general).toContain('t("settings.sub.advanced.summary")');
    // never folded: no advanced flag on the moved groups
    expect(dev).not.toMatch(/advanced\s*[=}]/);
  });

  it("Edit several is the standard right-aligned header action, not a tab", () => {
    const src = read("./BotModelsSettings.tsx");
    expect(src).toMatch(/editing \? PRIMARY_PILL : PILL, "ml-auto"/);
  });

  it("the Usage page's status lines use the Settings type scale", () => {
    const src = read("../UsageSection.tsx");
    expect(src).toContain("text-[13px] text-ink-secondary");
  });

  it("search finds the moved options on General (Advanced is the former Developer), not on Updates", () => {
    const general = SECTIONS.find((s) => s.id === "general")!.keywords;
    for (const k of ["advanced mode", "scheduled update", "github oauth", "server environment", "prompt cache"]) expect(general).toContain(k);
    // Updated for D-20261211-004: Updates is a card of General, no page of its own; the words stay on
    // General and on no other page.
    for (const other of SECTIONS.filter((s) => s.id !== "general")) {
      for (const k of ["advanced mode", "scheduled update", "github oauth", "server environment", "prompt cache"]) expect(other.keywords, `${other.id}: ${k}`).not.toContain(k);
    }
    expect(CARD_KEYWORDS["general.interface"]).toEqual([]);
  });
});
