// @vitest-environment happy-dom
import { expect, it, vi } from "vitest";
import { applySkin } from "./skins";

it("skips a repeated skin but still paints a different one", () => {
  const paint = vi.fn();
  Object.defineProperty(window, "ogb", { configurable: true, value: { applySkin: paint } });
  try {
    applySkin("linen", null);
    applySkin("linen", null);
    // A legacy skin is sent to the native overlay as its base. Clearing
    // its tint on that same base must still update the document.
    expect(document.documentElement.dataset.skinTint).toBe("blue");
    applySkin("daylight", null);
    expect(document.documentElement.dataset.skinTint).toBeUndefined();
    applySkin("graphite", null);
    expect(paint.mock.calls).toEqual([["daylight"], ["daylight"], ["midnight"]]);
  } finally {
    Reflect.deleteProperty(window, "ogb");
    delete document.documentElement.dataset.skin;
    delete document.documentElement.dataset.skinTint;
    localStorage.clear();
  }
});
