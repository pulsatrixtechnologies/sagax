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
beforeEach(() => {
  try { localStorage.clear(); } catch { /* no storage */ }
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  for (const entry of PERSONALIZE_PREFERENCES) entry.wired = false;
});

const rows = () => [...container.querySelectorAll("[data-settings-row]")].map((row) => row.getAttribute("data-settings-row"));
const wire = (id: string, wired = true) => { PERSONALIZE_PREFERENCES.find((entry) => entry.id === id)!.wired = wired; };

describe("the personalization rows", () => {
  // Lot L0 kept every option off the screen while unwired. Lot L1a wires the
  // side-panel switch, so its row shows; the three unwired ones stay off.
  // Each group renders in its own container: the row counts differ now.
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
  it("keeps unwired options off the screen, and shows the wired side-panel row", () => {
    expect(renderGroup("conversation"), "no conversation option is wired yet").toEqual([]);
    expect(renderGroup("sidebar")).toEqual(["personalize.sidePanelLibrary"]);
  });

  it("shows each wired row in its group, hiding an impossible option", () => {
    wire("sidePanelLibrary");
    wire("projectPlaces");
    act(() => root.render(createElement(PersonalizeRows, { group: "sidebar", remoteActive: false })));
    expect(rows()).toEqual(["personalize.projectPlaces", "personalize.sidePanelLibrary"]);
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

  it("toggling a wired row writes its key on this computer", () => {
    wire("projectPlaces");
    act(() => root.render(createElement(PersonalizeRows, { group: "sidebar", remoteActive: false })));
    const toggle = container.querySelector('[role="group"][data-settings-row="personalize.projectPlaces"] [role="switch"]') as HTMLButtonElement;
    act(() => toggle.click());
    expect(localStorage.getItem("sagax.projectPlaces.v1")).toBe("on");
  });
});