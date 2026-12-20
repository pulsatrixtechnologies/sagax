// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ApiError } from "@/state/store";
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
  onclose = () => {};
  send(data: string) { this.sent.push(JSON.parse(data)); }
  open() { this.readyState = 1; this.onopen(); }
  frame() { this.onmessage({ data: new Uint8Array([255, 216]).buffer }); }
  close() { this.readyState = 3; this.onclose(); }
}

let live: ReturnType<typeof useRemoteControl>;
let root: Root;
const host = document.createElement("div");
function Viewer() {
  live = useRemoteControl("bot", "abcdef123456", { live: true });
  return createElement("div", { ref: live.surfaceRef, tabIndex: 0 });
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
