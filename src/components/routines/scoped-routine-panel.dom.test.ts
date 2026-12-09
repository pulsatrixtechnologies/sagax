// @vitest-environment happy-dom
// The scoped panel is the bot panel's stand-in for a routine whose bot is not
// in the viewer's list (#6828): the panel it replaced closed on Escape, so
// this one does too. An Escape a field inside already took is left alone, and
// an Escape that reached a layer mounted above (the delete confirmation)
// cancels that layer only, never the panel.
import { createElement, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Action } from "@/state/store";

const { fieldKeyDown } = vi.hoisted(() => ({
  fieldKeyDown: vi.fn((event: ReactKeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Escape") event.preventDefault();
  }),
}));

vi.mock("@/components/bot-settings/RoutinePanelPage", () => ({
  RoutinePanelPage: () => createElement("input", { onKeyDown: fieldKeyDown }),
  RoutinePanelActions: () => null,
}));

const dispatch = vi.fn();
const { BotEditorStore, initialState } = await import("@/state/store");
const { StoreSourceContext } = await import("@/state/store-source");
const { ForeignRoutinePanel } = await import("./ScopedRoutinePanel");

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const state = {
  ...initialState,
  settingsOpen: true,
  panelOwner: null,
  selectedId: "ada",
  bots: [],
  groups: [],
  botActivityTarget: {
    botId: "ada",
    itemId: "routine:r1",
    routine: { id: "r1", name: "Team brief", prompt: "", target: "scope", runOn: "local", enabled: true, canEdit: false, redacted: true, schedule: { type: "daily", time: "09:00", weekdays: [1] }, createdAt: 1, updatedAt: 1 },
    runs: [],
  },
};

let root: Root | null = null;
afterEach(async () => {
  await act(async () => { root?.unmount(); });
  root = null;
  document.body.replaceChildren();
  vi.clearAllMocks();
});

async function render() {
  const source = { getState: () => state, subscribe: () => () => {}, dispatch } as never;
  const tree = createElement(BotEditorStore, {
    value: { state, dispatch, flushBotPatches: async () => null, refreshInstances: async () => {}, refreshModels: async () => {} } as never,
    children: createElement(StoreSourceContext.Provider, { value: source }, createElement(ForeignRoutinePanel)),
  });
  const el = document.createElement("div");
  document.body.appendChild(el);
  root = createRoot(el);
  await act(async () => { root!.render(tree); });
  return el;
}

describe("the scoped routine panel closes on Escape (#6828)", () => {
  it("closes the panel when a key inside it reaches no one else", async () => {
    const el = await render();
    const panel = el.querySelector<HTMLElement>("[data-scoped-routine-panel]")!;
    expect(panel).not.toBeNull();
    const windowKeyDown = vi.fn();
    window.addEventListener("keydown", windowKeyDown);
    try {
      await act(async () => { panel.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
      expect(dispatch).toHaveBeenCalledWith({ type: "toggleSettings", open: false });
      expect(windowKeyDown).toHaveBeenCalledOnce();
    } finally {
      window.removeEventListener("keydown", windowKeyDown);
    }
  });

  it("leaves an Escape a field inside already took to that field", async () => {
    const el = await render();
    const field = document.createElement("input");
    el.querySelector("[data-scoped-routine-panel]")!.appendChild(field);
    const taken = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
    field.addEventListener("keydown", (event) => event.preventDefault(), { once: true });
    field.dispatchEvent(taken);
    expect(taken.defaultPrevented).toBe(true);
    expect(dispatch).not.toHaveBeenCalledWith({ type: "toggleSettings", open: false } satisfies Action);
  });

  it("keeps the panel open when a React field handles Escape", async () => {
    const el = await render();
    const field = el.querySelector<HTMLInputElement>("[data-scoped-routine-panel] input")!;
    const escape = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
    await act(async () => { field.dispatchEvent(escape); });
    expect(fieldKeyDown).toHaveBeenCalledOnce();
    expect(escape.defaultPrevented).toBe(true);
    expect(dispatch).not.toHaveBeenCalledWith({ type: "toggleSettings", open: false } satisfies Action);
  });

  it("cancels the delete confirmation above it and leaves the panel open", async () => {
    const el = await render();
    expect(el.querySelector("[data-scoped-routine-panel]")).not.toBeNull();
    // The real ConfirmDialog, portalled to <body> like the one the routine
    // page's delete asks through. Its own listener cancels first; a panel
    // that hears Escape on the window too would close as well.
    const { ConfirmDialog } = await import("../ConfirmDialog");
    const cancel = vi.fn();
    const host = document.createElement("div");
    document.body.appendChild(host);
    const confirmRoot = createRoot(host);
    try {
      await act(async () => {
        confirmRoot.render(createElement(ConfirmDialog, { open: true, title: "Discard changes?", confirmLabel: "Discard", onCancel: cancel, onConfirm: vi.fn() }));
      });
      const focused = document.activeElement;
      expect(focused?.closest('[role="alertdialog"], [role="dialog"]')).not.toBeNull();
      await act(async () => {
        focused?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
      });
      expect(cancel).toHaveBeenCalledOnce();
      expect(dispatch).not.toHaveBeenCalledWith({ type: "toggleSettings", open: false } satisfies Action);
    } finally {
      await act(async () => { confirmRoot.unmount(); });
    }
  });
});
