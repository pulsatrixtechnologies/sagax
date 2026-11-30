// @vitest-environment happy-dom
// Reorder a team from its own menu (upstream #7560): dragging does the same thing, but on a phone, or from a menu, there is
// nothing to drag. The menu offers a move only where the section list has somewhere to put it, so a menu item never
// fires a reorder that would change nothing.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { TeamMenuItems } from "./TeamMenuItems";
import { sectionMoveBounds } from "./helpers";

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
});

async function draw(moves: { onMoveUp?: () => void; onMoveDown?: () => void }) {
  const others = { onAddBots: vi.fn(), onRename: vi.fn(), onShare: vi.fn(), onDelete: vi.fn() };
  await act(async () => { root.render(createElement(TeamMenuItems, { ...others, ...moves })); });
  return {
    up: host.querySelector("[data-team-move-up]"),
    down: host.querySelector("[data-team-move-down]"),
    others,
  };
}

describe("a team menu's move items", () => {
  it("offers both moves and fires only the one that was clicked", async () => {
    const onMoveUp = vi.fn();
    const onMoveDown = vi.fn();
    const { up, down, others } = await draw({ onMoveUp, onMoveDown });
    expect(up?.textContent).toBe("Move up");
    expect(down?.textContent).toBe("Move down");
    await act(async () => { up?.dispatchEvent(new MouseEvent("click", { bubbles: true })); });
    expect(onMoveUp).toHaveBeenCalledOnce();
    expect(onMoveDown).not.toHaveBeenCalled();
    expect(others.onAddBots).not.toHaveBeenCalled();
    await act(async () => { down?.dispatchEvent(new MouseEvent("click", { bubbles: true })); });
    expect(onMoveDown).toHaveBeenCalledOnce();
  });

  it("shows neither item when the caller leaves the moves out", async () => {
    const { up, down } = await draw({});
    expect(up).toBeNull();
    expect(down).toBeNull();
    // Add bots, rename, share, delete: no blank row left where a move would have been.
    expect(host.querySelectorAll('[role="menuitem"]').length).toBe(4);
  });
});

describe("where a section may move", () => {
  const own = ["user:Ops", "user:Desk", "user:Field"];
  const org = ["builtin:general", "user:Ops", "user:Desk", "user:Field"];

  it("keeps the first named section and the last one each in place", () => {
    expect(sectionMoveBounds(own, "user:Ops", false)).toEqual({ up: false, down: true });
    expect(sectionMoveBounds(own, "user:Desk", false)).toEqual({ up: true, down: true });
    expect(sectionMoveBounds(own, "user:Field", false)).toEqual({ up: true, down: false });
  });

  it("never moves a section past Unassigned, nor Unassigned itself", () => {
    expect(sectionMoveBounds(org, "builtin:general", true)).toEqual({ up: false, down: false });
    expect(sectionMoveBounds(org, "user:Ops", true)).toEqual({ up: false, down: true });
    expect(sectionMoveBounds(org, "user:Field", true)).toEqual({ up: true, down: false });
  });

  it("offers nothing for a section that is not in the list", () => {
    expect(sectionMoveBounds(own, "user:Gone", false)).toEqual({ up: false, down: false });
    // The menu can be open for a team whose section vanished between the click and the draw.
    expect(sectionMoveBounds(own, "", false)).toEqual({ up: false, down: false });
  });
});
