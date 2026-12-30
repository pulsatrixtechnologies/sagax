// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ApiError } from "@/state/store";
import type { RemoteSessionOs } from "../../../shared/remote-session";
import { RemoteTakeoverToolbar } from "./RemoteTakeoverToolbar";
import { useRemoteControl } from "./use-remote-control";

const api = vi.hoisted(() => vi.fn());
vi.mock("@/state/store", () => ({ api, ApiError: class extends Error { constructor(message: string, readonly status: number) { super(message); } } }));
const sockets: Link[] = [];
class Link {
  static OPEN = 1;
  readyState = 0;
  sent: unknown[] = [];
  constructor(readonly url: string) { sockets.push(this); }
  onopen = () => {};
  onmessage = (_event: { data: unknown }) => {};
  onclose = (_event?: { code?: number; reason?: string }) => {};
  send(data: string) { this.sent.push(JSON.parse(data)); }
  open() { this.readyState = 1; this.onopen(); }
  frame() { this.onmessage({ data: new Uint8Array([255, 216]).buffer }); }
  close() { this.readyState = 3; this.onclose(); }
}

let live: ReturnType<typeof useRemoteControl>;
let root: Root;
let hostOs: RemoteSessionOs | undefined;
const host = document.createElement("div");
function Viewer() {
  live = useRemoteControl("bot", "abcdef123456", { live: true, os: hostOs });
  return createElement("div", { ref: live.surfaceRef, tabIndex: 0 },
    createElement(RemoteTakeoverToolbar, { caps: live.caps, picker: live.picker, actual: false, onActualChange() {} }));
}
async function tick(ms: number) {
  await act(async () => { await vi.advanceTimersByTimeAsync(ms); });
}
beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("WebSocket", Link);
  vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:picture");
  vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
  api.mockReset().mockResolvedValue({ session: { id: "abcdef123456", state: "connected" } });
  hostOs = undefined;
  sockets.length = 0;
  document.body.append(host);
  root = createRoot(host);
  act(() => root.render(createElement(Viewer)));
  act(() => { sockets[0]!.open(); sockets[0]!.frame(); });
  live.surfaceRef.current?.focus();
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it("keeps the picture and discards pending moves and outage input until a fresh frame", async () => {
  live.onPointerMove({ clientX: 5, clientY: 4 });
  act(() => sockets[0]!.close());
  expect(live.phase).toBe("reconnecting");
  expect(live.frameUrl).toBe("blob:picture");
  await tick(249);
  expect(sockets).toHaveLength(1);
  await tick(1);
  expect(sockets[1]!.url).toBe(sockets[0]!.url);
  act(() => sockets[1]!.open());
  window.dispatchEvent(new KeyboardEvent("keydown", { key: "a", code: "KeyA" }));
  live.onPointerUp({ button: 0, preventDefault() {} });
  act(() => sockets[1]!.frame());
  await tick(100);
  expect(live.phase).toBe("active");
  expect(sockets[1]!.sent).toEqual(sockets[0]!.sent);
  await tick(130000);
  expect(live.phase).toBe("active");
});

it("backs off, stops even a stalled connection at 130 seconds and allows reopening", async () => {
  act(() => sockets[0]!.close());
  await tick(250);
  act(() => sockets[1]!.close());
  await tick(499);
  expect(sockets).toHaveLength(2);
  await tick(129250);
  expect(live.phase).toBe("reconnecting");
  await tick(1);
  expect(live.phase).toBe("lost");
  const count = sockets.length;
  await tick(60000);
  expect(sockets).toHaveLength(count);
  await act(async () => live.toggle());
  expect(sockets).toHaveLength(count + 1);
});

it("checks for revocation during the gap before opening any socket", async () => {
  act(() => sockets[0]!.close());
  api.mockResolvedValue({ session: null, closed: true });
  await tick(131000);
  expect(sockets).toHaveLength(1);
  expect(live.error).toBeTruthy();
});

it.each(["closed", "refused", "revoked", "replaced", "remote_stop"])("never resumes after %s", async (reason) => {
  act(() => sockets[0]!.onmessage({ data: JSON.stringify({ t: "closed", reason }) }));
  await tick(131000);
  expect(sockets).toHaveLength(1);
  expect(live.error).toBeTruthy();
});

