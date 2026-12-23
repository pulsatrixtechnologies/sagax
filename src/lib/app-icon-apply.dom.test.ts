// @vitest-environment happy-dom
import { createElement, useEffect, useState } from "react";
import { expect, it, vi } from "vitest";

vi.mock("@/components/Avatar", () => ({
  BotAvatar: () => {
    const [ready, setReady] = useState(false);
    useEffect(() => {
      const timer = setTimeout(() => setReady(true), 200);
      return () => clearTimeout(timer);
    }, []);
    return createElement("span", null, ready ? createElement("svg") : null);
  },
}));
vi.mock("@/lib/app-icon-render", () => ({
  elementToArt: async (host: HTMLElement) => (host.querySelector("svg") ? { image: null, width: 1, height: 1 } : null),
}));

it("waits for a character whose drawing loads after the first frames, in a window that paints none (#10044)", async () => {
  vi.stubGlobal("requestAnimationFrame", () => 0);
  try {
    const { stagedArt } = await import("./app-icon-apply");
    expect(await stagedArt({ name: "Sagax", color: "blue" }, 36)).toMatchObject({ width: 1 });
    expect(document.body.childElementCount).toBe(0);
  } finally {
    vi.unstubAllGlobals();
  }
});
