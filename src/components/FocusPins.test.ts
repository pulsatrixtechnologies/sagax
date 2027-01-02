import { expect, it } from "vitest";
import type { Bot } from "@/state/store";
import { conversationHeaderControlOrder } from "@/lib/ui-layout/conversation-header-order";
import { pageOpenWay } from "@/lib/open-page";
import { crossBotPinnedThreads } from "./SidebarBotActivity";

it("keeps an unread pin separate from hidden and archived threads, then clears it on read", () => {
  const pin = { threadId: "one", pinned: true, unread: true };
  const bots = [{ id: "a", tasks: [pin, { ...pin, threadId: "two", hidden: true },
    { ...pin, threadId: "three", archivedAt: 1 }, { threadId: "other", unread: true }] }] as unknown as Bot[];
  const unread = () => crossBotPinnedThreads(bots, [], {}).filter(({ task }) => task.unread).map(({ task }) => task.threadId);
  expect(unread()).toEqual(["one"]);
  pin.unread = false;
  expect(unread()).toEqual([]);
});

it("orders and hides the focus control independently of the panel", () => {
  const order = ["focusPins", "botPanel"];
  const shown = conversationHeaderControlOrder({ order, hidden: [] });
  expect(shown.indexOf("focusPins")).toBeLessThan(shown.indexOf("botPanel"));
  expect(conversationHeaderControlOrder({ order, hidden: ["focusPins"] })).not.toContain("focusPins");
});

it("prefers the conversation host over a side reader only for full-window pages", () => {
  expect(pageOpenWay("panel", true, true, true)).toBe("panel");
  expect(pageOpenWay("panel", true, true, false)).toBe("side");
  expect(pageOpenWay("window", true, true, true)).toBe("window");
});

it("lets the rail and page return move to the opposite side or hide separately", async () => {
  const { focusPlacement } = await import("@/lib/ui-layout/conversation-header-order");
  const zone = { order: ["focusPins", "pinRail", "threadReturn"], hidden: ["threadReturn"] };
  expect(focusPlacement(zone, "pinRail")).toBe("end");
  expect(focusPlacement(zone, "threadReturn")).toBe("hidden");
  expect(focusPlacement({ order: [], hidden: [] }, "threadReturn")).toBe("start");
});