it.each(["closed", "refused", "revoked", "denied", "replaced", "remote_stop"])("never resumes after the socket closes with %s", async (reason) => {
  act(() => sockets[0]!.onclose({ reason }));
  await tick(131000);
  expect(sockets).toHaveLength(1);
  expect(api).not.toHaveBeenCalled();
  expect(live.phase).toBe("idle");
  expect(live.error).toBeTruthy();
});

it("ends at the scheduled end when the socket closes with the deadline reason, with no retry", async () => {
  act(() => sockets[0]!.onclose({ reason: "deadline" }));
  expect(live.phase).toBe("expired");
  await tick(131000);
  expect(live.phase).toBe("expired");
  expect(sockets).toHaveLength(1);
  expect(api).not.toHaveBeenCalled();
});

it("doubles the delay from 250 ms and never waits more than 5 seconds", async () => {
  act(() => sockets[0]!.close());
  for (const delay of [250, 500, 1000, 2000, 4000, 5000, 5000, 5000]) {
    const count = sockets.length;
    await tick(delay - 1);
    expect(sockets).toHaveLength(count);
    await tick(1);
    expect(sockets).toHaveLength(count + 1);
    act(() => sockets.at(-1)!.close());
  }
});

it("cancels a scheduled retry on voluntary close", async () => {
  act(() => sockets[0]!.close());
  act(() => live.toggle());
  await tick(131000);
  expect(sockets).toHaveLength(1);
  expect(live.phase).toBe("idle");
});

it("waits for a click at the deadline and opens only once", async () => {
  api.mockResolvedValueOnce({ expired: true })
    .mockResolvedValueOnce({ session: "fedcba654321", botId: "bot" })
    .mockResolvedValueOnce({ session: null })
    .mockResolvedValueOnce({ session: { id: "fedcba654321", state: "connected" } });
  act(() => sockets[0]!.onmessage({ data: JSON.stringify({ t: "closed", reason: "deadline" }) }));
  await tick(131000);
  expect(live.phase).toBe("expired");
  expect(api).not.toHaveBeenCalled();
  await act(async () => live.toggle());
  await tick(2000);
  expect(api.mock.calls[1]?.[1].headers).toEqual({ "x-remote-reopen": "1" });
  expect(api.mock.calls[1]?.[0]).toBe("/api/bots/bot/remote-sessions/abcdef123456/resume");
  expect(api.mock.calls[1]?.[1].body).toBeUndefined();
  expect(sockets[1]!.url).toContain("/fedcba654321/control");
  expect(api.mock.calls.filter(([, options]) => options.method === "POST")).toHaveLength(1);
});

it("ignores a late status result after the viewer has stopped", async () => {
  let answer!: (status: unknown) => void;
  api.mockReturnValueOnce(new Promise((resolve) => { answer = resolve; }));
  act(() => sockets[0]!.close());
  await tick(250);
  act(() => live.toggle());
  answer({ renewable: true });
  await tick(131000);
  expect(api).toHaveBeenCalledTimes(1);
  expect(sockets).toHaveLength(1);
});

it("stops if the new opening is refused before its first frame", async () => {
  api.mockResolvedValueOnce({ renewable: true })
    .mockResolvedValueOnce({ session: "fedcba654321", botId: "bot" })
    .mockResolvedValueOnce({ session: null, closed: true });
  act(() => sockets[0]!.close());
  await tick(2000);
  expect(live.error).toBeTruthy();
  expect(sockets).toHaveLength(1);
  expect(api).toHaveBeenCalledTimes(3);
});

it("shows the fresh assistance code and waits for the person to join", async () => {
  api.mockResolvedValueOnce({ renewable: true })
    .mockResolvedValueOnce({ botId: "bot", session: "fedcba654321", code: "ABCDEF" })
    .mockResolvedValueOnce({ session: null })
    .mockResolvedValueOnce({ session: { id: "fedcba654321", state: "connected" } });
  act(() => sockets[0]!.close());
  await tick(800);
  expect(live.invitation).toBe("ABCDEF");
  expect(sockets).toHaveLength(1);
  await tick(1000);
  act(() => { sockets[1]!.open(); sockets[1]!.frame(); });
  expect(live.invitation).toBeNull();
  expect(live.phase).toBe("active");
});

