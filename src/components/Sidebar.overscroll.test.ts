// The bot list stretches past its ends on a Mac trackpad (Chromium 144+):
// the scroll wheel keeps moving the list a little after it reaches the first
// or last row, and scrolling back has to undo that stretch before any row
// moves, so the list looks stuck for a moment. The fix is `overscroll-y-none`
// on the list's scroller, which stops the stretch at the ends. These read the
// rendered markup: the class is the contract.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Bot } from "@/state/store";

const fixture = vi.hoisted(() => ({ state: {} as { bots?: Bot[] } }));

import { BotEditorStore, initialState } from "@/state/store";
import { Sidebar } from "./Sidebar";

const bot = (id: string): Bot => ({
  id, threadId: `t-${id}`, name: id, title: "", description: "", notifications: true, color: "green", unread: false,
  modelSelection: { instanceId: "fake", model: "test" }, messages: [],
});

const render = () => renderToStaticMarkup(
  createElement(BotEditorStore, { value: { state: { ...initialState, ...fixture.state }, dispatch: () => {}, flushBotPatches: async () => null, refreshInstances: async () => {}, refreshModels: async () => {} }, children: createElement(Sidebar, { open: true, onClose: () => {} }) }),
);

/** The class list of the bot-list scroller (the virtualized `overflow-y-auto` div). */
const listClasses = (html: string) => {
  const match = html.match(/data-virtual-root[^>]*class="([^"]*)"/) ?? html.match(/class="([^"]*)"[^>]*data-virtual-root/);
  return match?.[1]?.split(/\s+/) ?? [];
};

beforeEach(() => {
  vi.stubGlobal("window", { innerWidth: 1280, innerHeight: 800, location: { protocol: "http:", search: "" } });
});

describe("sidebar bot list overscroll", () => {
  it("stops the list at its ends without a bounce", () => {
    fixture.state = { bots: [bot("alpha"), bot("beta")] };
    expect(listClasses(render())).toContain("overscroll-y-none");
  });
});