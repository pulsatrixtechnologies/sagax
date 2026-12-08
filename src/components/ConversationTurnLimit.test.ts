import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync } from "node:fs";
import { afterAll, describe, expect, it, vi } from "vitest";
import type { Group } from "@/state/store";

vi.hoisted(() => {
  vi.stubGlobal("window", {});
  vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => {} });
});

const { StoreProvider } = await import("@/state/store");
const { ConversationTurnLimit } = await import("./ConversationTurnLimit");
afterAll(() => vi.unstubAllGlobals());

const room = (tasks: Group["tasks"]): Group => ({
  id: "room",
  threadId: "launch",
  name: "Launch",
  memberIds: [],
  defaultResponder: { kind: "mentions" },
  bulletin: "",
  unread: false,
  createdAt: 1,
  messages: [],
  tasks,
});

describe("conversation turn limit", () => {
  it("offers 30 minutes for this conversation and shows the group default", () => {
    const markup = renderToStaticMarkup(createElement(
      StoreProvider,
      null,
      createElement(ConversationTurnLimit, { group: room([{ threadId: "launch", title: "Launch", createdAt: 1 }]) }),
    ));
    expect(markup).toContain('data-testid="conversation-turn-limit"');
    expect(markup).toContain("Default (5 min)");
    expect(markup).toContain("30 minutes");
    expect(markup).toContain("selected");
    expect(markup).toContain('value="default"');
  });

  it("selects a saved 30 minute limit on that conversation only", () => {
    const markup = renderToStaticMarkup(createElement(
      StoreProvider,
      null,
      createElement(ConversationTurnLimit, {
        group: room([
          { threadId: "launch", title: "Launch", createdAt: 1, turnTimeoutMinutes: 30 },
          { threadId: "other", title: "Other", createdAt: 2 },
        ]),
      }),
    ));
    expect(markup).toContain('value="30" selected');
  });

  it("is gone from the chat header and lives in the room settings Advanced tab", () => {
    const view = readFileSync(new URL("./GroupView.tsx", import.meta.url), "utf8");
    const header = view.slice(view.indexOf("controlsShiftStyle}"), view.indexOf("<GroupTaskPicker"));
    expect(header).not.toContain("ConversationTurnLimit");
    // The room panel moved out of GroupView so My profile mounts the same one (M-20261207-047).
    expect(view).toContain("<GroupRoomSidePanel");
    const panel = readFileSync(new URL("./GroupView.tsx-parts/GroupRoomSidePanel.tsx", import.meta.url), "utf8");
    expect(panel.split("<ConversationTurnLimit group={group} />")).toHaveLength(2);
    const advanced = panel.slice(panel.indexOf("const advanced"), panel.indexOf("advanced={advanced}"));
    expect(advanced).toContain("<ConversationTurnLimit group={group} />");
  });
});