it("does not automatically post when a link loss crosses the scheduled end", async () => {
  api.mockResolvedValue({ session: null, expired: true });
  act(() => sockets[0]!.close());
  await tick(131000);
  expect(api).toHaveBeenCalledTimes(1);
  expect(live.phase).toBe("expired");
});

it("keeps the Linux view-only explanation and refreshes the picture", async () => {
  const { RemoteLiveScreen, SCREEN_POLL_MS } = await import("./RemoteScreenCard");
  const fetchShot = vi.fn(async () => new Response(new Blob(["picture"])));
  vi.stubGlobal("fetch", fetchShot);
  const view = { id: "abcdef123456", state: "connected", os: "linux" } as const;
  await act(async () => root.render(createElement(RemoteLiveScreen, { botId: "bot", view: view as never, control: false })));
  const message = "Live control is available on Windows for now. The screen stays view-only on this computer.";
  act(() => sockets.at(-1)!.onmessage({ data: JSON.stringify({ t: "error", message }) }));
  expect(host.querySelector('[role="alert"]')?.textContent).toBe(message);
  fetchShot.mockClear();
  await tick(2 * SCREEN_POLL_MS);
  expect(fetchShot).toHaveBeenCalledTimes(2);
  expect(host.querySelector("img")?.src).toBe("blob:picture");
});

it("draws the control error as the bottom pill and keeps the screen problem sentence under it", async () => {
  const { RemoteLiveScreen } = await import("./RemoteScreenCard");
  vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 404 })));
  const view = { id: "abcdef123456", state: "connected", os: "linux", inventory: "no-answer" } as const;
  await act(async () => root.render(createElement(RemoteLiveScreen, { botId: "bot", view: view as never, control: false })));
  act(() => sockets.at(-1)!.onmessage({ data: JSON.stringify({ t: "error", message: "View only." }) }));
  const screen = host.querySelector("[data-remote-live-screen]")!;
  const alert = screen.querySelector(':scope > [role="alert"]')!;
  expect(alert.textContent).toBe("View only.");
  for (const piece of ["absolute", "bottom-3", "left-1/2", "-translate-x-1/2", "rounded-full"]) expect(alert.className.split(" ")).toContain(piece);
  expect(screen.querySelector("img")).toBeNull();
  expect(screen.querySelector(':scope > p[role="status"]')?.textContent).toBeTruthy();
});

it("keeps the loading indicator beside a control error and hides it only during recovery", async () => {
  const { RemoteLiveScreen } = await import("./RemoteScreenCard");
  vi.stubGlobal("fetch", vi.fn(() => new Promise<Response>(() => {})));
  const view = { id: "abcdef123456", state: "connected", os: "linux" } as const;
  const render = (key: string) => act(async () => root.render(createElement(RemoteLiveScreen, { key, botId: "bot", view: view as never, control: false })));
  const loading = () => host.querySelector("[data-remote-live-screen]")!.querySelector(":scope > [data-desktop-starting]");
  await render("error");
  act(() => sockets.at(-1)!.onmessage({ data: JSON.stringify({ t: "error", message: "View only." }) }));
  expect(host.querySelector('[role="alert"]')?.textContent).toBe("View only.");
  expect(loading()).not.toBeNull();
  await render("recovery");
  expect(loading()).not.toBeNull();
  act(() => sockets.at(-1)!.close());
  expect(loading()).toBeNull();
  expect(host.querySelector("[data-remote-live-screen] [data-desktop-starting]")).not.toBeNull();
});

it("reports expiry without posting when renewal is unavailable", async () => {
  api.mockResolvedValue({ session: null });
  act(() => sockets[0]!.close());
  await tick(131000);
  expect(live.phase).toBe("expired");
  expect(api).toHaveBeenCalledOnce();
});

it("reports expiry if the grant expires between lookup and POST", async () => {
  api.mockResolvedValueOnce({ renewable: true }).mockRejectedValueOnce(new ApiError("Expired", 409));
  act(() => sockets[0]!.close());
  await tick(131000);
  expect(live.phase).toBe("expired");
  expect(api).toHaveBeenCalledTimes(2);
});

