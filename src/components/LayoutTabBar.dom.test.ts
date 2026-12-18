// @vitest-environment happy-dom
// Interface layouts, lot D4b (M-20261217-036, #8349): the tab bar a layout
// with `under: "tabs"` draws under the message box, as Claude Duet draws
// Chat, Tasks and Make: Sagax's own names (Conversation, Tasks, Library),
// one tab per view the frame has, the arrows moving between them.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { setLocale, t } from "@/lib/i18n";
import { LayoutTabBar, type LayoutTab } from "./LayoutTabBar";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
let host: HTMLDivElement;
let picked: LayoutTab[];

async function draw(tab: LayoutTab, tabs: readonly LayoutTab[] = ["chat", "tasks", "library"]) {
  await act(async () => { root.render(createElement(LayoutTabBar, { tabs, tab, onTab: (next: LayoutTab) => { picked.push(next); } })); });
}
const tabButtons = () => [...host.querySelectorAll<HTMLButtonElement>('[role="tab"]')];

beforeEach(() => {
  setLocale("en");
  picked = [];
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => { root.unmount(); });
  host.remove();
});

describe("the layout's tab bar", () => {
  it("names each view with Sagax's own words, the current one selected", async () => {
    await draw("chat");
    expect(host.querySelector('[role="tablist"]')).not.toBeNull();
    expect(tabButtons().map((tab) => tab.textContent)).toEqual([t("shortcuts.group.chat"), t("botTasks.title"), t("botPanel.tab.library")]);
    expect(tabButtons().map((tab) => tab.getAttribute("aria-selected"))).toEqual(["true", "false", "false"]);
    expect(tabButtons()[0]!.tabIndex).toBe(0);
    expect(tabButtons()[1]!.tabIndex).toBe(-1);
    setLocale("fr");
    await draw("library");
    expect(tabButtons().map((tab) => tab.textContent)).toEqual(["Conversation", "Tâches", "Bibliothèque"]);
  });

  it("draws only the views it is given", async () => {
    await draw("chat", ["chat", "library"]);
    expect(tabButtons()).toHaveLength(2);
  });

  it("a click or an arrow picks a view", async () => {
    await draw("chat");
    await act(async () => { tabButtons()[2]!.click(); });
    expect(picked).toEqual(["library"]);
    await act(async () => { tabButtons()[0]!.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true })); });
    await act(async () => { tabButtons()[0]!.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true })); });
    expect(picked).toEqual(["library", "tasks", "library"]);
  });
});
