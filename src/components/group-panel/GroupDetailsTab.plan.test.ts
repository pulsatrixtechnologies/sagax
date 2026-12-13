import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { StoreProvider, type Group } from "@/state/store";
import { GroupDetailsTab } from "./GroupDetailsTab";

const group = {
  id: "lumen",
  threadId: "thread-lumen",
  name: "Lumen",
  memberIds: [],
  defaultResponder: { kind: "everyone" },
  bulletin: "",
  unread: false,
  createdAt: 0,
} as unknown as Group;

describe("room plan on the details surface", () => {
  it("draws the plan section when Details is what opening a room shows", () => {
    const html = renderToStaticMarkup(createElement(StoreProvider, {
      children: createElement(GroupDetailsTab, {
        group,
        members: [],
        ownBots: [],
        canEdit: true,
        canAddBot: false,
        onOpenTab: () => {},
      }),
    }));
    expect(html).toContain("data-group-details");
    expect(html).toContain("data-room-plan");
  });
});
