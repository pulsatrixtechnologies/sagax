import { EventEmitter } from "node:events";
import { expect, test, vi } from "vitest";

import { createPointing } from "./quick-bar-point.mjs";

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
