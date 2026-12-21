import { EventEmitter } from "node:events";
import { expect, it, test, vi } from "vitest";
import { createPointing } from "./quick-bar-point.mjs";


it("replays a microphone refusal on reload before the pointing input appears and forwards its action", () => {
  const ipcMain = new EventEmitter();
  const source = { mainFrame: {}, send: vi.fn(), isDestroyed: () => false };
  const layer = Object.assign(new EventEmitter(), { mainFrame: {}, send: vi.fn(), setWindowOpenHandler() {} });
  const bounds = { x: 0, y: 0, width: 900, height: 600 };
  class Window extends EventEmitter {
    static fromWebContents() { return { hide() {}, getBounds: () => bounds, isDestroyed: () => false }; }
    webContents = layer;
    getBounds() { return bounds; }
    isDestroyed() { return false; }
    setAlwaysOnTop() {}
    setVisibleOnAllWorkspaces() {}
    async loadURL() {}
  }
  const start = createPointing({
    platform: "darwin", BrowserWindow: Window, ipcMain, page: () => source,
    screen: { getCursorScreenPoint: () => ({ x: 10, y: 10 }), getDisplayNearestPoint: () => ({ bounds }) },
    url: () => "app://bar", session: () => null, sessions: () => ({ userAction: () => ({}) }),
  });
  const emit = (channel, sender, data) => ipcMain.emit(channel, { sender, senderFrame: sender.mainFrame }, data);
  const voice = { error: "Microphone denied", actions: ["microphone"] };
  vi.useFakeTimers();
  try {
    emit("quick:snapshot", source, { selected: "a", voice });
    start(new EventEmitter());
    layer.emit("did-finish-load");
    layer.send.mockClear();
    layer.emit("did-finish-load");
    expect(layer.send).toHaveBeenCalledWith("quick:view", expect.objectContaining({ voice }));
    const action = { kind: "voiceHelp", action: "microphone", botId: "a" };
    emit("quick:input", layer, action);
    expect(source.send).toHaveBeenCalledWith("quick:action", action);
  } finally {
    vi.useRealTimers();
  }
});

test("each capture brings the pointing overlay back above the target window", () => {
  const panel = { hide: vi.fn(), isDestroyed: () => false, show: vi.fn(), focus: vi.fn() };
  const source = { isDestroyed: () => false, send: vi.fn() };
  const contents = Object.assign(new EventEmitter(), { setWindowOpenHandler: vi.fn() });
  let front;
  class Overlay extends EventEmitter {
    static fromWebContents() { return panel; }
    webContents = contents;
    setAlwaysOnTop() {}
    setVisibleOnAllWorkspaces() {}
    async loadURL() {}
    isDestroyed() { return false; }
    destroy() {}
    moveTop() { front = this; }
    show() { front = this; }
    focus() { front = this; }
  }
  const ipcMain = new EventEmitter();
  let capture;
  let close;
  const start = createPointing({
    platform: "darwin", BrowserWindow: Overlay, ipcMain, page: () => source,
    screen: { getCursorScreenPoint: () => ({ x: 1, y: 2 }), getDisplayNearestPoint: () => ({ id: 1 }) },
    session: () => null, url: () => "about:blank",
    sessions({ onPick, onClose }) {
      capture = onPick;
      close = onClose;
      return { userAction: () => ({}) };
    },
  });
  start(new EventEmitter());
  try {
    for (const title of ["First", "Second"]) {
      front = "target";
      capture({}, { kind: "element", title });
      expect.soft(front).toBeInstanceOf(Overlay);
    }
  } finally {
    close("cancelled");
  }
});
