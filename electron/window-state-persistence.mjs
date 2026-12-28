import fs from "node:fs";
import path from "node:path";
import { attachFullscreenPush } from "./window-fullscreen.mjs";
import { parseWindowState } from "./window-state.cjs";

function windowStateFile(app) {
  return path.join(app.getPath("userData"), "window-state.json");
}

export function readWindowState(app) {
  try {
    return parseWindowState(fs.readFileSync(windowStateFile(app), "utf8"));
  } catch {
    return null;
  }
}

function writeWindowState(win, app, slog) {
  if (!win || win.isDestroyed()) return;
  const file = windowStateFile(app);
  const temporary = `${file}.${process.pid}.tmp`;
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(
      temporary,
      JSON.stringify({ bounds: win.getNormalBounds(), maximized: win.isMaximized() }),
      { mode: 0o600 },
    );
    fs.renameSync(temporary, file);
  } catch (error) {
    try {
      fs.rmSync(temporary, { force: true });
    } catch {}
    slog(`window state save failed: ${error?.message ?? error}`);
  }
}

export function installWindowStatePersistence(win, { app, slog, accountPages }) {
  let timer = null;
  const flush = () => {
    if (timer) clearTimeout(timer);
    timer = null;
    writeWindowState(win, app, slog);
  };
  const schedule = () => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(flush, 250);
    timer.unref?.();
  };
  win.on("resize", schedule);
  win.on("move", schedule);
  // The renderer's caption buttons track the native maximize state (the
  // restore/maximize glyph flips); a lost push just leaves a stale glyph
  // until the next toggle, so a send failure is not fatal.
  const contentsFor = () => {
    const pages = accountPages();
    return [...new Set([win.webContents, ...pages])];
  };
  const pushMaximized = () => {
    try {
      if (win.isDestroyed()) return;
      // every account's page draws the caption buttons, the hidden ones too
      for (const page of contentsFor()) {
        if (page && !page.isDestroyed()) page.send("window:maximized-changed", win.isMaximized());
      }
    } catch {}
  };
  win.on("maximize", pushMaximized);
  win.on("unmaximize", pushMaximized);
  win.on("maximize", schedule);
  win.on("unmaximize", schedule);
  // OS fullscreen label (#2043): every account page of this window hears it.
  attachFullscreenPush(win, contentsFor);
  win.on("close", flush);
}