it("honors a closure racing the replacement POST", async () => {
  api.mockResolvedValueOnce({ renewable: true }).mockResolvedValueOnce({ closed: true, session: null });
  act(() => sockets[0]!.close());
  await tick(131000);
  expect(live.phase).toBe("idle");
  expect(live.error).toBeTruthy();
  expect(api).toHaveBeenCalledTimes(2);
});

// Review of #9131 (use-remote-control.ts): a status ask that fails on its own
// (a timeout, a 503) must not drop the person's Reopen gesture: the next ask
// still reopens the same expired session instead of showing it expired again.
it("keeps the Reopen gesture across a status ask that fails on its own", async () => {
  api.mockReset()
    .mockRejectedValueOnce(new ApiError("unavailable", 503))
    .mockResolvedValueOnce({ expired: true, renewable: true })
    .mockResolvedValueOnce({ session: "fedcba654321", botId: "bot" })
    .mockResolvedValueOnce({ session: null })
    .mockResolvedValueOnce({ session: { id: "fedcba654321", state: "connected" } });
  act(() => sockets[0]!.onmessage({ data: JSON.stringify({ t: "closed", reason: "deadline" }) }));
  expect(live.phase).toBe("expired");
  await act(async () => live.toggle());
  await tick(4000);
  const posts = api.mock.calls.filter(([, options]) => options.method === "POST");
  expect(posts).toHaveLength(1);
  expect(posts[0]?.[1].headers).toEqual({ "x-remote-reopen": "1" });
  expect(sockets).toHaveLength(2);
  expect(sockets[1]!.url).toContain("/fedcba654321/control");
  act(() => { sockets[1]!.open(); sockets[1]!.frame(); });
  expect(live.phase).toBe("active");
});

function dispatchKey(type: "keydown" | "keyup", key: string, code: string, options: KeyboardEventInit) {
  const event = new KeyboardEvent(type, { key, code, cancelable: true, ...options });
  window.dispatchEvent(event);
  expect(event.defaultPrevented).toBe(true);
}

function sentEvents() {
  return sockets[0]!.sent.flatMap(message => {
    const batch = message as { t: string; e: unknown[] };
    return batch.t === "ev" ? batch.e : [];
  });
}

it.each([false, true])("sends Cmd+A and Cmd+C once with letter keyup present: %s", (keyup) => {
  const cmd = { metaKey: true };
  dispatchKey("keydown", "Meta", "MetaLeft", cmd);
  for (const key of ["a", "c"]) {
    const code = "Key" + key.toUpperCase();
    dispatchKey("keydown", key, code, cmd);
    dispatchKey("keydown", key, code, { ...cmd, repeat: true });
    if (keyup) dispatchKey("keyup", key, code, cmd);
  }
  dispatchKey("keyup", "Meta", "MetaLeft", {});
  expect(sentEvents()).toEqual([
    { t: "k", k: 17, d: 1 },
    { t: "k", k: 65, d: 1 }, { t: "k", k: 65, d: 0 },
    { t: "k", k: 67, d: 1 }, { t: "k", k: 67, d: 0 },
    { t: "k", k: 17, d: 0 },
  ]);
});

it.each(["windows", "linux"] as const)("sends a bare Command+A and Command+C to %s as Control, once", (os) => {
  hostOs = os;
  act(() => root.render(createElement(Viewer)));
  live.surfaceRef.current?.focus();
  for (const key of ["a", "c"]) {
    const code = "Key" + key.toUpperCase();
    dispatchKey("keydown", key, code, { metaKey: true });
    dispatchKey("keydown", key, code, { metaKey: true, repeat: true });
    dispatchKey("keyup", key, code, { metaKey: true });
  }
  const vk = { a: 65, c: 67 };
  expect(sentEvents()).toEqual([
    { t: "k", k: 17, d: 1 }, { t: "k", k: vk.a, d: 1 }, { t: "k", k: vk.a, d: 0 }, { t: "k", k: 17, d: 0 },
    { t: "k", k: 17, d: 1 }, { t: "k", k: vk.c, d: 1 }, { t: "k", k: vk.c, d: 0 }, { t: "k", k: 17, d: 0 },
  ]);
});

