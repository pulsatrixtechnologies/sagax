// @vitest-environment happy-dom
// The team menu's Move up / Move down, wired where the sidebar draws it (upstream #7560): each item moves the team's
// own section one step and closes the menu, only where the section list has somewhere to put it, and only while the
// layout takes drags. The organization section menu asks the same bounds (sectionMoveBounds).
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { userSectionId } from "@/lib/sidebar-layout";

vi.mock("@/lib/use-owner-or-admin", () => ({ useOwnerOrAdmin: () => false }));
// Which section each menu asks the bounds of: the org menu and the team menu share the one rule (sectionMoveBounds).
const bounds = vi.hoisted(() => ({ asked: [] as string[] }));
vi.mock("./helpers", async (importOriginal) => {
  const original = await importOriginal<typeof import("./helpers")>();
  return {
    ...original,
    sectionMoveBounds: (ids: readonly string[], id: string, generalOnTop: boolean) => {
      bounds.asked.push(id);
      return original.sectionMoveBounds(ids, id, generalOnTop);
    },
  };
});
// The section pickers drawn beside the menus read the app's sections from the store.
vi.mock("@/state/store", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/state/store")>();
  return { ...original, api: vi.fn(() => new Promise(() => {})), useStore: () => ({ state: original.initialState, dispatch: vi.fn() }) };
});

const { SidebarOverlays } = await import("./SidebarOverlays");

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => { root.unmount(); });
  host.remove();
  document.body.innerHTML = "";
});

const TEAMS = ["Ops", "Desk", "Field"];

