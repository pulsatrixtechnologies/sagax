// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { messageBar } from "@/lib/interface-layout";
import { applySettingsSearch } from "@/lib/settings-search";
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
