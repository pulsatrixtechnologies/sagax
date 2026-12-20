import type { Window as HappyWindow } from "happy-dom";
import { afterEach } from "vitest";
import { INTERFACE_LAYOUTS, interfaceLayoutChoice, type InterfaceLayoutId } from "@/lib/interface-layout";
import { SIDEBAR_DRAWER_BELOW } from "@/lib/sidebar-preferences";

declare const window: HappyWindow;
const { happyDOM } = window;
const desktopWidth = window.innerWidth;
afterEach(() => happyDOM.setViewport({ width: desktopWidth }));

// Duet falls back to Sagax on desktop. Set the viewport before mounting so
// happy-dom evaluates the real sidebar media queries for each layout.
export function selectLayoutForViewport(id: InterfaceLayoutId) {
  const width = INTERFACE_LAYOUTS[id].surfaces === "phone" ? SIDEBAR_DRAWER_BELOW - 1 : desktopWidth;
  happyDOM.setViewport({ width });
  interfaceLayoutChoice.set(id);
}
