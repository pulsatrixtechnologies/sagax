// M-20261207-033 (#6664): the conversation header's pill shows the group's own
// picture where it showed the member faces; without one, the faces stay.
import { createElement, Fragment } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import type { Bot, Group } from "@/state/store";
import { groupRoomIdentity } from "./groupRoomIdentity";

const PICTURE = "/api/attachments/crew-photo.png";
const osprey = { id: "osprey", threadId: "t-osprey", name: "Osprey", color: "green", messages: [], tasks: [] } as unknown as Bot;
const group = (avatarUrl: string | null) => ({
  id: "crew", threadId: "t-crew", name: "Crew", memberIds: ["osprey"], humanIds: ["pr_ada"], messages: [],
  defaultResponder: { kind: "everyone" }, bulletin: "", unread: false, createdAt: 1, avatarUrl,
}) as unknown as Group;
const pill = (avatarUrl: string | null) => renderToStaticMarkup(createElement(Fragment, null, groupRoomIdentity({
  group: group(avatarUrl), members: [osprey], peer: null, panelOpen: false, personPanelId: null,
  onTogglePanel: () => {}, onOpenPerson: () => {},
}).groupPill));

describe("the group's picture in the conversation header", () => {
  it("replaces the member faces in the pill", () => {
    const html = pill(PICTURE);
    expect(html).toContain("data-group-picture");
    expect(html).toContain(`src="${PICTURE}"`);
  });

  it("keeps the member faces without one", () => {
    const html = pill(null);
    expect(html).not.toContain("data-group-picture");
    expect(html).not.toContain("<img");
  });
});
