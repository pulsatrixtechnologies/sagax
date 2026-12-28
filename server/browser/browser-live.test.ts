import { EventEmitter } from "node:events";
import type { ServerResponse } from "node:http";
import os from "node:os";
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { BrowserRuntime } from "./browser-runtime.ts";
import { watchPageDialogs } from "./browser-dialogs.ts";
import { BrowserActionFailedError, BrowserLive, browserStreamPort, normalizeBrowserLiveMessage, parseBrowserLiveAction } from "./browser-live.ts";

const execute = vi.hoisted(() => vi.fn());
const nativeClose = vi.hoisted(() => vi.fn());
const nativeInput = vi.fn();
const running = vi.hoisted(() => vi.fn());
vi.mock("./browser-engine.ts", async (original) => ({
  ...await original<typeof import("./browser-engine.ts")>(), closeBrowserSession: nativeClose, inRunningBrowser: running,
}));
vi.mock("node:child_process", async (original) => {
  const actual = await original<typeof import("node:child_process")>();
  const { promisify } = await import("node:util");
  return { ...actual, execFile: Object.assign(vi.fn(), { [promisify.custom]: execute }) };
});

class ResponseFixture extends EventEmitter {
  destroyed = false;
  writableEnded = false;
  headersSent = false;
  writableLength = 0;
  backpressure = false;
  chunks: string[] = [];
  headers: Record<string, string> = {};
  writeHead(_status: number, headers: Record<string, string>) { this.headersSent = true; this.headers = headers; }
  flushHeaders() {}
  write(value: string | Buffer) { this.chunks.push(value.toString()); return !this.backpressure; }
  end() { this.writableEnded = true; }
  destroy() { this.destroyed = true; this.emit("close"); }
  events(type: string) {
    return this.chunks.filter((chunk) => chunk.startsWith(`event: ${type}\n`)).map((chunk) => JSON.parse(chunk.split("\ndata: ")[1]!));
  }
  get id(): string { return this.events("ready")[0]?.viewerId ?? ""; }
}

class SocketFixture extends EventTarget {
  static OPEN = 1;
  static instances: SocketFixture[] = [];
  static initialMessages: unknown[] = [];
  static failOpen = false;
  readyState = 1;
  bufferedAmount = 0;
  messages: unknown[] = [];
  readonly url: string;
  constructor(url: string) {
    super(); this.url = url; SocketFixture.instances.push(this);
    queueMicrotask(() => {
      this.dispatchEvent(new Event(SocketFixture.failOpen ? "error" : "open"));
      for (const message of SocketFixture.initialMessages) this.receive(message);
    });
  }
  send(value: string) { this.messages.push(JSON.parse(value)); }
  close() { this.readyState = 3; this.dispatchEvent(new Event("close")); }
  receive(value: unknown) { this.dispatchEvent(new MessageEvent("message", { data: JSON.stringify(value) })); }
}

const frame = { type: "frame", seq: 1, data: "/9j/AAAA", metadata: { deviceWidth: 1280, deviceHeight: 720, offsetTop: 0, pageScaleFactor: 1, timestamp: 123 } };
const ready = { enabled: true, connected: true, port: 43210 };
function output(data: unknown) { return { stdout: JSON.stringify({ success: true, data }), stderr: "" }; }
let live: BrowserLive;
let held: Map<string, string>;
let runtime: BrowserRuntime;
beforeEach(() => {
  held = new Map();
  runtime = {
    heldBy: (session: string) => held.get(session),
    canControl: (session: string, owner: string) => held.get(session) === owner,
    take: vi.fn(async (session: string, owner: string) => {
      if (held.has(session) && held.get(session) !== owner) throw new Error("held");
      held.set(session, owner);
    }),
    release: vi.fn((session: string, owner: string) => { if (held.get(session) === owner) held.delete(session); }),
    abandonHumanInput: vi.fn(),
    interrupted: vi.fn(() => false),
    withHumanAction: vi.fn(async (_session: string, _owner: string, fn: () => unknown) => fn()),
    watch: vi.fn(() => () => {}),
    settled: vi.fn(async () => {}),
  } as unknown as BrowserRuntime;
  // Dialogs have their own tests below: the others count what is sent to the browser.
  live = new BrowserLive({ runtime, watchDialogs: async () => undefined });
  SocketFixture.instances = [];
  SocketFixture.initialMessages = []; SocketFixture.failOpen = false;
  vi.stubGlobal("WebSocket", SocketFixture);
  vi.stubGlobal("fetch", nativeInput);
  nativeInput.mockReset().mockImplementation(async () => Response.json({ success: true, data: { dispatched: true } }));
  nativeClose.mockReset().mockResolvedValue(true);
  execute.mockReset().mockResolvedValue(output(ready));
});
afterEach(() => { live.closeAll(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); vi.useRealTimers(); });

function useWindowsClock() {
  vi.useFakeTimers();
  const platform = process.platform;
  Object.defineProperty(process, "platform", { value: "win32" });
  const sample = vi.spyOn(os, "cpus").mockReturnValue([]);
  onTestFinished(() => {
    Object.defineProperty(process, "platform", { value: platform });
    sample.mockRestore();
  });
  return sample;
}

async function open({ botId = "bot-a", session = "profile-a", owner = "admin-a", current = () => true, env = {} }: { botId?: string; session?: string; owner?: string; current?: () => boolean; env?: NodeJS.ProcessEnv } = {}) {
  const res = new ResponseFixture();
  const opening = live.open({ botId, session, owner, isCurrent: current, res: res as unknown as ServerResponse,
    spec: { command: "/trusted/agent-browser", args: ["mcp", "--tools", "core"], env: { AGENT_BROWSER_SESSION: session, AGENT_BROWSER_SOCKET_DIR: "/isolated/socket", ...env } } });
  if (vi.isFakeTimers() && process.platform === "win32") await vi.advanceTimersByTimeAsync(100);
  await opening;
  return { res, socket: SocketFixture.instances.at(-1)!, action: (body: unknown) => live.action({ viewerId: res.id, botId, owner, body }) };
}