it("does not send Command as Control when the computer is a Mac", () => {
  hostOs = "macos";
  act(() => root.render(createElement(Viewer)));
  live.surfaceRef.current?.focus();
  dispatchKey("keydown", "Meta", "MetaLeft", { metaKey: true });
  dispatchKey("keydown", "c", "KeyC", { metaKey: true });
  dispatchKey("keyup", "Meta", "MetaLeft", {});
  expect(sentEvents()).toEqual([]);
});

it.each([
  ["v", { metaKey: true }],
  ["c", { metaKey: true, shiftKey: true }],
  ["a", { ctrlKey: true }],
] as const)("keeps normal press and release for %s with %j", (key, mods) => {
  const code = "Key" + key.toUpperCase();
  const k = code.charCodeAt(3);
  dispatchKey("keydown", key, code, mods);
  expect(sentEvents()).toEqual([{ t: "k", k, d: 1 }]);
  dispatchKey("keyup", key, code, mods);
  expect(sentEvents()).toEqual([{ t: "k", k, d: 1 }, { t: "k", k, d: 0 }]);
});

const displays = [{ id: "left", name: "Left" }, { id: "right", name: "Right" }];
function announce(screen: string, screens = displays) {
  act(() => sockets[0]!.onmessage({ data: JSON.stringify({ t: "meta", w: 640, h: 480, screens, screen }) }));
}
function negotiate() {
  act(() => sockets[0]!.onmessage({ data: JSON.stringify({ t: "caps", caps: ["screens"] }) }));
}

it("hides the picker with only one display even when screens was negotiated", () => {
  negotiate();
  announce("left", displays.slice(0, 1));
  expect(host.querySelector("[data-remote-screen-picker]")).toBeNull();
});

it("waits for the selected display's frame before sending a click on that stream", () => {
  const link = sockets[0]!;
  expect(link.sent[0]).toMatchObject({ t: "hello", caps: expect.arrayContaining(["screens"]) });
  negotiate();
  announce("left");
  const picker = host.querySelector<HTMLElement>("[data-remote-screen-picker]")!;
  const menu = picker.querySelector("select")!;
  expect(Array.from(menu.options, o => o.text)).toEqual(["All screens", "Left", "Right"]);
  const [previous, next] = picker.querySelectorAll("button");
  act(() => next!.click());
  expect(link.sent.at(-1)).toEqual({ t: "screen", id: "right" });
  expect(menu.disabled).toBe(true);
  const click = () => live.onPointerDown({ clientX: 160, clientY: 360, button: 0, preventDefault() {} });
  act(() => link.frame()); // old image still in flight
  click();
  announce("right");
  click();
  expect(link.sent).not.toContainEqual(expect.objectContaining({ t: "ev" }));
  vi.mocked(URL.createObjectURL).mockReturnValueOnce("blob:right");
  act(() => link.frame());
  expect(live.frameUrl).toBe("blob:right");
  expect(menu.value).toBe("right");
  expect(menu.disabled).toBe(false);
  vi.spyOn(live.surfaceRef.current!, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 640, 480));
  click();
  expect(link.sent.at(-1)).toEqual({ t: "ev", e: [{ t: "m", x: 2500, y: 7500 }, { t: "d", b: 0 }] });
  act(() => previous!.click());
  expect(link.sent.at(-1)).toEqual({ t: "screen", id: "left" });
  announce("left");
  act(() => link.frame());
  act(() => { menu.value = "all"; menu.dispatchEvent(new Event("change", { bubbles: true })); });
  expect(link.sent.at(-1)).toEqual({ t: "screen", id: "all" });
  expect(sockets).toHaveLength(1);
});

it("keeps the current display and session if the relay drops a selection", async () => {
  negotiate();
  announce("left");
  act(() => live.picker!.select("right"));
  await tick(12_000);
  expect(live.phase).toBe("active");
  expect(live.picker?.current).toBe("left");
  expect(live.picker?.pending).toBeUndefined();
  expect(sockets[0]!.readyState).toBe(Link.OPEN);
});
