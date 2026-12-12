// @vitest-environment happy-dom
// Exercise the real preference and the global Customize listener together:
// the same gesture must never leave two menus or toggle the pin twice.
import { act, createElement, Fragment } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { t } from "@/lib/i18n";
import { latestWebPanels, resetWebPanelsForTests, setWebPanels } from "@/lib/web-panel-preferences";
import * as pins from "@/lib/web-panels";
import { ChatPinnedPages } from "./ChatPinnedPages";
import { ChatHeaderBar } from "./ChatHeaderBar";
import { UiCustomizeContextMenu } from "./ui-customize/UiCustomizeMenu";

let root: Root;
let width: number;
const panels = ["Harbor report", "Wharf map"].map((name, i) => ({
  name, id: "panel-" + i, page: { pageId: "harborPage" + i, botId: "scout", threadId: "deck" },
}));
const el = (selector: string) => document.querySelector<HTMLElement>(selector)!;
const chip = "[data-chat-pinned-page]";
const menu = "[data-ui-customize-menu]";
const rows = () => [...document.querySelectorAll<HTMLElement>(menu + " [role=menuitem]")];
const labels = () => rows().map((item) => item.textContent);
const expected = () => [
  t("pages.unpinFromBar"), t("pages.open"), t("pages.openWindow"), t("pages.share"),
  t("pages.download"), t("rename.aria"), t("ui.customize.menu.action"),
];

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  width = 900;
  const host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    if (this.matches(menu)) return new DOMRect(0, 0, 180, rows().length * 32);
    if (this.matches("[data-chat-header-bar]")) return new DOMRect(0, 0, width, 52);
    if (this.matches("[data-chat-header-center]")) return new DOMRect(width / 2, 0, 80, 36);
    return new DOMRect(0, 0, 110, 36);
  });
});
afterEach(() => {
  act(() => root.unmount());
  resetWebPanelsForTests();
  document.body.replaceChildren();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function render(fields = {}, count = 2) {
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({
    page: { id: "harborPage0", title: panels[0]!.name, versions: [{ n: 1 }], ...fields },
  })));
  setWebPanels(panels.slice(0, count));
  act(() => root.render(createElement(Fragment, null,
    createElement(ChatHeaderBar, {
      "data-ui-customize-zone": "conversationHeader",
      start: createElement(ChatPinnedPages),
      center: createElement("button", { "data-chat-pill": "" }, "Scout"),
    }),
    createElement(UiCustomizeContextMenu),
  )));
}

async function context(node: HTMLElement, key?: string) {
  node.focus();
  const init = { bubbles: true, cancelable: true };
  const event = key ? new KeyboardEvent("keydown", { ...init, key, shiftKey: key === "F10" })
    : new MouseEvent("contextmenu", { ...init, button: 2 });
  await act(async () => { node.dispatchEvent(event); });
  expect(event.defaultPrevented).toBe(true);
  expect(document.querySelectorAll(menu)).toHaveLength(1);
}

it("flips the shared menu above the click when loaded actions no longer fit below it", async () => {
  vi.stubGlobal("innerHeight", 400);
  render();
  const response = Promise.withResolvers<Response>();
  vi.mocked(fetch).mockReturnValueOnce(response.promise);
  await act(async () => {
    el(chip).dispatchEvent(new MouseEvent("contextmenu", {
      bubbles: true, cancelable: true, button: 2, clientY: 300,
    }));
  });
  const popup = el(menu);
  expect(popup.style.top).toBe("300px");
  await act(async () => {
    response.resolve(Response.json({
      page: { id: "harborPage0", title: panels[0]!.name, versions: [{ n: 1 }] },
    }));
  });
  expect(labels()).toEqual(expected());
  expect(el(menu)).toBe(popup);
  expect(popup.getBoundingClientRect().height + parseFloat(popup.style.top)).toBe(300);
});

it("puts Unpin first and Customize last, removes once and focuses the following chip", async () => {
  render();
  const toggle = vi.spyOn(pins, "togglePinnedPage");
  await context(el(chip));
  expect(labels()).toEqual(expected());
  await act(async () => rows()[0]!.click());
  expect(toggle).toHaveBeenCalledTimes(1);
  expect(latestWebPanels()).toEqual(panels.slice(1));
  expect(document.querySelectorAll(chip)).toHaveLength(1);
  expect(document.activeElement).toBe(el(chip));
});

it.each(["ContextMenu", "F10"])("opens the same actions with %s and returns to the bot after the last pin", async (key) => {
  render({}, 1);
  await context(el(chip), key);
  expect(labels()).toEqual(expected());
  expect(document.activeElement).toBe(rows()[0]);
  await act(async () => rows()[0]!.click());
  expect(el(chip)).toBeNull();
  expect(document.activeElement).toBe(el("[data-chat-pill]"));
});

it("omits owner actions on a page received from another person", async () => {
  render({ sharedBy: "River" });
  await context(el(chip));
  expect(labels()).toEqual([...expected().slice(0, 3), expected().at(-1)]);
});

it("keeps a conversation-only page out of Share even in overflow", async () => {
  width = 220;
  render({ conversationOnly: true });
  act(() => el("[data-pinned-overflow-slot] button").click());
  await context(el("[data-menu-key]"));
  expect(labels()).toEqual(expected().filter((label) => label !== t("pages.share")));
  await act(async () => rows()[0]!.click());
  expect(latestWebPanels()).toEqual(panels.slice(1));
});

it("leaves the rest of the header with just Customize", async () => {
  render();
  await context(el("[data-chat-header-bar]"));
  expect(labels()).toEqual([t("ui.customize.menu.action")]);
});

it("keeps only local commands when the page is gone", async () => {
  render();
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({}, { status: 404 })));
  await context(el(chip));
  expect(labels()).toEqual([t("pages.unpinFromBar"), t("ui.customize.menu.action")]);
});

it("navigates to Customize by keyboard and returns to the chip on Escape", async () => {
  render();
  const first = el(chip);
  await context(first, "F10");
  const press = (key: string) => act(() => {
    document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
  });
  press("End");
  expect(document.activeElement).toBe(rows().at(-1));
  press("Escape");
  expect(el(menu)).toBeNull();
  expect(document.activeElement).toBe(first);
});
