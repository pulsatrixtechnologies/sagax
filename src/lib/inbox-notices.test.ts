// [M-20261210-019] One number for the bell and the Inbox's Waiting tab, and
// the badge's words; the published notices wake readers only on a change a
// person can read, and always run the source's latest action. [M-20261210-022]
// the sidebar's few (the update ready or failed, its release notes, the
// server's state including Perspicax unreachable) are never Inbox items.
import { afterEach, expect, it, vi } from "vitest";

import { inboxBadgeText, inboxWaitingTotal, publishInboxNotices, type InboxNotice } from "./inbox-notices";

afterEach(() => publishInboxNotices([]));

it("adds the notices to the server's waiting requests", () => {
  expect(inboxWaitingTotal(0, [])).toBe(0);
  expect(inboxWaitingTotal(2, [{}, {}])).toBe(4);
  // a count that went below zero while answers land never shows a negative
  expect(inboxWaitingTotal(-1, [{}])).toBe(1);
});

it("draws nothing at zero, the count up to 99, then 99+", () => {
  expect(inboxBadgeText(0)).toBeNull();
  expect(inboxBadgeText(-3)).toBeNull();
  expect(inboxBadgeText(Number.NaN)).toBeNull();
  expect(inboxBadgeText(1)).toBe("1");
  expect(inboxBadgeText(12)).toBe("12");
  expect(inboxBadgeText(99)).toBe("99");
  expect(inboxBadgeText(100)).toBe("99+");
  expect(inboxBadgeText(120)).toBe("99+");
});

it("runs the latest action of a notice whose words did not change", async () => {
  const first = vi.fn();
  const second = vi.fn();
  const notice = (run: () => void): InboxNotice => ({ id: "limit:claude", family: "fix", title: "Claude", action: { label: "Usage", run }, dismiss: run });
  publishInboxNotices([notice(first)]);
  const { published } = await snapshot();
  publishInboxNotices([notice(second)]);
  const { published: after } = await snapshot();
  // the same words: readers keep the same list
  expect(after).toBe(published);
  after[0]!.action!.run();
  after[0]!.dismiss();
  expect(first).not.toHaveBeenCalled();
  expect(second).toHaveBeenCalledTimes(2);
});

it("keeps the sidebar's few out of the Inbox and the Inbox's out of the sidebar (M-20261210-022)", async () => {
  const dismiss = vi.fn();
  publishInboxNotices([
    { id: "updating", family: "new", title: "Server update in progress", dismiss, sidebar: true },
    { id: "limit:claude", family: "fix", title: "Claude", dismiss },
    { id: "release:9.9.9", family: "new", title: "What's new in 9.9.9", dismiss, sidebar: true },
  ]);
  const { published, sidebar } = await snapshot();
  expect(published.map((notice) => notice.id)).toEqual(["limit:claude"]);
  expect(sidebar.map((notice) => notice.id)).toEqual(["updating", "release:9.9.9"]);
  // the bell counts the Inbox's only
  expect(inboxWaitingTotal(0, published)).toBe(1);
  sidebar[1]!.dismiss();
  expect(dismiss).toHaveBeenCalledTimes(1);
});

/** The lists readers get, read through the hooks' own store outside React. */
async function snapshot(): Promise<{ published: readonly InboxNotice[]; sidebar: readonly InboxNotice[] }> {
  const React = await import("react");
  const { renderToStaticMarkup } = await import("react-dom/server");
  const { useInboxNotices, useSidebarNotices } = await import("./inbox-notices");
  let published: readonly InboxNotice[] = [];
  let sidebar: readonly InboxNotice[] = [];
  function Read() { published = useInboxNotices(); sidebar = useSidebarNotices(); return null; }
  renderToStaticMarkup(React.createElement(Read));
  return { published, sidebar };
}
