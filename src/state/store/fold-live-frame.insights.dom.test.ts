// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ChatNotice } from "@/components/ChatErrorBanner";
import type { FoldLiveFrameCtx } from "./fold-live-frame";
import type { Action, AppState } from "./model";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const frame = {
  kind: "notify", insightsNotice: true,
  notification: { kind: "notice", botId: "", botName: "", threadId: "", title: "Insights", body: "Usage is recorded." },
} as const;
const RECEIPT = ["/api/insights/notice-shown", { method: "POST" }];

let post: ReturnType<typeof vi.fn>;
let visible: (value: boolean) => void;
beforeEach(() => {
  vi.useFakeTimers();
  post = vi.fn().mockResolvedValue({});
  vi.stubGlobal("fetch", post);
  vi.stubGlobal("IntersectionObserver", class {
    constructor(cb: (entries: { isIntersecting: boolean }[]) => void) {
      visible = (value) => cb([{ isIntersecting: value }]);
    }
    observe() {}
    disconnect() {}
  });
});
afterEach(() => {
  delete (window as { ogb?: unknown }).ogb;
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

/** One freshly loaded page: `receive` is one notice frame of its stream. */
async function page() {
  vi.resetModules();
  const { foldLiveFrame } = await import("./fold-live-frame");
  const dispatch = vi.fn<(action: Action) => void>();
  const receive = () => foldLiveFrame(frame as never, { dispatch, stateRef: { current: { groups: [], bots: [] } } } as unknown as FoldLiveFrameCtx);
  return { dispatch, receive };
}

function shell() {
  const notify = vi.fn<(request: { id: string; title: string; body: string; receipt?: true }) => void>();
  let answer!: (id: string, shown: boolean) => void;
  (window as { ogb?: unknown }).ogb = { notify, onNotificationReceipt: (cb: typeof answer) => { answer = cb; return () => {}; } };
  return { notify, answer: (shown: boolean) => answer(notify.mock.calls[0]![0].id, shown) };
}

function webBanner() {
  const made: Array<{ onshow?: () => void; onerror?: () => void }> = [];
  vi.stubGlobal("Notification", class {
    static permission = "granted";
    constructor() { made.push(this); }
  });
  return made;
}

/** Draws the line the page dispatched, scrolls it into view, and cleans up. */
function look(action: Action | undefined, check: () => void) {
  if (action?.type !== "notice" || !action.notice) throw new Error("No in-app notice");
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  try {
    act(() => root.render(createElement(ChatNotice, { notice: action.notice as AppState["notice"] })));
    expect(host.querySelector('[role="status"]')?.textContent).toContain("Usage is recorded.");
    check();
  } finally {
    act(() => root.unmount());
    host.remove();
  }
}

it("in the desktop app, goes through the shell and confirms only once the system showed it", async () => {
  const web = webBanner();
  const { notify, answer } = shell();
  const { dispatch, receive } = await page();
  receive();
  expect(notify).toHaveBeenCalledTimes(1);
  expect(notify.mock.calls[0]![0]).toMatchObject({ title: "Insights", body: "Usage is recorded.", receipt: true });
  expect(web).toHaveLength(0);
  expect(post).not.toHaveBeenCalled();
  answer(true);
  expect(post.mock.calls).toEqual([RECEIPT]);
  vi.advanceTimersByTime(60_000);
  expect(dispatch).not.toHaveBeenCalled();
});

it("a banner the system refused becomes the in-app line, unconfirmed until it is in view", async () => {
  const { answer } = shell();
  const { dispatch, receive } = await page();
  receive();
  answer(false);
  expect(dispatch).toHaveBeenCalledTimes(1);
  expect(post).not.toHaveBeenCalled();
  look(dispatch.mock.calls[0]![0], () => {
    visible(false);
    vi.advanceTimersByTime(60_000);
    expect(post).not.toHaveBeenCalled();
    expect(dispatch).toHaveBeenCalledTimes(1);
    visible(true);
    visible(true);
    expect(post.mock.calls).toEqual([RECEIPT]);
    vi.advanceTimersByTime(5_999);
    expect(dispatch).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(1);
    expect(dispatch.mock.calls.slice(1)).toEqual([[{ type: "notice", notice: null }]]);
  });
});

it.each([
  ["a shell too old to answer", () => { const notify = vi.fn(); (window as { ogb?: unknown }).ogb = { notify }; return () => notify.mock.calls.length; }],
  ["a browser that emits neither show nor error", () => { const made = webBanner(); return () => made.length; }],
])("%s: silence never confirms, one banner per page, then the in-app line", async (_name, install) => {
  const banners = install();
  const { dispatch, receive } = await page();
  receive();
  receive();
  vi.advanceTimersByTime(9_999);
  expect(dispatch).not.toHaveBeenCalled();
  vi.advanceTimersByTime(1);
  expect(dispatch).toHaveBeenCalledTimes(1);
  // unseen: a reconnect brings the line back, never a second banner
  receive();
  expect(banners()).toBe(1);
  expect(dispatch).toHaveBeenCalledTimes(2);
  expect(post).not.toHaveBeenCalled();
  look(dispatch.mock.calls[1]![0], () => {
    visible(true);
    expect(post.mock.calls).toEqual([RECEIPT]);
  });
});

it("a lost receipt is sent again at the next repeat, without showing the notice again", async () => {
  const made = webBanner();
  const { dispatch, receive } = await page();
  post.mockRejectedValueOnce(new Error("offline"));
  receive();
  expect(post).not.toHaveBeenCalled();
  made[0]!.onshow!();
  receive();
  expect(post.mock.calls).toEqual([RECEIPT, RECEIPT]);
  expect(made).toHaveLength(1);
  vi.advanceTimersByTime(60_000);
  expect(dispatch).not.toHaveBeenCalled();
});

it("with permission denied, uses the in-app line at once", async () => {
  vi.stubGlobal("Notification", { permission: "denied" });
  const { dispatch, receive } = await page();
  receive();
  expect(dispatch).toHaveBeenCalledTimes(1);
  look(dispatch.mock.calls[0]![0], () => {
    visible(true);
    expect(post).toHaveBeenCalledTimes(1);
  });
});
