// @vitest-environment happy-dom
// The account menu opens above its button: its rows answer the keyboard, and
// the focus goes back to the button when it closes.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { SidebarPopoverMenu } from "./SidebarPopoverMenu";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;
const onSelect = vi.fn();
const focused = () => document.activeElement?.getAttribute("data-menu-key") ?? document.activeElement?.getAttribute("aria-label");
const press = async (key: string) => {
  await act(async () => { document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })); });
};
const mount = async (docked: boolean) => {
  await act(async () => {
    root.render(createElement(SidebarPopoverMenu, {
      docked,
      ariaLabel: "Account",
      items: ["usage", "settings", "help"].map((key) => ({ key, label: key, onSelect: () => onSelect(focused()) })),
      renderTrigger: () => "Alex",
    }));
  });
};
const trigger = () => host.querySelector<HTMLButtonElement>('button[aria-label="Account"]')!;

beforeEach(() => {
  onSelect.mockClear();
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});

it("moves through the rows with the arrows, Home and End, and Escape returns to the button", async () => {
  await mount(false);
  trigger().focus();
  await act(async () => trigger().click());
  expect(focused()).toBe("usage");
  const walk = [];
  for (const key of ["ArrowDown", "End", "ArrowDown", "ArrowUp", "Home"]) {
    await press(key);
    walk.push(focused());
  }
  expect(walk).toEqual(["settings", "help", "usage", "help", "usage"]);
  await press("Escape");
  expect(focused()).toBe("Account");
  expect(trigger().getAttribute("aria-expanded")).toBe("false");
});

it("gives the focus back to the button before a row runs", async () => {
  await mount(false);
  await act(async () => trigger().click());
  await press("ArrowDown");
  await act(async () => (document.activeElement as HTMLButtonElement).click());
  expect(onSelect).toHaveBeenCalledWith("Account");
});

it("leaves the focus alone in a menu that stays open in the page", async () => {
  await mount(true);
  expect(document.activeElement).toBe(document.body);
});
