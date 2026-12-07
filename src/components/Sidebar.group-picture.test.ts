// M-20261207-033 (#6664): a group with its own picture shows it on its sidebar
// row, in the row's 36px box, where a group of people only showed the generic
// people glyph and a group of bots its stacked faces.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Group } from "@/state/store";

import { BotEditorStore, initialState } from "@/state/store";
import { Sidebar } from "./Sidebar";

const PICTURE = "/api/attachments/crew-photo.png";
const room = (avatarUrl?: string | null): Group => ({
  id: "crew", threadId: "t-crew", name: "Crew", memberIds: [], humanIds: ["pr_ada", "pr_ben"], defaultResponder: { kind: "everyone" },
  bulletin: "", unread: false, createdAt: 1, messages: [], avatarUrl,
});

const render = (group: Group) => renderToStaticMarkup(
  createElement(BotEditorStore, {
    value: {
      state: { ...initialState, bots: [], groups: [group], activeView: "chat", selectedId: "" },
      dispatch: () => {}, flushBotPatches: async () => null, refreshInstances: async () => {}, refreshModels: async () => {},
    },
    children: createElement(Sidebar, { open: true, onClose: () => {} }),
  }),
);
const rowAvatar = (html: string) => html.match(/<button[^>]*data-sidebar-group-row="crew"[\s\S]*?data-sidebar-row-name/)?.[0] ?? "";

beforeEach(() => {
  vi.stubGlobal("window", { innerWidth: 1280, innerHeight: 800, location: { protocol: "http:", search: "" } });
});

describe("a group's own picture on its sidebar row", () => {
  it("replaces the generic people glyph", () => {
    const row = rowAvatar(render(room(PICTURE)));
    expect(row).toContain(`src="${PICTURE}"`);
    expect(row).toContain('width="36"');
    expect(row).not.toContain("lucide-users");
  });

  it("keeps the people glyph without one, and for an address outside the attachment store", () => {
    for (const avatarUrl of [undefined, null, "https://example.test/track.png"]) {
      const row = rowAvatar(render(room(avatarUrl)));
      expect(row).not.toContain("<img");
      expect(row).toContain("lucide-users");
    }
  });
});
