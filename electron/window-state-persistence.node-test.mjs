import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { installWindowStatePersistence, readWindowState } from "./window-state-persistence.mjs";

test("window state reaches current account pages once and flushes on close", (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "window-state-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const app = { getPath: () => dir };
  const bounds = { x: 10, y: 20, width: 900, height: 720 };
  const page = () => ({
    sent: [],
    isDestroyed: () => false,
    send(...args) { this.sent.push(args); },
  });
  const win = Object.assign(new EventEmitter(), {
    webContents: page(),
    isDestroyed: () => false,
    getNormalBounds: () => bounds,
    isMaximized: () => true,
    isFullScreen: () => true,
  });
  const pages = [win.webContents];
  installWindowStatePersistence(win, { app, slog: assert.fail, accountPages: () => pages });
  const extra = page();
  pages.push(extra);
  win.emit("maximize");
  win.emit("enter-full-screen");
  assert.equal(readWindowState(app), null);
  win.emit("close");
  assert.deepEqual(readWindowState(app), { bounds, maximized: true });
  for (const target of pages) {
    assert.deepEqual(target.sent, [
      ["window:maximized-changed", true],
      ["window:fullscreen-changed", true],
    ]);
  }
});
