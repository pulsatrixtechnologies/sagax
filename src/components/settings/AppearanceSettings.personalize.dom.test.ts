// @vitest-environment happy-dom
// M-20261216-012: the four personal switches stay off the screen until their
// interface lot wires them; then an impossible option is hidden, never greyed.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/state/store", () => ({ api: vi.fn() }));

import { PERSONALIZE_PREFERENCES } from "@/lib/personalize-preferences";
import { PersonalizeRows } from "./AppearanceSettings";

let root: Root;
let container: HTMLDivElement;
// reason (D-20261206-089): lots L1a and L4b of M-20261216-012 wired their
// switches in the source; the reset restores that source state so each test
// starts from the same wiring.
const SOURCE_WIRED = new Map(PERSONALIZE_PREFERENCES.map((entry) => [entry.id, entry.wired]));
const resetWired = () => {
  for (const entry of PERSONALIZE_PREFERENCES) entry.wired = SOURCE_WIRED.get(entry.id)!;
};

beforeEach(() => {
  resetWired();
  try { localStorage.clear(); } catch { /* no storage */ }
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  resetWired();
});

const rows = () => [...container.querySelectorAll("[data-settings-row]")].map((row) => row.getAttribute("data-settings-row"));
const wire = (id: string, wired = true) => { PERSONALIZE_PREFERENCES.find((entry) => entry.id === id)!.wired = wired; };

describe("the personalization rows", () => {
  // Lot L0 kept every option off the screen while unwired. Lot L1a wires the
  // side-panel switch, lot L2b the composer suggestions, lot L4b the light
  // model menu and the projects' last lot (P10, #8195) the Projects switch, so
  // those four rows show, and Hide bot avatars ships wired; an unwired one
  // stays off. Each group renders in its own container.
  const renderGroup = (group: "conversation" | "sidebar") => {
    const box = document.createElement("div");
    document.body.append(box);
    const groupRoot = createRoot(box);
    act(() => groupRoot.render(createElement(PersonalizeRows, { group, remoteActive: false })));
    const ids = [...box.querySelectorAll("[data-settings-row]")].map((row) => row.getAttribute("data-settings-row"));
    act(() => groupRoot.unmount());
    box.remove();
    return ids;
  };
  it("keeps unwired options off the screen, and shows the wired rows", () => {
    expect(renderGroup("conversation")).toEqual(["personalize.composerSuggestions", "personalize.lightModelMenu"]);
    expect(renderGroup("sidebar")).toEqual(["personalize.projects", "personalize.sidePanelLibrary", "personalize.hideSidebarAvatars"]);
    wire("projects", false);
    expect(renderGroup("sidebar"), "an unwired option stays off the screen").toEqual(["personalize.sidePanelLibrary", "personalize.hideSidebarAvatars"]);
  });

  it("shows each wired row in its group, hiding an impossible option", () => {
    wire("sidePanelLibrary");
    wire("projects");
    act(() => root.render(createElement(PersonalizeRows, { group: "sidebar", remoteActive: false })));
    expect(rows()).toEqual(["personalize.projects", "personalize.sidePanelLibrary", "personalize.hideSidebarAvatars"]);
  });

  it("hides the composer suggestion when follow-ups are off and the model menu for a remote client", () => {
    wire("composerSuggestions");
    wire("lightModelMenu");
    act(() => root.render(createElement(PersonalizeRows, { group: "conversation", remoteActive: true })));
    expect(rows()).toEqual(["personalize.composerSuggestions"]);
    localStorage.setItem("sagax.followUpSuggestions.v1", "off");
    act(() => root.render(createElement(PersonalizeRows, { group: "conversation", remoteActive: false })));
    expect(rows(), "no follow-ups: only the composer row is hidden").toEqual(["personalize.lightModelMenu"]);
  });

  // #8492: a preset flips entries while the screen is open; the row list
  // shrinking on the same root must not crash the page.
  it("survives the row list changing size between renders (#8492)", () => {
    wire("composerSuggestions");
    wire("lightModelMenu");
    act(() => root.render(createElement(PersonalizeRows, { group: "conversation", remoteActive: false })));
    expect(rows()).toEqual(["personalize.composerSuggestions", "personalize.lightModelMenu"]);
    localStorage.setItem("sagax.followUpSuggestions.v1", "off");
    act(() => root.render(createElement(PersonalizeRows, { group: "conversation", remoteActive: false })));
    expect(rows()).toEqual(["personalize.lightModelMenu"]);
    localStorage.setItem("sagax.followUpSuggestions.v1", "on");
    act(() => root.render(createElement(PersonalizeRows, { group: "conversation", remoteActive: false })));
    expect(rows()).toEqual(["personalize.composerSuggestions", "personalize.lightModelMenu"]);
  });

  it("toggling a wired row writes its key on this computer", () => {
    wire("projects");
    act(() => root.render(createElement(PersonalizeRows, { group: "sidebar", remoteActive: false })));
    const toggle = container.querySelector('[role="group"][data-settings-row="personalize.projects"] [role="switch"]') as HTMLButtonElement;
    act(() => toggle.click());
    expect(localStorage.getItem("sagax.projects.v1")).toBe("on");
  });
});
it("offers independent search and routine visibility controls only on Grok", async () => {
  const { LayoutVisibilityRows } = await import("./AppearanceSettings");
  const { interfaceLayoutChoice } = await import("@/lib/interface-layout");
  act(() => root.render(createElement(LayoutVisibilityRows)));
  expect(rows()).toEqual([]);
  try {
    act(() => interfaceLayoutChoice.set("grok"));
    expect(rows()).toEqual(["routineSwitches", "routineStatistics", "searchFilters", "searchTiles", "searchDates"]);
    for (const button of container.querySelectorAll<HTMLButtonElement>('[role="switch"]')) {
      act(() => button.click());
      expect(button.getAttribute("aria-checked")).toBe("false");
      act(() => button.click());
    }
  } finally {
    act(() => interfaceLayoutChoice.set("sagax"));
  }
});
