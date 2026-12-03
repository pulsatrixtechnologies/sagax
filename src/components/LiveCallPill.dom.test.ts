// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { motionChoice } from "@/lib/accessibility-preferences";
import { subscribeCallLevels } from "@/lib/voice-mode/call-levels";
import { LiveCallRowPill } from "./LiveCallPill";

vi.mock("@/state/store", () => ({ useStore: () => ({ state: { liveCall: null } }) }));
vi.mock("@/lib/voice-mode/call-levels", () => ({ subscribeCallLevels: vi.fn() }));

const stretch = "--live-call-dot-stretch";
let host: HTMLDivElement;
let root: Root;
let systemMotion: EventTarget & { matches: boolean };

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  systemMotion = Object.assign(new EventTarget(), { matches: false });
  vi.spyOn(window, "matchMedia").mockImplementation((query) => {
    expect(query).toBe("(prefers-reduced-motion: reduce)");
    return systemMotion as MediaQueryList;
  });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  motionChoice.set("system");
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.mocked(subscribeCallLevels).mockReset();
});

describe("sidebar call dots", () => {
  it.each(["system", "app"] as const)("stops voice stretch when %s reduced motion is active", (source) => {
    const unsubscribe = vi.fn();
    vi.mocked(subscribeCallLevels).mockImplementation((_botId, onLevels) => {
      onLevels({ bot: 0.25, mic: 0.5 });
      return unsubscribe;
    });
    const setReducedMotion = (reduced: boolean) => {
      if (source === "app") {
        motionChoice.set(reduced ? "reduce" : "system");
      } else {
        systemMotion.matches = reduced;
        systemMotion.dispatchEvent(new Event("change"));
      }
    };

    setReducedMotion(true);
    act(() => root.render(createElement(LiveCallRowPill, { botId: "atlas", forceStartedAt: 0 })));
    const dots = host.querySelector<HTMLSpanElement>(".live-call-dots")!;
    expect(dots.children).toHaveLength(4);
    expect(subscribeCallLevels).not.toHaveBeenCalled();
    expect(dots.style.getPropertyValue(stretch)).toBe("");

    setReducedMotion(false);
    expect(subscribeCallLevels).toHaveBeenCalledExactlyOnceWith("atlas", expect.any(Function));
    expect(dots.style.getPropertyValue(stretch)).toBe("1.3");

    setReducedMotion(true);
    expect(unsubscribe).toHaveBeenCalledTimes(1);
    expect(subscribeCallLevels).toHaveBeenCalledTimes(1);
    expect(dots.style.getPropertyValue(stretch)).toBe("");
  });
});
