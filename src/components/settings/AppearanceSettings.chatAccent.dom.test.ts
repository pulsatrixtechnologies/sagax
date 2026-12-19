// @vitest-environment happy-dom
// #8695: the accent row of Settings > Appearance shows only where the worn
// theme offers the choice (the reference design's theme of the interface
// presets); on every other skin it is off the screen, never greyed.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/state/store", () => ({ api: vi.fn() }));

import { chatAccent } from "@/lib/chat-accent";
import { ChatAccentRow } from "./AppearanceSettings";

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
  document.documentElement.style.removeProperty("--skin-accent-black");
  document.documentElement.removeAttribute("data-skin");
});

const row = () => container.querySelector('[data-settings-row="chatAccent"]');

describe("the accent row", () => {
  it("is off the screen on a skin that does not offer the choice", () => {
    act(() => root.render(createElement(ChatAccentRow)));
    expect(row()).toBeNull();
  });

  it("shows on the theme that offers it, on the bot's color by default, and follows the person's choice", () => {
    document.documentElement.style.setProperty("--skin-accent-black", "#3b3b3b");
    act(() => root.render(createElement(ChatAccentRow)));
    expect(row()).not.toBeNull();
    expect(row()!.textContent).toContain("Bot color");
    act(() => chatAccent.set("black"));
    expect(localStorage.getItem("sagax.chatAccent.v1")).toBe("black");
    expect(row()!.textContent).toContain("Black");
    act(() => chatAccent.set("bot"));
  });

  it("leaves the screen when the person changes to another skin", async () => {
    document.documentElement.style.setProperty("--skin-accent-black", "#1c1c1c");
    act(() => root.render(createElement(ChatAccentRow)));
    expect(row()).not.toBeNull();
    document.documentElement.style.removeProperty("--skin-accent-black");
    await act(async () => { document.documentElement.setAttribute("data-skin", "pulsatrix"); await Promise.resolve(); });
    expect(row()).toBeNull();
  });
});
