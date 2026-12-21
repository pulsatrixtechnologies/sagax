import { EventEmitter } from "node:events";
import { expect, it, vi } from "vitest";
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
