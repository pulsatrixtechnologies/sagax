// @vitest-environment happy-dom
// The left column's width until the person drags it (#10941).
import { afterEach, expect, it } from "vitest";
import { interfaceLayoutChoice } from "@/lib/interface-layout";
import { SIDEBAR_DEFAULT_WIDTH } from "@/lib/sidebar-preferences";
import { SIDEBAR_WIDTH_KEY, readSidebarWidth } from "./helpers";

afterEach(() => { localStorage.clear(); interfaceLayoutChoice.set("sagax"); });

it("is the layout's own, 320 px for Claude, and the person's once they chose one", () => {
  expect(readSidebarWidth()).toBe(SIDEBAR_DEFAULT_WIDTH);
  interfaceLayoutChoice.set("claude");
  expect(readSidebarWidth()).toBe(320);
  localStorage.setItem(SIDEBAR_WIDTH_KEY, "300");
  expect(readSidebarWidth()).toBe(300);
});