async function draw(options: { team?: string; org?: string; sectionIds?: string[]; generalOnTop?: boolean; layoutInteractive?: boolean }) {
  const closeTeamMenu = vi.fn();
  const closeOrgMenu = vi.fn();
  const moveSidebarSection = vi.fn();
  const sectionIds = options.sectionIds ?? TEAMS.map(userSectionId);
  const props = {
    state: { groups: [], bots: [], config: {} },
    dispatch: vi.fn(),
    sidebarRef: { current: null },
    remoteClient: false,
    actions: {
      archiveBot: vi.fn(), primaryPicker: null, setPrimaryPicker: vi.fn(), makePrimaryBot: vi.fn(),
      sectionPicker: null, setSectionPicker: vi.fn(), roomSectionPicker: null, setRoomSectionPicker: vi.fn(),
      deletingRoomId: null, setDeletingRoomId: vi.fn(), leavingRoomId: null, setLeavingRoomId: vi.fn(), setTeamFeedback: vi.fn(),
    },
    sections: {
      personal: null, layoutBots: [], layoutGroups: [], collapsedSections: [], setCollapsedSections: vi.fn(), assignSection: vi.fn(),
      teamMotion: options.team
        ? { shown: true, value: { name: options.team, x: 10, y: 10 }, closing: false, className: "", exitProps: {} }
        : { shown: false, value: null, closing: false, className: "", exitProps: {} },
      closeTeamMenu, teamMenuReturn: { current: null }, shareTeamAnchor: { current: null },
      orgMenu: options.org ? { id: userSectionId(options.org), name: options.org, x: 10, y: 10 } : null,
      closeOrgMenu, setSectionEdit: vi.fn(), deletingTeam: null, setDeletingTeam: vi.fn(),
      teamDeletePending: false, setTeamDeletePending: vi.fn(), teamDeleteRunning: { current: false },
      moveToTeam: null, setMoveToTeam: vi.fn(), renameTeam: null, setRenameTeam: vi.fn(), shareTeam: null, setShareTeam: vi.fn(),
      teamSettings: null, setTeamSettings: vi.fn(), renamedTeam: vi.fn(),
    },
    multi: {
      selectedBotIds: [], batchEdit: false, setBatchEdit: vi.fn(), batchSectionPicker: null, setBatchSectionPicker: vi.fn(),
      batchArchiveConfirm: false, setBatchArchiveConfirm: vi.fn(), clearSelection: vi.fn(), archivableByViewer: () => false,
    },
    dnd: { layoutInteractive: options.layoutInteractive ?? true, moveSidebarSection },
    roster: { sidebarBots: [], sectionIds, generalOnTop: options.generalOnTop ?? false },
    roomMenuSlot: null,
  };
  await act(async () => { root.render(createElement(SidebarOverlays, props as never)); });
  const item = (label: string) => [...document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find((button) => button.textContent === label);
  return { closeTeamMenu, closeOrgMenu, moveSidebarSection, item };
}

describe("the team menu's move items, as the sidebar wires them", () => {
  it("move the team's own section one step each way, and close the menu", async () => {
    const { item, closeTeamMenu, moveSidebarSection } = await draw({ team: "Desk" });
    const up = document.querySelector<HTMLButtonElement>("[data-team-move-up]");
    const down = document.querySelector<HTMLButtonElement>("[data-team-move-down]");
    expect(up).toBe(item("Move up"));
    expect(down).toBe(item("Move down"));
    await act(async () => { up!.click(); });
    expect(closeTeamMenu).toHaveBeenCalledOnce();
    expect(moveSidebarSection).toHaveBeenCalledExactlyOnceWith(userSectionId("Desk"), -1);
    await act(async () => { down!.click(); });
    expect(closeTeamMenu).toHaveBeenCalledTimes(2);
    expect(moveSidebarSection).toHaveBeenLastCalledWith(userSectionId("Desk"), 1);
  });

  it("offer only a move that changes something: none up from the top, none down from the end", async () => {
    let drawn = await draw({ team: "Ops" });
    expect(drawn.item("Move up")).toBeUndefined();
    expect(drawn.item("Move down")).toBeDefined();
    await act(async () => { root.unmount(); });
    root = createRoot(host);
    drawn = await draw({ team: "Field" });
    expect(drawn.item("Move up")).toBeDefined();
    expect(drawn.item("Move down")).toBeUndefined();
  });

  it("never move a team above Unassigned on an organization's sidebar", async () => {
    const { item } = await draw({ team: "Ops", sectionIds: ["builtin:general", ...TEAMS.map(userSectionId)], generalOnTop: true });
    expect(item("Move up")).toBeUndefined();
    expect(item("Move down")).toBeDefined();
  });

  it("offer neither while the layout takes no drags, and keep the menu's other items", async () => {
    const { item } = await draw({ team: "Desk", layoutInteractive: false });
    expect(item("Move up")).toBeUndefined();
    expect(item("Move down")).toBeUndefined();
    expect(item("Add bots")).toBeDefined();
  });
});

describe("the organization section menu's move items, on the same bounds", () => {
  it("ask the one bounds helper for the open section, not a copy of its rule", async () => {
    bounds.asked.length = 0;
    await draw({ org: "Desk" });
    expect(bounds.asked).toContain(userSectionId("Desk"));
  });

  it("offer the moves a section has, and move that section", async () => {
    const { item, closeOrgMenu, moveSidebarSection } = await draw({ org: "Desk" });
    await act(async () => { item("Move down")!.click(); });
    expect(closeOrgMenu).toHaveBeenCalledOnce();
    expect(moveSidebarSection).toHaveBeenCalledExactlyOnceWith(userSectionId("Desk"), 1);
  });

  it("offer no move up for the first named section, nor down for the last", async () => {
    let drawn = await draw({ org: "Ops", sectionIds: ["builtin:general", ...TEAMS.map(userSectionId)], generalOnTop: true });
    expect(drawn.item("Move up")).toBeUndefined();
    expect(drawn.item("Move down")).toBeDefined();
    await act(async () => { root.unmount(); });
    root = createRoot(host);
    drawn = await draw({ org: "Field" });
    expect(drawn.item("Move down")).toBeUndefined();
  });
});
