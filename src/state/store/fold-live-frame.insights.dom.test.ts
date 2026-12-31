// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { FoldLiveFrameCtx } from "./fold-live-frame";
import { productInsightsActivationNotice } from "../../../server/insights/events-store";
import type { DispatchEnv } from "./dispatch-types";
import type { Action, AppState } from "./model";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const frame = {
  kind: "notify", insightsNotice: true,
  notification: { kind: "notice", botId: "", botName: "", threadId: "", title: "Insights", body: "Usage is recorded." },
} as const;
const RECEIPT = ["/api/insights/notice-shown", { method: "POST" }];

let post: ReturnType<typeof vi.fn>;
let unmount: (() => void) | undefined;
beforeEach(() => {
  vi.useFakeTimers();
  post = vi.fn().mockResolvedValue({});
  vi.stubGlobal("fetch", post);
});
afterEach(() => {
  unmount?.();
  unmount = undefined;
  delete (window as { ogb?: unknown }).ogb;
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

/** One freshly loaded page: `receive` is one notice frame of its stream. */
async function page() {
  vi.resetModules();
  const { foldLiveFrame } = await import("./fold-live-frame");
  const dispatch = vi.fn<(action: Action) => void>();
  const receive = (sent: object = frame) => foldLiveFrame(sent as never, { dispatch, stateRef: { current: { groups: [], bots: [] } } } as unknown as FoldLiveFrameCtx);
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

/** The page with the store's own notice state and timers behind it, drawn as
 * the chat draws it. */
async function store() {
  vi.stubGlobal("Notification", { permission: "denied" });
  const { dispatch, receive } = await page();
  const { dispatchRoutinesEffects } = await import("./dispatch-routines");
  const { reduceConfig } = await import("./reduce-config");
  const { ChatNotice, ChatStandingNotice } = await import("@/components/ChatErrorBanner");
  let state = { notice: null, standingNotice: null } as AppState;
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  unmount = () => { act(() => root.unmount()); host.remove(); };
  const rawDispatch = (action: Action) => {
    state = reduceConfig(state, action, (same) => same) ?? state;
    act(() => root.render(createElement("div", null,
      createElement(ChatStandingNotice, { notice: state.standingNotice }),
      createElement(ChatNotice, { notice: state.notice }))));
  };
  dispatch.mockImplementation((action) => {
    rawDispatch(action);
    dispatchRoutinesEffects(action, { rawDispatch } as unknown as DispatchEnv);
  });
  return {
    dispatch, receive, redraw: () => rawDispatch({ type: "error", message: null }),
    lines: () => [...host.querySelectorAll('[role="status"]')].map((line) => line.textContent),
    button: () => host.querySelector("button"),
    close: () => act(() => host.querySelector("button")!.click()),
  };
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

const line = { type: "standingNotice", notice: { text: expect.any(Function), dismiss: expect.any(Function) } };

it("a banner the system refused becomes the in-app line, unconfirmed", async () => {
  const { answer } = shell();
  const { dispatch, receive } = await page();
  receive();
  answer(false);
  expect(dispatch.mock.calls).toEqual([[line]]);
  expect(post).not.toHaveBeenCalled();
});

it("the line stays, unconfirmed, until the person closes it: closing confirms and it never comes back", async () => {
  const { receive, lines, button, close } = await store();
  receive();
  vi.advanceTimersByTime(3_600_000);
  receive(); // a reconnect while it is up draws no second one
  expect(lines()).toEqual(["Insights. Usage is recorded."]);
  expect(post).not.toHaveBeenCalled();
  expect(button()!.type).toBe("button");
  expect(button()!.getAttribute("aria-label")).toBe("Dismiss");
  close();
  expect(lines()).toEqual([]);
  expect(post.mock.calls).toEqual([RECEIPT]);
  receive();
  expect(lines()).toEqual([]);
});

it.each([
  ["the server cannot be reached", () => Promise.reject(new Error("offline"))],
  ["the server could not save it (503)", async () => ({ ok: false, status: 503 })],
  ["a device with no account (403)", async () => ({ ok: false, status: 403 })],
])("closing works when %s: no error, and the receipt goes again at the next repeat", async (_name, answer) => {
  const { dispatch, receive, lines, close } = await store();
  post.mockImplementationOnce(answer);
  receive();
  close();
  await vi.advanceTimersByTimeAsync(0);
  expect(lines()).toEqual([]);
  expect(dispatch.mock.calls.filter(([action]) => action.type === "error")).toEqual([]);
  receive();
  expect(lines()).toEqual([]);
  expect(post.mock.calls).toEqual([RECEIPT, RECEIPT]);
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
  expect(dispatch.mock.calls).toEqual([[line], [line]]);
  expect(post).not.toHaveBeenCalled();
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

it("says the notice in the interface language, also when it changes, and a text this page does not know as the server wrote it", async () => {
  const { receive, lines, button, redraw } = await store();
  const { loadLocale } = await import("@/lib/i18n");
  const known = { ...frame, notification: productInsightsActivationNotice() };
  try {
    receive(known);
    expect(lines()).toEqual([`${known.notification.title}. ${known.notification.body}`]);
    await loadLocale("fr");
    redraw();
    expect(lines()[0]).toMatch(/^L'analytique produit est activée\. Des événements .* après 7 jours\.$/);
    expect(button()!.getAttribute("aria-label")).toBe("Fermer");
    receive({ ...known, notification: { ...known.notification, body: "Something else is recorded." } });
    expect(lines()).toEqual(["Product insights are on. Something else is recorded."]);
  } finally {
    await loadLocale("en");
  }
});

it("shows beside a passing notice, before or after it: neither is lost", async () => {
  const { dispatch, receive, lines, close } = await store();
  const note = (text: string) => dispatch({ type: "notice", notice: { kind: "note", botName: null, text } });
  note("Earlier");
  vi.advanceTimersByTime(3_000);
  receive();
  expect(lines()).toEqual(["Insights. Usage is recorded.", "Earlier"]);
  vi.advanceTimersByTime(2_000);
  note("Newer");
  // the earlier notice's timer ends here and takes down neither
  vi.advanceTimersByTime(1_000);
  expect(lines()).toEqual(["Insights. Usage is recorded.", "Newer"]);
  vi.advanceTimersByTime(5_000);
  expect(lines()).toEqual(["Insights. Usage is recorded."]);
  note("Last");
  close();
  expect(lines()).toEqual(["Last"]);
});
