// @vitest-environment happy-dom
// #5898: the roster's "no lead" banner is for a room whose recorded or routed
// lead left it (the server keeps that record, server/rooms/room-lead.ts),
// never for a room that answers through everyone or mentions and never had a
// lead to lose. The panel frame and the pickers are stand-ins here.
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { setLocale } from "@/lib/i18n";
import type { Bot, Group } from "@/state/store";

vi.mock("../GroupPanel", () => ({ PanelSection: (props: { children?: ReactNode }) => createElement("section", null, props.children) }));
vi.mock("../GroupPeoplePicker", () => ({ GroupPeoplePicker: () => null }));
vi.mock("../GroupBotPicker", () => ({ GroupBotPicker: () => null }));
vi.mock("../Avatar", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  BotAvatar: () => createElement("span"),
  InitialsAvatar: () => createElement("span"),
}));
vi.mock("../PresenceDot", () => ({ WithPresence: (props: { children?: ReactNode }) => createElement("span", null, props.children) }));

const { GroupRoomRoster } = await import("./GroupRoomRoster");

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const bot = (id: string, name: string) => ({ id, name, color: "green" }) as unknown as Bot;
const osprey = bot("osprey", "Osprey");
const wren = bot("wren", "Wren");

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  setLocale("en");
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

function render(group: Partial<Group>, members: Bot[]) {
  const full = { id: "ops", threadId: "t-ops", name: "Ops", bulletin: "", humanIds: [], messages: [], unread: false, createdAt: 1, ...group } as unknown as Group;
  const model = {
    dispatch: vi.fn(), perspicaxOrg: null, orgDirectory: null, viewerId: "local-owner", ownsRoom: true, remoteClient: false,
    channelHumans: [], roster: {}, ownBotIds: new Set<string>(), addableBots: [], canAddRosterBot: false,
    peoplePickerOpen: false, botsPickerOpen: false, rosterPick: null, setRosterPick: vi.fn(),
    toggleRoster: vi.fn(), addHuman: vi.fn(), addRoomBot: vi.fn(),
  };
  act(() => root.render(createElement(GroupRoomRoster, { group: full, members, model: model as never })));
}

describe("the roster's no-lead banner", () => {
  it("says nothing on an everyone or mentions room that never named a lead", () => {
    render({ memberIds: ["osprey", "wren"], defaultResponder: { kind: "everyone" } }, [osprey, wren]);
    expect(host.querySelector("[data-lead-missing]")).toBeNull();
    render({ memberIds: ["osprey", "wren"], defaultResponder: { kind: "mentions" } }, [osprey, wren]);
    expect(host.querySelector("[data-lead-missing]")).toBeNull();
  });

  it("names the loss when the room's lead left it", () => {
    render({ memberIds: ["wren"], defaultResponder: { kind: "member", botId: "wren" }, leadBotId: "osprey" }, [wren]);
    expect(host.querySelector("[data-lead-missing]")?.textContent).toContain("The lead of this group left it.");
  });

  it("says nothing while the recorded lead is in the room", () => {
    render({ memberIds: ["osprey", "wren"], defaultResponder: { kind: "everyone" }, leadBotId: "osprey" }, [osprey, wren]);
    expect(host.querySelector("[data-lead-missing]")).toBeNull();
  });
});
