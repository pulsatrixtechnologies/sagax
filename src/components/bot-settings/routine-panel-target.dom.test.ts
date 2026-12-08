// @vitest-environment happy-dom
// My profile opens the existing side panel on one routine (M-20261207-047).
// The bot list leaves a room's routine for the room panel.
import { createElement, type ReactNode } from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/components/bot-settings/RoutinePanelPage", () => ({
  RoutinePanelPage: () => null,
  RoutinePanelActions: () => null,
}));

const { RoutinesSection } = await import("./RoutinesSection");
const { GroupRoutinesSection } = await import("../group-panel/GroupRoutinesSection");
const { BotEditorStore, initialState } = await import("@/state/store");

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const bot = { id: "ada", name: "Ada", threadId: "t-ada", title: "", description: "", unread: false, messages: [], color: "green" };
const routine = {
  id: "r1", name: "Morning brief", prompt: "", target: "bot", botId: "ada", runOn: "local", enabled: true,
  schedule: { type: "daily", time: "08:00", weekdays: [1] }, durationMinutes: 5, createdAt: 0, updatedAt: 0,
};

function host(extra: object, child: ReactNode) {
  const dispatch = vi.fn();
  const tree = createElement(BotEditorStore, {
    value: {
      state: { ...initialState, routinesLoadState: "ready", bots: [bot], ...extra },
      dispatch,
      flushBotPatches: async () => null,
      refreshInstances: async () => {},
      refreshModels: async () => {},
    } as never,
    children: child,
  });
  return { dispatch, tree };
}

let root: Root | null = null;
afterEach(() => { root?.unmount(); root = null; document.body.replaceChildren(); });

async function render(node: ReactNode) {
  const el = document.createElement("div");
  document.body.appendChild(el);
  root = createRoot(el);
  await act(async () => { root!.render(node); });
  return el;
}

describe("a profile target opens the routine page in the side panel (M-20261207-047)", () => {
  it("opens the bot panel's page even when followFocus is off", async () => {
    const { tree, dispatch } = host(
      { botActivityTarget: { botId: "ada", itemId: "routine:r1" }, groups: [] },
      createElement(RoutinesSection, { bot: bot as never, routines: [routine as never], runs: [], followFocus: false }),
    );
    const el = await render(tree);
    expect(el.querySelector("[data-routine-panel-page]")).not.toBeNull();
    expect(dispatch).toHaveBeenCalledWith({ type: "botActivityOpened" });
  });

  it("leaves a room's routine for the room panel", async () => {
    const { tree, dispatch } = host(
      { botActivityTarget: { botId: "ada", itemId: "routine:r1" }, groups: [{ id: "crew", name: "Crew" }] },
      createElement(RoutinesSection, { bot: bot as never, routines: [{ ...routine, groupId: "crew" } as never], runs: [], followFocus: false }),
    );
    const el = await render(tree);
    expect(el.querySelector("[data-routine-panel-page]")).toBeNull();
    expect(dispatch).not.toHaveBeenCalledWith({ type: "botActivityOpened" });
  });

  it("opens the room panel's page when the routine belongs to that room", async () => {
    const { tree, dispatch } = host(
      { botActivityTarget: { botId: "ada", itemId: "routine:r1" } },
      createElement(GroupRoutinesSection, {
        group: { id: "crew", name: "Crew" } as never,
        routines: [{ ...routine, groupId: "crew" } as never],
        members: [bot as never],
        ownBots: [bot as never],
      }),
    );
    const el = await render(tree);
    expect(el.querySelector("[data-group-routine-detail]")?.getAttribute("data-group-routine-detail")).toBe("r1");
    expect(dispatch).toHaveBeenCalledWith({ type: "botActivityOpened" });
  });

  it("opens a wider-scope routine carried on the target, even when the list does not have it", async () => {
    const carried = { ...routine, id: "r-team", name: "Team brief", canEdit: false, redacted: true };
    const { tree, dispatch } = host(
      { botActivityTarget: { botId: "ada", itemId: "routine:r-team", routine: carried, runs: [{ id: "run-team", routineId: "r-team", botId: "ada", status: "completed" }] }, groups: [] },
      createElement(RoutinesSection, { bot: bot as never, routines: [], runs: [], followFocus: false }),
    );
    const el = await render(tree);
    expect(el.querySelector("[data-routine-panel-page]")).not.toBeNull();
    expect(dispatch).toHaveBeenCalledWith({ type: "botActivityOpened" });
  });

  it("opens a room routine carried on the target when the room list does not have it", async () => {
    const carried = { ...routine, groupId: "crew", canEdit: false };
    const { tree, dispatch } = host(
      { botActivityTarget: { botId: "ada", itemId: "routine:r1", routine: carried, runs: [] } },
      createElement(GroupRoutinesSection, {
        group: { id: "crew", name: "Crew" } as never,
        routines: [],
        members: [bot as never],
        ownBots: [bot as never],
      }),
    );
    const el = await render(tree);
    expect(el.querySelector("[data-group-routine-detail]")?.getAttribute("data-group-routine-detail")).toBe("r1");
    expect(dispatch).toHaveBeenCalledWith({ type: "botActivityOpened" });
  });

  it("does not take a target whose routine is not in the room", async () => {
    const { tree, dispatch } = host(
      { botActivityTarget: { botId: "ada", itemId: "routine:other" } },
      createElement(GroupRoutinesSection, {
        group: { id: "crew", name: "Crew" } as never,
        routines: [],
        members: [bot as never],
        ownBots: [bot as never],
      }),
    );
    const el = await render(tree);
    expect(el.querySelector("[data-group-routine-detail]")).toBeNull();
    expect(dispatch).not.toHaveBeenCalledWith({ type: "botActivityOpened" });
  });
});
