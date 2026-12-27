// @vitest-environment happy-dom
// The bot page's row and the Reach me window read the same bot: what the
// window changes shows on the row without a reload.
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/state/store", () => ({
  api: vi.fn(async () => ({ saved: false, settings: { channels: ["push"], hours: { always: true } }, channels: {} })),
}));

import { reachMeFrom, useReachMe } from "./reach-me";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("useReachMe", () => {
  it("a change made by one reader shows in the others of the same bot, not another bot's", async () => {
    const read: Record<string, string[]> = {};
    let change: ReturnType<typeof useReachMe>[1] = () => {};
    function Reader({ name, botId }: { name: string; botId: string }) {
      const [view, set] = useReachMe(botId);
      read[name] = view?.settings.channels ?? [];
      if (name === "window") change = set;
      return null;
    }
    const host = document.createElement("div");
    const root = createRoot(host);
    await act(async () => root.render(createElement("div", null, createElement(Reader, { name: "row", botId: "a" }), createElement(Reader, { name: "window", botId: "a" }), createElement(Reader, { name: "other", botId: "b" }))));
    await act(async () => change(reachMeFrom({ settings: { channels: ["push", "teamschannel"] } })!));
    expect(read).toEqual({ row: ["push", "teamschannel"], window: ["push", "teamschannel"], other: ["push"] });
    await act(async () => root.unmount());
  });
});
