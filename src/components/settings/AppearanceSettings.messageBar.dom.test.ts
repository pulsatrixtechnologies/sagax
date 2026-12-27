// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { messageBar } from "@/lib/interface-layout";
import { applySettingsSearch } from "@/lib/settings-search";
import { QuestionPlacementRow } from "./QuestionPlacementRow";
import { MessageBarRow } from "./AppearanceSettings";

vi.mock("@/state/store", () => ({ api: vi.fn() }));

it("offers Compact by default and finds the message bar by either choice", async () => {
  localStorage.clear();
  const pane = document.createElement("div");
  document.body.append(pane);
  const root = createRoot(pane);
  try {
    act(() => root.render(createElement(MessageBarRow)));
    const row = pane.querySelector('[data-settings-row="messageBar"]')!;
    const trigger = row.querySelector("button")!;
    expect(trigger.textContent).toContain("Compact");
    for (const term of ["Message bar", "Compact", "Expanded"]) {
      expect(applySettingsSearch(pane, term)).toBe(row);
    }
    await act(async () => { trigger.click(); });
    const options = [...document.querySelectorAll<HTMLElement>('[role="option"], [role="menuitemradio"], [role="menuitem"]')];
    expect(options.map(option => option.textContent?.trim())).toEqual(["Compact", "Expanded"]);
    await act(async () => { options[1]!.click(); });
    expect(trigger.textContent).toContain("Expanded");
    expect(localStorage.getItem(messageBar.key)).toBe("expanded");
  } finally {
    act(() => root.unmount());
    pane.remove();
    localStorage.clear();
  }
});

it("switches focus in Appearance without replacing the custom panel or page choice", async () => {
  const { FocusLayoutRows } = await import("./AppearanceSettings");
  const { focusPins, fullPage } = await import("@/lib/focus-pins");
  const { getUiLayout, setUiLayout, resetUiLayoutStoreForTests } = await import("@/lib/ui-layout/preference");
  const { hideInZone, moveInZone } = await import("@/lib/ui-layout/draft");
  const original = getUiLayout();
  setUiLayout(hideInZone(moveInZone(original, "botPanelButtons", "share", 0), "botPanelButtons", "gear"));
  const saved = structuredClone(getUiLayout().zones);
  const pane = document.body.appendChild(document.createElement("div"));
  const root = createRoot(pane);
  try {
    act(() => root.render(createElement(FocusLayoutRows)));
    const click = (id: string) => act(() => pane.querySelector<HTMLButtonElement>(`[data-settings-row="${id}"] button`)!.click());
    expect(fullPage.get()).toBe("off");
    click("fullPage");
    click("focusPins");
    expect(focusPins.get()).toBe("on");
    click("focusPins");
    expect(focusPins.get()).toBe("off");
    expect(fullPage.get()).toBe("on");
    expect(getUiLayout().zones).toEqual(saved);
  } finally {
    act(() => root.unmount());
    pane.remove();
    localStorage.clear();
    resetUiLayoutStoreForTests();
  }
});

it("finds either question position and saves a change from the default dock", async () => {
  const pane = document.body.appendChild(document.createElement("div"));
  const root = createRoot(pane);
  localStorage.clear();
  try {
    act(() => root.render(createElement(QuestionPlacementRow)));
    const row = pane.querySelector('[data-settings-row="dockQuestions"]')!;
    const trigger = row.querySelector("button")!;
    expect(trigger.textContent).toContain("Docked");
    expect(applySettingsSearch(pane, "In the conversation")).toBe(row);
    await act(async () => { trigger.click(); });
    const options = [...document.querySelectorAll<HTMLElement>('[role="option"], [role="menuitemradio"], [role="menuitem"]')];
    expect(options.map(option => option.textContent?.trim())).toEqual(["Docked", "In the conversation"]);
    await act(async () => { options[1]!.click(); });
    expect(trigger.textContent).toContain("In the conversation");
    expect(localStorage.getItem("sagax.dockQuestions.v1")).toBe("off");
  } finally {
    act(() => root.unmount());
    pane.remove();
    localStorage.clear();
  }
});
