// One element per room carries data-sidebar-group-row, and that element is the
// room's own control: a click on it selects the room, and it carries
// aria-current="page" while that room is the conversation on screen. The room
// drag wrapper (SidebarRoomDrag) used to repeat the attribute on the plain div
// around the row, so document.querySelector('[data-sidebar-group-row=...]')
// answered with the wrapper: the click landed on a div that selects nothing,
// and a keyboard room move focused a div that cannot take focus. The renderer
// smoke that drives a room this way is scripts/testing/thinking-timer-ui.e2e.test.ts.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Group } from "@/state/store";

import { BotEditorStore, initialState } from "@/state/store";
import { Sidebar } from "./Sidebar";

const room = (id: string): Group => ({
  id, threadId: `t-${id}`, name: id, memberIds: [], defaultResponder: { kind: "everyone" },
  bulletin: "", unread: false, createdAt: 1, messages: [],
});

const render = (selectedId = "") => renderToStaticMarkup(
  createElement(BotEditorStore, {
    value: {
      state: { ...initialState, bots: [], groups: [room("crew")], sections: ["Ops"], activeView: "chat", selectedId },
      dispatch: () => {}, flushBotPatches: async () => null, refreshInstances: async () => {}, refreshModels: async () => {},
    },
    children: createElement(Sidebar, { open: true, onClose: () => {} }),
  }),
);

beforeEach(() => {
  vi.stubGlobal("window", { innerWidth: 1280, innerHeight: 800, location: { protocol: "http:", search: "" } });
});

describe("the room row's identity attribute", () => {
  it("marks one element per room, and that element is the conversation on screen", () => {
    const html = render("crew");
    expect(html.split('data-sidebar-group-row="crew"').length - 1).toBe(1);
    expect(html).toMatch(/<button[^>]*data-sidebar-group-row="crew"[^>]*aria-current="page"/);
  });

  it("keeps the marker off a room that is not the conversation on screen", () => {
    const html = render("elsewhere");
    expect(html.split('data-sidebar-group-row="crew"').length - 1).toBe(1);
    expect(html).not.toMatch(/<button[^>]*data-sidebar-group-row="crew"[^>]*aria-current="page"/);
  });
});
