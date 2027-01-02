// @vitest-environment happy-dom
// The points over the account button: as words alone, a click goes through to
// the button under them; with the trophy, they keep a click of their own.
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { GamertagButton } from "./SidebarProfileMenu";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

it.each([[false, true], [true, false]])("with the trophy %s, lets the pointer through: %s", async (trophy, through) => {
  const host = document.createElement("div");
  const slot = document.createElement("span");
  document.body.append(host, slot);
  const root = createRoot(host);
  const onOpen = vi.fn();
  await act(async () => root.render(createElement(GamertagButton, { points: "110 pts", label: "Achievements", size: 12, slot, root: host, onOpen, trophy })));
  const button = host.querySelector("button")!;
  expect(button.classList.contains("pointer-events-none")).toBe(through);
  // the keyboard still reaches it
  expect(button.tabIndex).toBe(0);
  button.click();
  expect(onOpen).toHaveBeenCalledOnce();
  await act(async () => root.unmount());
  host.remove();
  slot.remove();
});