describe("page dialogs (#9885)", () => {
  type Listener = (method: string, params: Record<string, unknown>, sessionId?: string) => void;
  function devtools() {
    const sent: Array<{ method: string; params?: Record<string, unknown>; sessionId?: string }> = [];
    const state = { emit: (() => {}) as Listener, closed: false, sent };
    const connect = vi.fn(async (_url: string, _timeoutMs?: number, onEvent?: Listener) => {
      state.emit = onEvent!;
      return {
        send: async (method: string, params?: Record<string, unknown>, sessionId?: string) => {
          sent.push({ method, params, sessionId });
          return method === "Target.attachToTarget" ? { sessionId: `s-${String(params?.targetId)}` } : {};
        },
        close: () => { state.closed = true; },
      };
    });
    live = new BrowserLive({ runtime, watchDialogs: (watch) => watchPageDialogs({ ...watch, connect }) });
    answer("ws://127.0.0.1:9333/devtools/browser/abc");
    return { state, connect };
  }
  const answer = (cdpUrl: string) => nativeInput.mockImplementation(async () => Response.json({ success: true, data: { cdpUrl } }));
  const dialog = (url: string) => ({ url, type: "confirm", message: "private words" });

  // The real DevTools client, down to the socket: only the browser is stood in for.
  it("names the page of each tab's dialog, without the parameters of its address", async () => {
    live = new BrowserLive({ runtime });
    answer("ws://127.0.0.1:9333/devtools/browser/abc");
    const { res } = await open();
    type Sent = { id: number; method: string; params: { targetId?: string }; sessionId?: string };
    const find = () => SocketFixture.instances.find((socket) => socket.url.includes("/devtools/"));
    await vi.waitFor(() => expect(find()?.messages).toHaveLength(1));
    const browser = find()!;
    const sent = () => browser.messages as Sent[];
    expect(sent()[0]).toMatchObject({ method: "Target.setDiscoverTargets" });
    browser.receive({ id: sent()[0]!.id, result: {} });
    for (const [targetId, type] of [["one", "page"], ["two", "page"], ["worker", "service_worker"]]) {
      browser.receive({ method: "Target.targetCreated", params: { targetInfo: { targetId, type } } });
    }
    expect(sent().slice(1).map((call) => call.params.targetId)).toEqual(["one", "two"]);
    for (const call of sent().slice(1)) browser.receive({ id: call.id, result: { sessionId: `s-${call.params.targetId}` } });
    await vi.waitFor(() => expect(sent().filter((call) => call.method === "Page.enable").map((call) => call.sessionId)).toEqual(["s-one", "s-two"]));
    browser.receive({ method: "Page.javascriptDialogOpening", sessionId: "s-one", params: dialog("https://user:secret@one.example/cart?token=abc#pay") });
    browser.receive({ method: "Page.javascriptDialogOpening", sessionId: "s-two", params: dialog("http://two.example:8080/a/b?q=1#/route?x=2") });
    expect(res.events("dialog")).toEqual([{ url: "https://one.example/cart" }, { url: "http://two.example:8080/a/b" }]);
    expect(res.chunks.join("")).not.toMatch(/token|secret|private words|q=1|#pay|route/);
    res.destroy();
    // both dialogs are still open: the socket stays until each one ends
    expect(browser.readyState).not.toBe(3);
    browser.receive({ method: "Page.javascriptDialogClosed", sessionId: "s-one", params: { result: true } });
    expect(browser.readyState).not.toBe(3);
    browser.receive({ method: "Page.javascriptDialogClosed", sessionId: "s-two", params: { result: true } });
    expect(browser.readyState).toBe(3);
  });

  it("leaves an open dialog in place when the view closes, then drops the DevTools connection", async () => {
    live = new BrowserLive({ runtime });
    answer("ws://127.0.0.1:9333/devtools/browser/abc");
    const { res } = await open();
    type Sent = { id: number; method: string };
    const find = () => SocketFixture.instances.find((socket) => socket.url.includes("/devtools/"));
    await vi.waitFor(() => expect(find()?.messages).toHaveLength(1));
    const browser = find()!;
    browser.receive({ id: (browser.messages[0] as Sent).id, result: {} });
    browser.receive({ method: "Target.targetCreated", params: { targetInfo: { targetId: "one", type: "page" } } });
    await vi.waitFor(() => expect((browser.messages as Sent[]).some((call) => call.method === "Target.attachToTarget")).toBe(true));
    const attach = (browser.messages as Sent[]).find((call) => call.method === "Target.attachToTarget")!;
    browser.receive({ id: attach.id, result: { sessionId: "s-one" } });
    await vi.waitFor(() => expect((browser.messages as Sent[]).some((call) => call.method === "Page.enable")).toBe(true));
    // Closing this socket while a dialog is up is what makes confirm() return false.
    let dialogUp = false;
    let dismissed = false;
    const original = browser.close.bind(browser);
    browser.close = () => { if (dialogUp) dismissed = true; original(); };
    dialogUp = true;
    browser.receive({ method: "Page.javascriptDialogOpening", sessionId: "s-one", params: dialog("https://shop.example/cart") });
    expect(res.events("dialog")).toEqual([{ url: "https://shop.example/cart" }]);
    res.destroy();
    expect(dismissed).toBe(false);
    expect(browser.readyState).not.toBe(3);
    dialogUp = false;
    browser.receive({ method: "Page.javascriptDialogClosed", sessionId: "s-one", params: { result: false, userInput: "" } });
    expect(dismissed).toBe(false);
    expect(browser.readyState).toBe(3);
  });

  it("drops the DevTools connection when the view closes and no dialog is open", async () => {
    const { state } = devtools();
    const { res } = await open();
    await vi.waitFor(() => expect(state.sent).not.toHaveLength(0));
    res.destroy();
    expect(state.closed).toBe(true);
  });

  it("keeps a dialog event while the view is behind, unless another one takes the browser meanwhile", async () => {
    const { state } = devtools();
    const { res } = await open();
    await vi.waitFor(() => expect(state.sent).not.toHaveLength(0));
    const raise = (url: string) => state.emit("Page.javascriptDialogOpening", dialog(url), "s-one");
    res.backpressure = true;
    raise("https://one.example/"); // written, and fills the buffer
    raise("https://two.example/");
    raise("https://three.example/");
    res.backpressure = false;
    res.emit("drain");
    expect(res.events("dialog")).toEqual([{ url: "https://one.example/" }, { url: "https://two.example/" }, { url: "https://three.example/" }]);
    res.backpressure = true;
    raise("https://four.example/");
    raise("https://five.example/");
    held.set("profile-a", "another-view");
    res.backpressure = false;
    res.emit("drain");
    expect(res.events("dialog")).toHaveLength(4);
  });

  // The stream outlives a relaunched Chrome: the view stays, the DevTools socket does not.
  it("attaches again to a relaunched browser, and only once its socket has closed", async () => {
    live = new BrowserLive({ runtime });
    answer("ws://127.0.0.1:9333/devtools/browser/abc");
    const { res, socket: stream } = await open();
    const sockets = () => SocketFixture.instances.filter((socket) => socket.url.includes("/devtools/"));
    type Sent = { id: number; method: string };
    const attached = async (count: number) => {
      await vi.waitFor(() => expect(sockets()[count - 1]?.messages).toHaveLength(1));
      const browser = sockets()[count - 1]!;
      browser.receive({ id: (browser.messages[0] as Sent).id, result: {} });
      await new Promise((resolve) => setImmediate(resolve));
      return browser;
    };
    const status = (connected: boolean) => stream.receive({ type: "status", connected, screencasting: true });
    const first = await attached(1);
    status(true);
    await new Promise((resolve) => setImmediate(resolve));
    expect(sockets()).toHaveLength(1);
    first.close();
    status(false);
    await new Promise((resolve) => setImmediate(resolve));
    expect(sockets()).toHaveLength(1); // nothing to attach to yet
    status(true);
    const second = await attached(2);
    second.receive({ method: "Page.javascriptDialogOpening", sessionId: "s", params: dialog("https://again.example/?q=1") });
    expect(res.events("dialog")).toEqual([{ url: "https://again.example/" }]);
    // Relaunched again while the next connection is still being made.
    second.close();
    status(true);
    await vi.waitFor(() => expect(sockets()[2]?.messages).toHaveLength(1));
    sockets()[2]!.close();
    status(true);
    const fourth = await attached(4);
    fourth.receive({ method: "Page.javascriptDialogOpening", sessionId: "s", params: dialog("https://later.example/") });
    expect(res.events("dialog")).toEqual([{ url: "https://again.example/" }, { url: "https://later.example/" }]);
    res.destroy();
    expect(fourth.readyState).not.toBe(3);
    fourth.receive({ method: "Page.javascriptDialogClosed", sessionId: "s", params: { result: true } });
    expect(fourth.readyState).toBe(3);
  });

  it("gives no address for a page that has none to show", async () => {
    const { state } = devtools();
    const { res } = await open();
    await vi.waitFor(() => expect(state.sent).not.toHaveLength(0));
    state.emit("Page.javascriptDialogOpening", dialog("data:text/html,<script>alert(1)</script>"), "s-one");
    expect(res.events("dialog")).toEqual([{ url: "" }]);
  });

  it("says nothing to a view while another one holds the browser, and disconnects with the view", async () => {
    const { state } = devtools();
    const { res } = await open();
    await vi.waitFor(() => expect(state.sent).not.toHaveLength(0));
    held.set("profile-a", "another-view");
    state.emit("Page.javascriptDialogOpening", dialog("https://one.example/"), "s-one");
    expect(res.events("dialog")).toEqual([]);
    res.destroy();
    expect(state.closed).toBe(false);
    state.emit("Page.javascriptDialogClosed", { result: true }, "s-one");
    expect(state.closed).toBe(true);
  });

  it("leaves a preview, the person's own Chrome and an address elsewhere alone", async () => {
    const { connect } = devtools();
    await live.open({ botId: "bot-a", session: "preview", owner: "admin-a", isCurrent: () => true, preview: true,
      res: new ResponseFixture() as unknown as ServerResponse, spec: { command: "/trusted/agent-browser", env: {} } });
    await open({ session: "mine", env: { AGENT_BROWSER_CDP: "http://127.0.0.1:9222" } });
    await open({ session: "auto", env: { AGENT_BROWSER_AUTO_CONNECT: "1" } });
    expect(nativeInput).not.toHaveBeenCalled();
    answer("ws://browser.example:9333/devtools/browser/abc");
    await open({ session: "far" });
    await vi.waitFor(() => expect(nativeInput).toHaveBeenCalledOnce());
    expect(nativeInput.mock.calls[0]![0]).toBe("http://127.0.0.1:43210/api/command");
    await new Promise((resolve) => setImmediate(resolve));
    expect(connect).not.toHaveBeenCalled();
  });
});

describe("browser viewer protocol boundary", () => {
  it.each(["console", "command", "result", "chat", "unknown"])("drops %s messages, including their private payloads", (type) => {
    expect(normalizeBrowserLiveMessage({ type, data: "secret", params: { password: "secret" } })).toBeNull();
  });
  it("projects frames and tab/status fields, never engine extras or raw error messages", () => {
    expect(normalizeBrowserLiveMessage({ ...frame, password: "secret" })).toEqual({ type: "frame", seq: 1, data: "/9j/AAAA", format: "jpeg", metadata: { ...frame.metadata, scrollOffsetX: 0, scrollOffsetY: 0 } });
    expect(normalizeBrowserLiveMessage({ type: "error", message: "secret arguments" })).toEqual({
      type: "error", retryable: true, message: "The browser stream was interrupted.",
    });
    expect(normalizeBrowserLiveMessage({ type: "tabs", tabs: [{ tabId: "t1", title: "Page", url: "https://user:secret@example.com/", active: true, targetId: "private" }] })).toEqual({ type: "tabs", tabs: [{ tabId: "t1", title: "Page", url: "https://example.com/", active: true }] });
    expect(normalizeBrowserLiveMessage({ type: "status", connected: true, engine: "private" })).not.toHaveProperty("engine");
  });
  it("rejects corrupt, oversized and non-image frames", () => {
    for (const patch of [{ seq: -1 }, { seq: 1.5 }, { data: "<script>" }, { data: "/9j/" + "A".repeat(3 * 1024 * 1024) }, { metadata: { deviceWidth: 100000, deviceHeight: 100000 } }]) {
      expect(normalizeBrowserLiveMessage({ ...frame, ...patch })).toBeNull();
    }
  });
  it("requires a valid integer port from successful stream status, not a caller URL", () => {
    expect(browserStreamPort(ready)).toBe(43210);
    for (const value of [null, {}, { enabled: false, port: 42 }, { enabled: true, port: "42" }, { enabled: true, port: 0 }, { enabled: true, port: 65536 }, { enabled: true, port: 2.2 }]) expect(() => browserStreamPort(value)).toThrow();
  });
  it("describes the element under the person's marks without taking control (#4452)", async () => {
    const a = await open();
    execute.mockResolvedValueOnce(output({ result: JSON.stringify({ url: "https://example.com/p?token=abc#frag", tag: "button", role: "button", name: "Pay" }) }));
    const answer = await a.action({ type: "describe", points: [{ x: 300, y: 200 }] }) as { ok: boolean; elements: Array<{ role?: string; name?: string } | null> };
    expect(answer.ok).toBe(true);
    expect(answer.elements[0]).toMatchObject({ role: "button", name: "Pay" });
    const evalCall = execute.mock.calls.at(-1)!;
    expect(evalCall[1][0]).toBe("eval");
    expect(evalCall[1][1]).toContain("elementFromPoint");
    expect(evalCall[1][1]).toContain("[300, 200]");
  });
  it("accepts only a few in-range points for a describe action", () => {
    expect(parseBrowserLiveAction({ type: "describe", points: [{ x: 1, y: 2 }] })).toEqual({ type: "describe", points: [{ x: 1, y: 2 }] });
    for (const points of [[], "x", [{ x: -1, y: 0 }], [{ x: 0, y: 9000 }], Array.from({ length: 9 }, () => ({ x: 1, y: 1 }))]) {
      expect(() => parseBrowserLiveAction({ type: "describe", points })).toThrow();
    }
  });
  it("maps only fixed navigation/tab verbs and rejects executable URLs and flags", () => {
    expect(parseBrowserLiveAction({ type: "navigate", url: "https://example.com/?q=hi", command: "eval", args: ["secret"] })).toEqual({ type: "command", args: ["open", "https://example.com/?q=hi"] });
    expect(parseBrowserLiveAction({ type: "tab-new" })).toEqual({ type: "command", args: ["tab", "new", "https://www.google.com/"] });
    expect(parseBrowserLiveAction({ type: "tab-select", tabId: "t2" })).toEqual({ type: "command", args: ["tab", "t2"] });
    for (const url of ["javascript:alert(1)", "file:///etc/passwd", "data:text/html,x", "--cdp=9222", "https://a:secret@example.com", "https://example.com\n--headed", "http:\\example.com"]) expect(() => parseBrowserLiveAction({ type: "navigate", url })).toThrow();
    for (const body of [{ type: "eval", script: "1" }, { type: "press", key: "Control+a" }, { type: "tab-close", tabId: "--all" }, { type: "tab-select", tabId: 1 }, { type: "config", port: 1 }]) expect(() => parseBrowserLiveAction(body)).toThrow();
  });
  it("sizes a headless page to the panel and leaves another browser alone (#5021)", async () => {
    expect(parseBrowserLiveAction({ type: "viewport", width: 420, height: 780, command: "eval" })).toEqual({ type: "viewport", width: 420, height: 780 });
    for (const body of [{ type: "viewport", width: 10, height: 400 }, { type: "viewport", width: 400.5, height: 400 }, { type: "viewport" }]) {
      expect(() => parseBrowserLiveAction(body)).toThrow();
    }
    const sized = await open({ session: "panel-a", env: { AGENT_BROWSER_HEADLESS: "1" } });
    execute.mockClear();
    await sized.action({ type: "viewport", width: 420, height: 780 });
    expect(execute.mock.calls.at(-1)?.[1].slice(0, 4)).toEqual(["set", "viewport", "420", "780"]);
    const plain = await open({ session: "panel-b" });
    execute.mockClear();
    await plain.action({ type: "viewport", width: 420, height: 780 });
    expect(execute.mock.calls.map((call) => call[1][0])).not.toContain("set");
  });

  it("bounds input coordinates, text and modifiers, and strips arbitrary CDP fields", () => {
    expect(parseBrowserLiveAction({ type: "input_mouse", eventType: "mousePressed", x: 12, y: 20, button: "left", clickCount: 1, method: "Runtime.evaluate" })).toEqual({ type: "input", message: { type: "input_mouse", eventType: "mousePressed", x: 12, y: 20, button: "left", clickCount: 1, deltaX: 0, deltaY: 0, modifiers: 0 } });
    expect(parseBrowserLiveAction({ type: "input_keyboard", eventType: "keyDown", key: "a", text: "a" })).toEqual({ type: "input", message: { type: "input_keyboard", eventType: "keyDown", key: "a", text: "a", modifiers: 0, windowsVirtualKeyCode: 0 } });
    for (const body of [{ type: "input_mouse", eventType: "mouseMoved", x: Infinity, y: 1 }, { type: "input_mouse", eventType: "mouseMoved", x: -1, y: 1 }, { type: "input_keyboard", eventType: "keyDown", key: "a", modifiers: 16 }, { type: "input_keyboard", eventType: "keyDown", key: "a", text: "a".repeat(4097) }]) expect(() => parseBrowserLiveAction(body)).toThrow();
  });
});

describe("authenticated browser viewer relay", () => {
  it("fences a late stream startup when that owner is closed during discovery", async () => {
    let finish!: (value: ReturnType<typeof output>) => void;
    execute.mockImplementationOnce(() => new Promise((resolve) => finish = resolve));
    const opening = open();
    const rejected = expect(opening).rejects.toThrow();
    await expect.poll(() => execute.mock.calls.length).toBe(1);
    live.closeForOwner("admin-a");
    finish(output(ready));
    await rejected;
    expect(SocketFixture.instances).toHaveLength(0);
  });
  it("closes every stream and upstream socket for a revoked owner without touching other owners", async () => {
    const a = await open();
    const b = await open({ botId: "bot-b", session: "profile-b" });
    const other = await open({ owner: "other" });
    live.closeForOwner("admin-a");
    expect(a.res.writableEnded).toBe(true);
    expect(b.res.writableEnded).toBe(true);
    expect(a.socket.readyState).toBe(3);
    expect(b.socket.readyState).toBe(3);
    expect(other.res.writableEnded).toBe(false);
    expect(other.socket.readyState).toBe(1);
  });
  it("keeps opening status, tabs and the seed frame even if they arrive immediately with the WebSocket upgrade", async () => {
    SocketFixture.initialMessages = [{ type: "status", connected: true }, { type: "tabs", tabs: [] }, frame];
    const a = await open();
    expect(a.res.events("status")).toHaveLength(1);
    expect(a.res.events("tabs")).toHaveLength(1);
    expect(a.res.events("frame")).toHaveLength(1);
  });
  it("reports post-header WebSocket failures as SSE errors without throwing into a JSON route handler", async () => {
    SocketFixture.failOpen = true;
    const a = await open();
    expect(a.res.writableEnded).toBe(true);
    expect(a.res.events("error")).toHaveLength(1);
  });
  it("does not write premature headers when another view takes control during startup", async () => {
    useWindowsClock();
    const a = await open();
    let finish!: (value: ReturnType<typeof output>) => void;
    execute.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
    const res = new ResponseFixture();
    const opening = live.open({ botId: "b", session: "profile-a", owner: "admin-a", isCurrent: () => true, res: res as unknown as ServerResponse, spec: { command: "/engine" } });
    await vi.advanceTimersByTimeAsync(100);
    await a.action({ type: "take" });
    expect(res.headersSent).toBe(false); expect(res.chunks).toHaveLength(0);
    finish(output(ready)); await opening;
    expect(res.id).toBeTruthy();
    expect(res.headers["Content-Type"]).toBe("text/event-stream");
  });
  it("uses session-owned CLI environment and a loopback-only paced socket without browser flags", async () => {
    vi.stubEnv("PRIVATE_SERVER_SECRET", "secret"); vi.stubEnv("AGENT_BROWSER_CDP", "https://unrelated-browser.invalid");
    const { res, socket } = await open();
    expect(res.id).toMatch(/^[a-f0-9-]{36}$/);
    expect(res.headers).toMatchObject({ "Cache-Control": "no-store", "Content-Type": "text/event-stream" });
    expect(socket.url).toBe("ws://127.0.0.1:43210/?pacing=ack&maxFps=15");
    expect(execute).toHaveBeenCalledTimes(1);
    expect(execute.mock.calls[0]?.[1]).toEqual(["stream", "status", "--json", "--no-webmcp"]);
    expect(execute.mock.calls[0]?.[2].env).toMatchObject({ AGENT_BROWSER_SESSION: "profile-a", AGENT_BROWSER_SOCKET_DIR: "/isolated/socket" });
    expect(execute.mock.calls[0]?.[2].env).not.toHaveProperty("PRIVATE_SERVER_SECRET");
    expect(execute.mock.calls[0]?.[2].env).not.toHaveProperty("AGENT_BROWSER_CDP");
  });
  it("only enables disabled streams and launches a closed browser on the start page without navigating an existing one", async () => {
    execute.mockResolvedValueOnce(output({ enabled: false, connected: false, port: null }))
      .mockResolvedValueOnce(output({ ...ready, connected: false })).mockResolvedValueOnce(output({ launched: true }));
    await open();
    expect(execute.mock.calls.map((call) => call[1])).toEqual([
      ["stream", "status", "--json", "--no-webmcp"], ["stream", "enable", "--json", "--no-webmcp"], ["open", "https://www.google.com/", "--json", "--no-webmcp"],
    ]);
  });
  it("fails closed on missing ports and sanitizes CLI errors without ending an unwritten error response", async () => {
    execute.mockResolvedValueOnce(output({ enabled: true, connected: true, port: null }));
    await expect(open()).rejects.toThrow("valid local stream");
    expect(SocketFixture.instances).toHaveLength(0);
    execute.mockRejectedValueOnce(new Error("PASSWORD=secret CLI args"));
    const res = new ResponseFixture();
    await expect(live.open({ botId: "a", session: "s", owner: "a", isCurrent: () => true, res: res as unknown as ServerResponse, spec: { command: "/engine" } })).rejects.toThrow("browser could not complete");
    expect(res.writableEnded).toBe(false);
    expect(res.chunks).toHaveLength(0);
  });
  // "google" typed in the address bar opened https://google/; the engine
  // answered that the navigation failed, and the view then asked for a restart.
  it("reports a page that would not open as settled, without the engine's own error, and keeps the view usable", async () => {
    const { action } = await open();
    await action({ type: "take" });
    const failed = Object.assign(new Error("Command failed: agent-browser open https://google/"), {
      code: 1, stdout: JSON.stringify({ success: false, data: null, error: "Navigation failed: net::ERR_NAME_NOT_RESOLVED" }) + "\n", stderr: "",
    });
    execute.mockRejectedValueOnce(failed);
    const refused = action({ type: "navigate", url: "https://google/" });
    await expect(refused).rejects.toMatchObject({ status: 422, settled: true, message: "This page could not be opened. Check the address and try again." });
    await expect(refused).rejects.toBeInstanceOf(BrowserActionFailedError);
    // The engine answered with success:false and exit 0 too.
    execute.mockResolvedValueOnce({ stdout: JSON.stringify({ success: false, error: "element not found" }), stderr: "" });
    await expect(action({ type: "back" })).rejects.toMatchObject({ settled: true, message: "The browser could not do that. Try again." });
    execute.mockResolvedValueOnce(output({ url: "https://duckduckgo.com/?q=google" }));
    await expect(action({ type: "navigate", url: "https://duckduckgo.com/?q=google" })).resolves.toEqual({ ok: true });
  });

  it("still treats a command with no answer (killed, aborted) as interrupted, not settled", async () => {
    const { action } = await open();
    await action({ type: "take" });
    execute.mockRejectedValueOnce(Object.assign(new Error("Command failed"), { code: null, signal: "SIGTERM", stdout: "", stderr: "" }));
    const refused = action({ type: "navigate", url: "https://example.com/" });
    await expect(refused).rejects.not.toHaveProperty("settled");
    await expect(refused).rejects.toMatchObject({ status: 503 });
  });

  it("resets a daemon stuck on a failed launch so reconnecting starts a fresh session (#1383)", async () => {
    const openS = () => live.open({ botId: "a", session: "s", owner: "a", isCurrent: () => true,
      res: new ResponseFixture() as unknown as ServerResponse, spec: { command: "/engine", env: { AGENT_BROWSER_SESSION: "s" } } });
    // A daemon that kept a headed launch config fails the same way forever;
    // the failure is reported retryable and the session is discarded.
    execute.mockRejectedValueOnce(Object.assign(new Error("Command failed"), {
      stderr: "Chrome exited early (exit code: 1) without writing DevToolsActivePort\nMissing X server or $DISPLAY",
    }));
    await expect(openS()).rejects.toThrow("Reconnect to retry");
    expect(nativeClose).toHaveBeenCalledTimes(1);
    expect(nativeClose).toHaveBeenCalledWith("/engine", expect.objectContaining({ AGENT_BROWSER_SESSION: "s" }));
    // The same recognition applies when the engine answers success:false JSON.
    execute.mockResolvedValueOnce({ stdout: JSON.stringify({ success: false, error: "Chrome exited before providing DevTools URL" }), stderr: "" });
    await expect(openS()).rejects.toThrow("Reconnect to retry");
    expect(nativeClose).toHaveBeenCalledTimes(2);
    // A non-launch failure keeps the install guidance and leaves the session alone.
    execute.mockRejectedValueOnce(Object.assign(new Error("spawn /engine ENOENT"), { stderr: "" }));
    await expect(openS()).rejects.toThrow("browser engine is installed");
    expect(nativeClose).toHaveBeenCalledTimes(2);
  });
  it.each([
    "Running as root without --no-sandbox is not supported",
    "No usable sandbox!",
    "Failed to move to new namespace: Operation not permitted",
  ])("reports a container sandbox failure on the browser stream: %s", async (stderr) => {
    const res = new ResponseFixture();
    live = new BrowserLive({ runtime, inContainer: () => true });
    execute.mockRejectedValueOnce(Object.assign(new Error("Command failed"), { stderr }));
    await live.open({ botId: "a", session: "s", owner: "a", isCurrent: () => true,
      res: res as unknown as ServerResponse, spec: { command: "/engine", env: {} } });
    expect(res.events("error")).toEqual([{ code: "container_sandbox", retryable: false }]);
    expect(nativeClose).toHaveBeenCalledTimes(1);
  });

  it("reports a host sandbox failure without the container override", async () => {
    const res = new ResponseFixture();
    live = new BrowserLive({ runtime, inContainer: () => false });
    execute.mockRejectedValueOnce(Object.assign(new Error("Command failed"), { stderr: "No usable sandbox!" }));
    await live.open({ botId: "a", session: "s", owner: "a", isCurrent: () => true,
      res: res as unknown as ServerResponse, spec: { command: "/engine", env: {} } });
    expect(res.events("error")).toEqual([{ code: "chrome_sandbox", retryable: false }]);
  });

  it("gates a reconnect on the pending session reset instead of racing the stuck daemon (#1383)", async () => {
    const openS = () => live.open({ botId: "a", session: "s", owner: "a", isCurrent: () => true,
      res: new ResponseFixture() as unknown as ServerResponse, spec: { command: "/engine", env: { AGENT_BROWSER_SESSION: "s" } } });
    let finishReset!: (closed: boolean) => void;
    nativeClose.mockImplementationOnce(() => new Promise((resolve) => { finishReset = resolve; }));
    execute.mockRejectedValueOnce(Object.assign(new Error("Command failed"), { stderr: "Missing X server or $DISPLAY" }));
    await expect(openS()).rejects.toThrow("Reconnect to retry");
    expect(nativeClose).toHaveBeenCalledTimes(1);
    // While teardown is still polling, a reconnect must not issue another
    // command or start a second reset against the same daemon.
    const reconnecting = openS();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(execute).toHaveBeenCalledTimes(1);
    expect(nativeClose).toHaveBeenCalledTimes(1);
    finishReset(true);
    await reconnecting;
    expect(execute).toHaveBeenCalledTimes(2);
    expect(execute.mock.calls[1]?.[1]).toEqual(["stream", "status", "--json", "--no-webmcp"]);
    expect(nativeClose).toHaveBeenCalledTimes(1);
  });
  it("starts a fresh reset when the reconnect probe finds the daemon still stuck (#1383)", async () => {
    const openS = () => live.open({ botId: "a", session: "s", owner: "a", isCurrent: () => true,
      res: new ResponseFixture() as unknown as ServerResponse, spec: { command: "/engine", env: { AGENT_BROWSER_SESSION: "s" } } });
    let finishReset!: (closed: boolean) => void;
    nativeClose.mockImplementationOnce(() => new Promise((resolve) => { finishReset = resolve; }));
    execute.mockRejectedValueOnce(Object.assign(new Error("Command failed"), { stderr: "Missing X server or $DISPLAY" }));
    await expect(openS()).rejects.toThrow("Reconnect to retry");
    const reconnecting = openS();
    // The daemon outlived the first close; the probe fails the same way and
    // schedules another reset instead of reporting a healthy session.
    execute.mockRejectedValueOnce(Object.assign(new Error("Command failed"), { stderr: "Missing X server or $DISPLAY" }));
    nativeClose.mockResolvedValueOnce(true);
    finishReset(false);
    await expect(reconnecting).rejects.toThrow("Reconnect to retry");
    expect(nativeClose).toHaveBeenCalledTimes(2);
  });
  it("gives a headless browser it shows the standard page size, but never sizes an attached or headed one", async () => {
    const view = (env: Record<string, string>, status = ready) => {
      execute.mockReset().mockResolvedValueOnce(output(status)).mockResolvedValue(output({}));
      const res = new ResponseFixture();
      return live.open({ botId: "a", session: "s", owner: "a", isCurrent: () => true, res: res as unknown as ServerResponse,
        spec: { command: "/engine", env: { AGENT_BROWSER_SESSION: "s", ...env } } });
    };
    await view({ AGENT_BROWSER_HEADLESS: "1" }, { ...ready, connected: false });
    expect(execute.mock.calls.map((call) => call[1])).toEqual([
      ["stream", "status", "--json", "--no-webmcp"], ["open", "https://www.google.com/", "--json", "--no-webmcp"], ["set", "viewport", "1280", "720", "--json", "--no-webmcp"],
    ]);
    expect(execute.mock.calls[2]?.[2]).toMatchObject({ timeout: 5_000 });
    live.closeAll();
    await view({ AGENT_BROWSER_HEADLESS: "1" });
    expect(execute.mock.calls.map((call) => call[1].slice(0, 2))).toEqual([["stream", "status"], ["set", "viewport"]]);
    live.closeAll();
    // Already running before this view, not launched by its probe: sized at
    // its own launch, so Take control does not wait on a second sizing.
    await view({ AGENT_BROWSER_HEADLESS: "1" }, { ...ready, lifecycle: { launched: false } } as typeof ready);
    expect(execute.mock.calls.map((call) => call[1].slice(0, 2))).toEqual([["stream", "status"]]);
    live.closeAll();
    await view({ AGENT_BROWSER_HEADLESS: "1" }, { ...ready, lifecycle: { launched: true } } as typeof ready);
    expect(execute.mock.calls.map((call) => call[1].slice(0, 2))).toEqual([["stream", "status"], ["set", "viewport"]]);
    live.closeAll();
    await view({ AGENT_BROWSER_HEADLESS: "1", AGENT_BROWSER_CDP: "http://127.0.0.1:9222" });
    expect(execute.mock.calls.map((call) => call[1][0])).toEqual(["stream"]);
    live.closeAll();
    await view({});
    expect(execute.mock.calls.map((call) => call[1][0])).toEqual(["stream"]);
  });
  it("still opens the view when sizing the page fails or the session is busy again", async () => {
    execute.mockReset().mockResolvedValueOnce(output(ready))
      .mockRejectedValueOnce(Object.assign(new Error("Command failed"), { killed: true, signal: "SIGKILL", code: null }));
    const res = new ResponseFixture();
    await live.open({ botId: "a", session: "s", owner: "a", isCurrent: () => true, res: res as unknown as ServerResponse,
      spec: { command: "/engine", env: { AGENT_BROWSER_SESSION: "s", AGENT_BROWSER_HEADLESS: "1" } } });
    expect(res.id).toBeTruthy();
    expect(res.events("waiting")).toHaveLength(0);
  });
  it("opens no stream socket when the viewer closes while the page is being sized", async () => {
    let finish!: (value: ReturnType<typeof output>) => void;
    execute.mockReset().mockResolvedValueOnce(output(ready)).mockImplementationOnce(() => new Promise((resolve) => finish = resolve));
    const res = new ResponseFixture();
    const opening = live.open({ botId: "a", session: "s", owner: "a", isCurrent: () => true, res: res as unknown as ServerResponse,
      spec: { command: "/engine", env: { AGENT_BROWSER_SESSION: "s", AGENT_BROWSER_HEADLESS: "1" } } });
    const rejected = expect(opening).rejects.toThrow();
    await expect.poll(() => execute.mock.calls.length).toBe(2);
    live.closeForOwner("a");
    finish(output({}));
    await rejected;
    expect(SocketFixture.instances).toHaveLength(0);
  });
  it("only acknowledges the exact frame rendered by this bound viewer", async () => {
    const { res, socket, action } = await open();
    socket.receive(frame);
    expect(res.events("frame")).toHaveLength(1);
    expect(socket.messages).toHaveLength(0);
    await action({ type: "ack", seq: 999 });
    expect(socket.messages).toHaveLength(0);
    await action({ type: "ack", seq: 1 });
    expect(socket.messages).toEqual([{ type: "ack", seq: 1 }]);
    await expect(live.action({ viewerId: res.id, botId: "bot-a", owner: "another-admin", body: { type: "take" } })).rejects.toThrow("no longer available");
    await expect(live.action({ viewerId: res.id, botId: "other-bot", owner: "admin-a", body: { type: "take" } })).rejects.toThrow("no longer available");
  });
  it.each([1, 2])("accepts a rendered ACK for identical image bytes with frame sequence %s without timing out", async (seq) => {
    vi.useFakeTimers();
    const a = await open();
    a.socket.receive(frame); await a.action({ type: "ack", seq: 1 });
    await vi.advanceTimersByTimeAsync(15_000);
    a.socket.receive({ ...frame, seq });
    expect(a.res.events("frame").map((event) => event.seq)).toEqual([1, seq]);
    await a.action({ type: "ack", seq });
    await vi.advanceTimersByTimeAsync(30_000);
    expect(a.res.writableEnded).toBe(false); expect(a.res.destroyed).toBe(false);
    expect(a.socket.messages).toEqual([{ type: "ack", seq: 1 }, { type: "ack", seq }]);
  });
  it("writes multibyte tab titles as bytes when the viewer falls behind", async () => {
    const { socket, res } = await open();
    const write = vi.spyOn(res, "write");
    const tabs = Array.from({ length: 90 }, (_, i) => ({
      tabId: `t${i + 1}`, title: "été".repeat(160), url: "https://example.com/", active: i === 0,
    }));
    res.backpressure = true;
    socket.receive({ type: "tabs", tabs });
    expect(Buffer.isBuffer(write.mock.calls[0]?.[0])).toBe(true);
    expect(res.events("tabs").at(-1)).toEqual({ tabs });
    res.backpressure = false;
    res.emit("drain");
    socket.receive({ type: "url", url: "https://example.com/after" });
    expect(res.events("url").at(-1)).toEqual({ url: "https://example.com/after" });
  });
  it("keeps the newest frame until drain if the last rendered ACK arrives during SSE backpressure", async () => {
    vi.useFakeTimers();
    const a = await open();
    a.res.backpressure = true;
    a.socket.receive(frame);
    await a.action({ type: "ack", seq: 1 });
    a.socket.receive({ ...frame, seq: 2 });
    a.socket.receive({ ...frame, seq: 3 });
    await a.action({ type: "ack", seq: 2 }); // Not delivered, so cannot acknowledge it.
    expect(a.res.events("frame").map((event) => event.seq)).toEqual([1]);
    expect(a.socket.messages).toEqual([{ type: "ack", seq: 1 }]);
    a.res.backpressure = false; a.res.emit("drain");
    expect(a.res.events("frame").map((event) => event.seq)).toEqual([1, 3]);
    await a.action({ type: "ack", seq: 3 });
    await vi.advanceTimersByTimeAsync(30_000);
    expect(a.res.writableEnded).toBe(false); expect(a.res.destroyed).toBe(false);
    expect(a.socket.messages).toEqual([{ type: "ack", seq: 1 }, { type: "ack", seq: 3 }]);
  });
  it("requires a viewer-specific human lease and releases only its own control on disconnect", async () => {
    const a = await open(); const b = await open({ botId: "bot-b" });
    await expect(a.action({ type: "navigate", url: "https://example.com" })).rejects.toThrow("Browser control changed");
    await a.action({ type: "take" });
    await expect(b.action({ type: "take" })).rejects.toThrow("Another browser");
    b.socket.close();
    expect(held.get("profile-a")).toBe(a.res.id);
    await a.action({ type: "input_keyboard", eventType: "keyDown", key: "a", text: "a" });
    expect(nativeInput.mock.calls[0]?.[0]).toBe("http://127.0.0.1:43210/api/command");
    expect(nativeInput.mock.calls[0]?.[1]).toMatchObject({ method: "POST", redirect: "error", headers: { Origin: "http://127.0.0.1:43210" } });
    expect(JSON.parse(nativeInput.mock.calls[0]?.[1].body)).toEqual({ action: "input_keyboard", type: "keyDown", key: "a", text: "a" });
    expect(a.socket.messages).toHaveLength(0);
    a.socket.close(); expect(held.has("profile-a")).toBe(false);
    expect(execute).toHaveBeenCalledTimes(2); // No close command: logins/browser survive viewers.
  });
  it("withholds login frames/tabs/URLs from other views, advances their upstream ACK and restores the newest frame on release", async () => {
    const a = await open(); const b = await open({ botId: "bot-b" });
    await a.action({ type: "take" });
    a.socket.receive(frame); b.socket.receive(frame);
    b.socket.receive({ type: "url", url: "https://private.example/login" });
    b.socket.receive({ type: "tabs", tabs: [] });
    expect(a.res.events("frame")).toHaveLength(1);
    expect(b.res.events("frame")).toHaveLength(0);
    expect(b.res.events("tabs")).toHaveLength(0);
    expect(b.res.events("url")).toHaveLength(0);
    expect(b.socket.messages).toEqual([{ type: "ack", seq: 1 }]);
    expect(b.res.events("control").at(-1)).toEqual({ held: true, owned: false, controlling: false });
    await a.action({ type: "release" });
    expect(b.res.events("frame")).toHaveLength(1);
  });
  // M-20261127-180: the other view got the frame back on release, but no tabs
  // and no url, so its bar stayed empty while it showed the page again.
  it("sends the newest withheld tabs and url, in their order, with the frame on release", async () => {
    const a = await open(); const b = await open({ botId: "bot-b" });
    await a.action({ type: "take" });
    b.socket.receive(frame);
    b.socket.receive({ type: "tabs", tabs: [{ tabId: "t1", title: "Old", url: "https://example.com/old", active: true }] });
    b.socket.receive({ type: "url", url: "https://example.com/one" });
    b.socket.receive({ type: "url", url: "https://example.com/two" });
    expect(b.res.events("tabs")).toHaveLength(0);
    expect(b.res.events("url")).toHaveLength(0);
    await a.action({ type: "release" });
    expect(b.res.events("frame")).toHaveLength(1);
    expect(b.res.events("tabs")).toEqual([{ tabs: [{ tabId: "t1", title: "Old", url: "https://example.com/old", active: true }] }]);
    expect(b.res.events("url")).toEqual([{ url: "https://example.com/two" }]);
    const order = b.res.chunks.filter((chunk) => /^event: (tabs|url)\n/.test(chunk)).map((chunk) => chunk.split("\n", 1)[0]);
    expect(order).toEqual(["event: tabs", "event: url"]);
    await a.action({ type: "take" }); await a.action({ type: "release" });
    expect(b.res.events("url")).toHaveLength(1);
  });
  it("closes stale authenticated viewers, slow readers and viewers that never acknowledge frames", async () => {
    vi.useFakeTimers();
    let current = true;
    const stale = await open({ current: () => current });
    current = false;
    await vi.advanceTimersByTimeAsync(10_000);
    expect(stale.res.writableEnded).toBe(true);
    const slow = await open(); slow.res.backpressure = true; slow.socket.receive(frame);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(slow.res.destroyed).toBe(true);
    const noAck = await open(); noAck.socket.receive(frame);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(noAck.res.writableEnded).toBe(true);
  });
  it("caps views per profile and closes all associated viewers on profile deletion", async () => {
    const a = await open(); const b = await open({ botId: "b" });
    await expect(open({ botId: "c" })).rejects.toThrow("Too many");
    live.closeForSession("profile-a");
    expect(a.res.writableEnded).toBe(true); expect(b.res.writableEnded).toBe(true);
    await expect(a.action({ type: "take" })).rejects.toThrow("no longer available");
  });
  it("closing one bot's view does not close peers that share its profile", async () => {
    const a = await open(); const b = await open({ botId: "bot-b" });
    await b.action({ type: "take" });
    live.closeForBot("bot-a");
    expect(a.res.writableEnded).toBe(true);
    expect(b.res.writableEnded).toBe(false);
    expect(held.get("profile-a")).toBe(b.res.id);
  });
  it("sends a typed password to the page only: never logged, echoed or sent to another view", async () => {
    const secret = "hunter2-correct-horse";
    const logs = (["log", "info", "warn", "error", "debug"] as const).map((level) => vi.spyOn(console, level).mockImplementation(() => {}));
    const a = await open(); const b = await open({ botId: "bot-b" });
    await a.action({ type: "take" });
    const reply = await a.action({ type: "input_keyboard", eventType: "char", text: secret });
    expect(reply).toEqual({ ok: true });
    expect(nativeInput.mock.calls.map((call) => JSON.parse(call[1].body))).toEqual([{ action: "keyboard", subaction: "insertText", text: secret }]);
    // A failing page does not repeat it either, in its error or in a log.
    nativeInput.mockImplementationOnce(async () => Response.json({ success: false, error: `bad input ${secret}` }));
    const failure = await a.action({ type: "input_keyboard", eventType: "char", text: secret }).catch((error: Error) => error);
    expect(String(failure)).not.toContain(secret);
    for (const log of logs) expect(JSON.stringify(log.mock.calls)).not.toContain(secret);
    expect([...a.res.chunks, ...b.res.chunks].join("")).not.toContain(secret);
    expect(JSON.stringify([a.socket.messages, b.socket.messages])).not.toContain(secret);
  });
  it("hands back whichever view holds the browser when its sign-in card is answered elsewhere", async () => {
    const a = await open(); const b = await open({ botId: "bot-b" });
    await a.action({ type: "take" });
    live.handBack("profile-b");
    expect(held.get("profile-a")).toBe(a.res.id);
    live.handBack("profile-a");
    expect(held.has("profile-a")).toBe(false);
    expect(a.res.events("control").at(-1)).toEqual({ held: false, owned: false, controlling: false });
    expect(b.res.events("control").at(-1)).toEqual({ held: false, owned: false, controlling: false });
    // The view stays open: the person can take it again.
    expect(a.res.writableEnded).toBe(false);
    await a.action({ type: "take" });
    expect(held.get("profile-a")).toBe(a.res.id);
  });
  it("inserts pasted text literally and preserves modifier shortcuts via native acknowledged actions", async () => {
    const a = await open(); await a.action({ type: "take" });
    await a.action({ type: "input_keyboard", eventType: "char", text: "--cdp=secret\nhello" });
    await a.action({ type: "input_keyboard", eventType: "keyDown", key: "a", modifiers: 2 });
    await a.action({ type: "input_keyboard", eventType: "keyUp", key: "a", modifiers: 2 });
    expect(nativeInput.mock.calls.map((call) => JSON.parse(call[1].body))).toEqual([
      { action: "keyboard", subaction: "insertText", text: "--cdp=secret\nhello" }, { action: "press", key: "Control+a" },
    ]);
  });
  it.each(["Backspace", "Enter", "Tab", "Escape", "Delete", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Home", "End", "PageUp", "PageDown"])("uses an acknowledged native press for %s without a duplicate key release", async (key) => {
    const a = await open(); await a.action({ type: "take" });
    await a.action({ type: "input_keyboard", eventType: "keyDown", key, code: key });
    await a.action({ type: "input_keyboard", eventType: "keyUp", key, code: key });
    expect(nativeInput.mock.calls.map(([, options]) => JSON.parse(options.body))).toEqual([{ action: "press", key }]);
    await a.action({ type: "release" });
    expect(runtime.abandonHumanInput).not.toHaveBeenCalled();
  });
  it.each([
    { key: "a", code: "KeyA", modifiers: 2, chord: "Control+a" },
    { key: "a", code: "KeyA", modifiers: 4, chord: "Meta+a" },
    { key: "Tab", code: "Tab", modifiers: 8, chord: "Shift+Tab" },
    { key: "ArrowLeft", code: "ArrowLeft", modifiers: 3, chord: "Alt+Control+ArrowLeft" },
  ])("does not resend $chord when its modifiers change before keyUp", async ({ key, code, modifiers, chord }) => {
    const a = await open(); await a.action({ type: "take" });
    await a.action({ type: "input_keyboard", eventType: "keyDown", key, code, modifiers });
    await a.action({ type: "input_keyboard", eventType: "keyUp", key, code, modifiers: 0 });
    expect(nativeInput.mock.calls.map(([, options]) => JSON.parse(options.body))).toEqual([{ action: "press", key: chord }]);
  });
  it("preserves printable text and releases raw held keys even if modifiers change", async () => {
    const a = await open(); await a.action({ type: "take" });
    await a.action({ type: "input_keyboard", eventType: "keyDown", key: "+", code: "Equal", text: "+", modifiers: 8 });
    await a.action({ type: "input_keyboard", eventType: "keyUp", key: "=", code: "Equal", modifiers: 2 });
    await a.action({ type: "input_keyboard", eventType: "keyDown", key: "a", code: "KeyA", text: "a" });
    await a.action({ type: "input_keyboard", eventType: "keyUp", key: "a", code: "KeyA" });
    expect(nativeInput.mock.calls.map(([, options]) => JSON.parse(options.body))).toEqual([
      { action: "input_keyboard", type: "keyDown", key: "+", code: "Equal", text: "+" },
      { action: "input_keyboard", type: "keyUp", key: "=", code: "Equal" },
      { action: "input_keyboard", type: "keyDown", key: "a", code: "KeyA", text: "a" },
      { action: "input_keyboard", type: "keyUp", key: "a", code: "KeyA" },
    ]);
    await a.action({ type: "release" });
    expect(runtime.abandonHumanInput).not.toHaveBeenCalled();
  });
  it("keeps unknown raw key names literal instead of interpreting them as chords or commands", async () => {
    const a = await open(); await a.action({ type: "take" });
    await a.action({ type: "input_keyboard", eventType: "keyDown", key: "Control+a", command: "eval", script: "private" });
    expect(nativeInput.mock.calls.map(([, options]) => JSON.parse(options.body))).toEqual([
      { action: "input_keyboard", type: "keyDown", key: "Control+a" },
    ]);
  });
  it("handles repeated discrete keyDowns once each and does not mark them held", async () => {
    const a = await open(); await a.action({ type: "take" });
    await a.action({ type: "input_keyboard", eventType: "keyDown", key: "Backspace", code: "Backspace" });
    await a.action({ type: "input_keyboard", eventType: "keyDown", key: "Backspace", code: "Backspace" });
    await a.action({ type: "release" });
    expect(nativeInput.mock.calls.map(([, options]) => JSON.parse(options.body))).toEqual([
      { action: "press", key: "Backspace" }, { action: "press", key: "Backspace" },
    ]);
    expect(runtime.abandonHumanInput).not.toHaveBeenCalled();
  });
  it("clears a formerly raw held key after an acknowledged repeat becomes a shortcut", async () => {
    const a = await open(); await a.action({ type: "take" });
    await a.action({ type: "input_keyboard", eventType: "keyDown", key: "a", code: "KeyA", text: "a" });
    await a.action({ type: "input_keyboard", eventType: "keyDown", key: "a", code: "KeyA", modifiers: 2 });
    await a.action({ type: "input_keyboard", eventType: "keyUp", key: "a", code: "KeyA", modifiers: 0 });
    await a.action({ type: "release" });
    expect(nativeInput.mock.calls.map(([, options]) => JSON.parse(options.body))).toEqual([
      { action: "input_keyboard", type: "keyDown", key: "a", code: "KeyA", text: "a" }, { action: "press", key: "Control+a" },
    ]);
    expect(runtime.abandonHumanInput).not.toHaveBeenCalled();
  });
  // An idle close would end the stream under the person watching it.
  it("keeps the browser it shows from closing while the view is open, and starts its idle time when it closes", async () => {
    const closeBrowser = vi.fn(async () => true);
    runtime = new BrowserRuntime({ closeBrowser }); live = new BrowserLive({ runtime });
    const a = await open();
    await new Promise((resolve) => setTimeout(resolve, 15));
    expect(await runtime.closeIfIdle("profile-a", 10)).toBe(false);
    a.socket.close();
    expect(await runtime.closeIfIdle("profile-a", 10)).toBe(false);
    await new Promise((resolve) => setTimeout(resolve, 15));
    expect(await runtime.closeIfIdle("profile-a", 10)).toBe(true);
    expect(closeBrowser).toHaveBeenCalledWith("profile-a", expect.objectContaining({ command: "/trusted/agent-browser" }));
  });
  it("waits out an idle close in progress before starting a view", async () => {
    let finish!: (closed: boolean) => void;
    runtime = new BrowserRuntime({ closeBrowser: () => new Promise<boolean>((resolve) => { finish = resolve; }) }); live = new BrowserLive({ runtime });
    const first = await open();
    first.socket.close();
    await new Promise((resolve) => setTimeout(resolve, 15));
    const closing = runtime.closeIfIdle("profile-a", 10);
    execute.mockClear();
    const opening = open();
    await new Promise((resolve) => setTimeout(resolve, 15));
    expect(execute).not.toHaveBeenCalled();
    finish(true);
    expect(await closing).toBe(true);
    await opening;
    expect(execute.mock.calls[0]![1]).toEqual(["stream", "status", "--json", "--no-webmcp"]);
  });
  it("still requires restart when a held modifier has not been released after a chord", async () => {
    runtime = new BrowserRuntime(); live = new BrowserLive({ runtime });
    const a = await open(); await a.action({ type: "take" });
    await a.action({ type: "input_keyboard", eventType: "keyDown", key: "Shift", code: "ShiftLeft", modifiers: 8 });
    await a.action({ type: "input_keyboard", eventType: "keyDown", key: "Tab", code: "Tab", modifiers: 8 });
    await a.action({ type: "input_keyboard", eventType: "keyUp", key: "Tab", code: "Tab", modifiers: 8 });
    await a.action({ type: "release" });
    await expect(runtime.withAgentAction("profile-a", async () => true)).rejects.toThrow("Restart");
  });
  it("keeps uncertain discrete key presses behind the existing restart barrier and hides raw failures", async () => {
    runtime = new BrowserRuntime(); live = new BrowserLive({ runtime, watchDialogs: async () => undefined });
    const a = await open(); await a.action({ type: "take" });
    nativeInput.mockImplementationOnce(async () => Response.json({ success: false, error: "password=private" }));
    await expect(a.action({ type: "input_keyboard", eventType: "keyDown", key: "Enter" })).rejects.toThrow("could not confirm this input");
    expect(JSON.parse(nativeInput.mock.calls[0]![1].body)).toEqual({ action: "press", key: "Enter" });
    await a.action({ type: "release" });
    await expect(runtime.withAgentAction("profile-a", async () => true)).rejects.toThrow("Restart");
  });
  it("points an interrupted browser at Restart browser…, never at a take-control button", async () => {
    runtime = new BrowserRuntime(); live = new BrowserLive({ runtime });
    const a = await open(); await a.action({ type: "take" });
    nativeInput.mockImplementationOnce(async () => Response.json({ success: false }));
    await expect(a.action({ type: "input_keyboard", eventType: "keyDown", key: "Enter" })).rejects.toThrow("could not confirm this input");
    await expect(a.action({ type: "back" })).rejects.toThrow("Choose Restart browser… in the browser menu");
    await a.action({ type: "release" });
    await expect(a.action({ type: "take" })).rejects.toThrow("Choose Restart browser… in the browser menu");
  });
  it("tells the panel when a take had to wait for a bot command", async () => {
    runtime = new BrowserRuntime(); live = new BrowserLive({ runtime });
    const a = await open();
    expect(await a.action({ type: "take" })).toEqual({ ok: true, waited: false });
    await a.action({ type: "release" });
    // A frame, not a bot command, held the browser: the person's input stands.
    let finish!: () => void;
    const frame = runtime.previewFrame("profile-a", () => new Promise<boolean>((resolve) => { finish = () => resolve(true); }));
    const discarded = expect(frame).rejects.toThrow("paused");
    const taking = a.action({ type: "take" });
    finish(); await discarded;
    expect(await taking).toEqual({ ok: true, waited: false });
    await a.action({ type: "release" });
    // The runtime decides when a bot command was in the engine (browser-runtime.test.ts).
    vi.spyOn(runtime, "take").mockResolvedValueOnce(true);
    expect(await a.action({ type: "take" })).toEqual({ ok: true, waited: true });
  });
  it("releases Shift-only printable keys even when keyUp contains no text", async () => {
    const a = await open(); await a.action({ type: "take" });
    await a.action({ type: "input_keyboard", eventType: "keyDown", key: "A", code: "KeyA", text: "A", modifiers: 8 });
    await a.action({ type: "input_keyboard", eventType: "keyUp", key: "A", code: "KeyA", modifiers: 8 });
    expect(nativeInput.mock.calls.map(([, options]) => JSON.parse(options.body))).toEqual([
      { action: "input_keyboard", type: "keyDown", key: "A", code: "KeyA", text: "A" },
      { action: "input_keyboard", type: "keyUp", key: "A", code: "KeyA" },
    ]);
  });
  it("#5021: mouse moves and wheel scrolls return without waiting for the daemon", async () => {
    const a = await open(); await a.action({ type: "take" });
    let finish!: (value: Response) => void;
    nativeInput.mockImplementationOnce(() => new Promise<Response>((resolve) => { finish = resolve; }));
    const started = Date.now();
    await a.action({ type: "input_mouse", eventType: "mouseMoved", x: 40, y: 50, button: "none" });
    expect(Date.now() - started).toBeLessThan(200);
    expect(nativeInput).toHaveBeenCalled();
    finish(Response.json({ success: true }));
    nativeInput.mockImplementationOnce(() => new Promise<Response>(() => {}));
    await a.action({ type: "input_mouse", eventType: "mouseWheel", x: 40, y: 50, button: "none", deltaX: 0, deltaY: 120 });
  });
  it.each(["release", "disconnect"])("requires restart if %s leaves a native key or button held", async (ending) => {
    runtime = new BrowserRuntime(); live = new BrowserLive({ runtime });
    const a = await open(); await a.action({ type: "take" });
    await a.action({ type: "input_keyboard", eventType: "keyDown", key: "Shift", code: "ShiftLeft", modifiers: 8 });
    await a.action({ type: "input_mouse", eventType: "mousePressed", x: 12, y: 20, button: "left" });
    if (ending === "release") await a.action({ type: "release" }); else a.socket.close();
    await expect(runtime.withAgentAction("profile-a", async () => true)).rejects.toThrow("Restart");
    const b = ending === "release" ? a : await open();
    await b.action({ type: "restart" });
    await expect(runtime.withAgentAction("profile-a", async () => true)).resolves.toBe(true);
  });
  it("hands back normally after matching key and mouse releases are confirmed", async () => {
    runtime = new BrowserRuntime(); live = new BrowserLive({ runtime });
    const a = await open(); await a.action({ type: "take" });
    await a.action({ type: "input_keyboard", eventType: "keyDown", key: "Shift", code: "ShiftLeft", modifiers: 8 });
    await a.action({ type: "input_mouse", eventType: "mousePressed", x: 12, y: 20, button: "left" });
    await a.action({ type: "input_keyboard", eventType: "keyUp", key: "Shift", code: "ShiftLeft", modifiers: 0 });
    await a.action({ type: "input_mouse", eventType: "mouseReleased", x: 12, y: 20, button: "left" });
    await a.action({ type: "release" });
    await expect(runtime.withAgentAction("profile-a", async () => true)).resolves.toBe(true);
  });
  it.each(["release", "disconnect"].flatMap((ending) => [
    { ending, name: "pasted text", body: { type: "input_keyboard", eventType: "char", text: "private" } },
    { ending, name: "discrete press", body: { type: "input_keyboard", eventType: "keyDown", key: "Enter" } },
  ]))("does not admit bot work on $ending until native $name is confirmed", async ({ ending, body }) => {
    runtime = new BrowserRuntime(); live = new BrowserLive({ runtime });
    const a = await open(); await a.action({ type: "take" });
    let finish!: (value: Response) => void;
    nativeInput.mockImplementationOnce(() => new Promise<Response>((resolve) => { finish = resolve; }));
    const input = a.action(body);
    await vi.waitFor(() => expect(nativeInput).toHaveBeenCalled());
    if (ending === "release") await a.action({ type: "release" }); else a.socket.close();
    await expect(runtime.withAgentAction("profile-a", async () => true)).rejects.toThrow("paused");
    finish(Response.json({ success: true })); await input;
    await expect(runtime.withAgentAction("profile-a", async () => true)).resolves.toBe(true);
  });
  it("restarts only through exclusive recovery and closes all views after native close succeeds", async () => {
    runtime = new BrowserRuntime(); live = new BrowserLive({ runtime });
    const a = await open(); const b = await open({ botId: "bot-b" });
    nativeClose.mockImplementationOnce(async (file, env) => {
      expect(file).toBe("/trusted/agent-browser");
      expect(env.AGENT_BROWSER_SESSION).toBe("profile-a");
      a.socket.close(); b.socket.close();
      await expect(runtime.withAgentAction("profile-a", async () => true)).rejects.toThrow();
      return true;
    });
    await a.action({ type: "restart" });
    expect(a.res.writableEnded).toBe(true); expect(b.res.writableEnded).toBe(true);
    await expect(runtime.withAgentAction("profile-a", async () => true)).resolves.toBe(true);
  });
  it("does not clear uncertain input or other owners when native restart fails", async () => {
    runtime = new BrowserRuntime(); live = new BrowserLive({ runtime });
    const a = await open(); const b = await open({ botId: "bot-b" });
    await a.action({ type: "take" });
    await expect(b.action({ type: "restart" })).rejects.toThrow("could not restart");
    nativeClose.mockResolvedValueOnce(false);
    await expect(a.action({ type: "restart" })).rejects.toThrow("could not restart");
    expect(runtime.heldBy("profile-a")).toBe(a.res.id);
    expect(runtime.canControl("profile-a", a.res.id)).toBe(false);
    await expect(runtime.withAgentAction("profile-a", async () => true)).rejects.toThrow();
    await a.action({ type: "restart" });
    await expect(runtime.withAgentAction("profile-a", async () => true)).resolves.toBe(true);
  });
});

describe("opening a view while the bot holds the browser", () => {
  const busy = () => Object.assign(new Error("Command failed: agent-browser stream status --json --no-webmcp"), { killed: true, signal: "SIGKILL", code: null });
  const start = () => {
    const res = new ResponseFixture();
    const opening = live.open({ botId: "bot-a", session: "profile-a", owner: "admin-a", isCurrent: () => true, res: res as unknown as ServerResponse,
      spec: { command: "/engine", env: { AGENT_BROWSER_SESSION: "profile-a" } } });
    return { res, opening };
  };
  const types = (res: ResponseFixture) => res.chunks.map((chunk) => chunk.slice("event: ".length, chunk.indexOf("\n")));

  it("allows more time for the status read on a busy Windows computer", async () => {
    const sample = useWindowsClock();
    sample.mockReturnValueOnce([{ model: "", speed: 1, times: { user: 0, sys: 0, nice: 0, irq: 0, idle: 0 } }])
      .mockReturnValue([{ model: "", speed: 1, times: { user: 100, sys: 0, nice: 0, irq: 0, idle: 0 } }]);
    const { opening } = start();
    await vi.advanceTimersByTimeAsync(99);
    expect(execute).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(execute).toHaveBeenCalledTimes(1);
    expect(execute.mock.calls[0]?.[2].timeout).toBeGreaterThan(10_000);
    await opening;
  });

  it.each(["before", "during"])("rejects when the viewer leaves %s the Windows CPU sample", async (when) => {
    useWindowsClock();
    const { res, opening } = start();
    const rejected = vi.fn();
    void opening.catch(rejected);
    if (when === "during") {
      await vi.advanceTimersByTimeAsync(50);
      expect(vi.getTimerCount()).toBe(1);
    }
    res.destroy();
    await vi.advanceTimersByTimeAsync(0);
    expect(vi.getTimerCount()).toBe(0);
    expect(rejected).toHaveBeenCalledOnce();
    expect(execute).not.toHaveBeenCalled();
  });

  it("waits in an open event stream and connects as soon as the browser answers", async () => {
    const sample = useWindowsClock();
    execute.mockRejectedValueOnce(busy()).mockRejectedValueOnce(busy()).mockResolvedValue(output(ready));
    const { res, opening } = start();
    await vi.advanceTimersByTimeAsync(100);
    expect(res.headers["Content-Type"]).toBe("text/event-stream");
    expect(res.events("waiting")).toEqual([{ reason: "busy" }]);
    await vi.advanceTimersByTimeAsync(1_100);
    expect(res.events("waiting")).toHaveLength(2);
    expect(res.events("ready")).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(2_100);
    await opening;
    expect(res.id).toBeTruthy();
    // Nothing but the keep-alive and waiting reaches the view before it is ready.
    expect(types(res).slice(0, 4)).toEqual(["heartbeat", "waiting", "waiting", "ready"]);
    expect(execute).toHaveBeenCalledTimes(3);
    expect(sample).toHaveBeenCalledTimes(6);
    expect(execute.mock.calls[0]?.[2]).toMatchObject({ timeout: 10_000, killSignal: "SIGKILL" });
  });

  it("keeps the stream alive with a heartbeat while the bot holds the browser", async () => {
    // A proxy that cuts a silent connection would end the view before the
    // browser ever answers, so the wait has to send something of its own.
    useWindowsClock();
    execute.mockRejectedValue(busy());
    const { res, opening } = start();
    const settled = opening.then(() => "resolved", () => "rejected");
    await vi.advanceTimersByTimeAsync(10_000);
    expect(res.events("heartbeat").length).toBeGreaterThan(0);
    // Once the viewer is gone the beats stop with it.
    res.destroy();
    const sent = res.events("heartbeat").length;
    await vi.advanceTimersByTimeAsync(60_000);
    await settled;
    expect(res.events("heartbeat")).toHaveLength(sent);
  });

  it("does not show a peer's control changes before it is ready", async () => {
    useWindowsClock();
    const a = await open();
    execute.mockRejectedValueOnce(busy()).mockResolvedValue(output(ready));
    const { res, opening } = start();
    await vi.advanceTimersByTimeAsync(100);
    await a.action({ type: "take" });
    expect(res.events("control")).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(1_100);
    await opening;
    expect(res.events("control").at(-1)).toMatchObject({ held: true, owned: false });
  });

  it("stops waiting, and stops asking the browser, when the viewer leaves", async () => {
    useWindowsClock();
    execute.mockRejectedValue(busy());
    const { res, opening } = start();
    const settled = opening.then(() => "resolved", () => "rejected");
    await vi.advanceTimersByTimeAsync(100);
    expect(res.events("waiting")).toHaveLength(1);
    res.destroy();
    await vi.advanceTimersByTimeAsync(60_000);
    await settled;
    expect(execute).toHaveBeenCalledTimes(1);
    expect(execute.mock.calls[0]?.[2].signal.aborted).toBe(true);
    expect(SocketFixture.instances).toHaveLength(0);
  });

  it("gives up after a bounded wait with a reason, not an install hint and no automatic retry", async () => {
    useWindowsClock();
    execute.mockRejectedValue(busy());
    const { res, opening } = start();
    await vi.advanceTimersByTimeAsync(11 * 60_000);
    await opening;
    expect(res.events("error")).toEqual([{ retryable: false, message: "The bot is still using this browser. Reconnect when it has finished." }]);
    expect(res.writableEnded).toBe(true);
    const delays = execute.mock.calls.length;
    await vi.advanceTimersByTimeAsync(60_000);
    expect(execute).toHaveBeenCalledTimes(delays);
  });

  it("reports a busy browser to a person's action without blaming the installation", async () => {
    const a = await open();
    await a.action({ type: "take" });
    execute.mockRejectedValueOnce(busy());
    await expect(a.action({ type: "reload" })).rejects.toThrow(/busy with another action/);
    execute.mockRejectedValueOnce(Object.assign(new Error("spawn /engine ENOENT"), { code: "ENOENT" }));
    await expect(a.action({ type: "reload" })).rejects.toThrow(/browser engine is installed/);
  });
});

describe("the Computer tab's watch-only preview", () => {
  const openPreview = async (owner = "admin-a") => {
    const res = new ResponseFixture();
    await live.open({ botId: "bot-a", session: "profile-a", owner, isCurrent: () => true, res: res as unknown as ServerResponse, preview: true,
      spec: { command: "/trusted/agent-browser", env: { AGENT_BROWSER_SESSION: "profile-a", AGENT_BROWSER_HEADLESS: "1" } } });
    return { res, socket: SocketFixture.instances.at(-1), action: (body: unknown, as = owner) => live.action({ viewerId: res.id, botId: "bot-a", owner: as, body }) };
  };

  it("never launches a closed browser: it says offline and ends the stream", async () => {
    execute.mockResolvedValueOnce(output({ ...ready, connected: false }));
    const { res, socket } = await openPreview();
    expect(execute.mock.calls.map((call) => call[1])).toEqual([["stream", "status", "--json", "--no-webmcp"]]);
    expect(res.events("offline")).toHaveLength(1);
    expect(res.events("ready")).toHaveLength(0);
    expect(res.writableEnded).toBe(true);
    expect(socket).toBeUndefined();
  });

  it("watches a running browser at a lower rate, without sizing its page", async () => {
    const { res, socket } = await openPreview();
    expect(socket!.url).toBe("ws://127.0.0.1:43210/?pacing=ack&maxFps=5");
    expect(execute.mock.calls.map((call) => call[1])).toEqual([["stream", "status", "--json", "--no-webmcp"]]);
    socket!.receive(frame);
    expect(res.events("frame")).toHaveLength(1);
  });

  it("only acknowledges frames: taking control, input and navigation are refused", async () => {
    const { socket, action } = await openPreview();
    socket!.receive(frame);
    await action({ type: "ack", seq: 1 });
    expect(socket!.messages).toEqual([{ type: "ack", seq: 1 }]);
    await expect(action({ type: "take" })).rejects.toMatchObject({ status: 403 });
    await expect(action({ type: "navigate", url: "https://example.test/" })).rejects.toMatchObject({ status: 403 });
    await expect(action({ type: "input_mouse", eventType: "mousePressed", x: 1, y: 1 })).rejects.toMatchObject({ status: 403 });
    expect(held.size).toBe(0);
  });

  it("is bound to its owner: another person cannot use its viewer id", async () => {
    const { action } = await openPreview();
    await expect(action({ type: "ack", seq: 1 }, "another-admin")).rejects.toThrow("no longer available");
  });
});

it("shares the live browser heartbeat until the last viewer leaves", async () => {
  vi.useFakeTimers();
  const first = await open({ owner: "north" });
  const timers = vi.getTimerCount();
  const second = await open({ owner: "south" });
  expect(vi.getTimerCount()).toBe(timers);
  await vi.advanceTimersByTimeAsync(10_000);
  expect(first.res.events("heartbeat")).toHaveLength(1);
  live.closeForOwner("north");
  await vi.advanceTimersByTimeAsync(10_000);
  expect(first.res.events("heartbeat")).toHaveLength(1);
  expect(second.res.events("heartbeat")).toHaveLength(2);
  live.closeAll();
  expect(vi.getTimerCount()).toBe(0);
});

it.each(["auto", "never"])("checkpoints panel submissions only for saved browsers (%s)", async (mode) => {
  vi.useFakeTimers();
  running.mockReset().mockResolvedValue({});
  const a = await open({ env: { AGENT_BROWSER_RESTORE_SAVE: mode, AGENT_BROWSER_ENCRYPTION_KEY: "fixture" } });
  await a.action({ type: "take" });
  await a.action({ type: "input_keyboard", eventType: "keyDown", key: "Enter" });
  await a.action({ type: "release" });
  await vi.advanceTimersByTimeAsync(3000);
  expect(running).toHaveBeenCalledTimes(mode === "auto" ? 1 : 0);
  if (mode === "auto") expect(running.mock.calls[0]?.[2]).toEqual(["state", "save", expect.stringMatching(/-profile-a\.json$/)]);
});
