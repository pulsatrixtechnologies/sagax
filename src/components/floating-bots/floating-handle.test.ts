// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Bot } from "@/state/store";
import { newFloatingSession } from "./brain";
import { handleFloatingEvent, type FloatingHandleDeps } from "./floating-handle";

const bot = { id: "wren", name: "Wren", threadId: "home" } as unknown as Bot;
const ref = <T,>(current: T) => ({ current });

function deps(over: Partial<FloatingHandleDeps> = {}): FloatingHandleDeps {
  return {
    stateRef: ref({ bots: [bot], groups: [], selectedId: "wren" }), sessionsRef: ref({ wren: newFloatingSession() }), showThreadsRef: ref(false),
    dispatch: vi.fn(), patch: vi.fn(), send: vi.fn(), cheer: vi.fn(), callDeps: vi.fn(), switchMascot: vi.fn(),
    trayFor: null, setTrayFor: vi.fn(), trayTargets: ref(new Map()), setCue: vi.fn(), setNow: vi.fn(), reducedRef: ref(false), bridge: null, ...over,
  } as unknown as FloatingHandleDeps;
}

afterEach(() => { delete window.ogb; });

describe("Point and chat in the mascot's menu (#11705)", () => {
  it("starts pointing for this mascot's bot and puts its balloon away", () => {
    const point = vi.fn();
    window.ogb = { quickBar: { point } } as unknown as Window["ogb"];
    const given = deps();
    handleFloatingEvent("wren", { type: "menu", id: "point" }, given);
    expect(point).toHaveBeenCalledExactlyOnceWith("wren");
    expect(given.patch).toHaveBeenCalledWith("wren", { open: false });
  });

  it("a press starts it too; where pointing cannot start now, the press opens the balloon as before", () => {
    const point = vi.fn();
    const pointing = vi.fn<() => { shortcut: string | null } | null>(() => ({ shortcut: null }));
    window.ogb = { quickBar: { point, pointing } } as unknown as Window["ogb"];
    handleFloatingEvent("wren", { type: "point" }, deps());
    expect(point).toHaveBeenCalledExactlyOnceWith("wren");
    pointing.mockReturnValue(null);
    const given = deps();
    handleFloatingEvent("wren", { type: "point" }, given);
    expect(point).toHaveBeenCalledOnce();
    expect(given.patch).toHaveBeenCalledWith("wren", { open: true });
    // as a click: the activity card gives its place to the field
    expect(given.setTrayFor).toHaveBeenCalledOnce();
  });

  it("a double click opens the app and drops the pointing its first press began", () => {
    const point = vi.fn();
    window.ogb = { quickBar: { point } } as unknown as Window["ogb"];
    const given = deps();
    handleFloatingEvent("wren", { type: "open" }, given);
    expect(point).toHaveBeenCalledExactlyOnceWith(null);
    expect(given.dispatch).toHaveBeenCalled();
  });
});
