import { capturePermission, captureThumbnailSize, pickCaptureSource } from "./screen-capture-hotkey.mjs";

/** The bots' screenshot chord: one picture of the screen under the pointer,
 * handed to the main page (moved out of main.mjs). */
export function createScreenCaptureToBot({ getWindow, getPage, screen, desktopCapturer, systemPreferences, platform, slog }) {
  return async function captureScreenToBot() {
    const win = getWindow();
    if (!win) return;
    let png = null;
    // macOS hands back the wallpaper alone when Screen Recording is refused: say so instead
    const refused = capturePermission(platform, () => systemPreferences.getMediaAccessStatus("screen")) === "denied";
    if (!refused) {
      try {
        const display = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
        const sources = await desktopCapturer.getSources({ types: ["screen"], thumbnailSize: captureThumbnailSize(display) });
        const image = pickCaptureSource(sources, display.id)?.thumbnail;
        if (image && !image.isEmpty()) png = image.toPNG();
      } catch (error) {
        slog(`capture hotkey: the screen could not be captured (${error?.name ?? "error"})`);
      }
    }
    if (win.isDestroyed()) return;
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
    (getPage() ?? win.webContents).send("desktop:screen-capture", png
      ? { png: png.toString("base64") }
      : { error: refused ? "permission" : "unavailable", platform });
  };
}

/** Keep window titles in the native menu. Only the selected PNG crosses IPC. */
export async function pickWindowCapture({ desktopCapturer, Menu, BrowserWindow, screen, platform, systemPreferences }) {
  const unavailable = { error: "unavailable", platform: platform === "linux" ? "other" : platform };
  if (capturePermission(platform, () => systemPreferences.getMediaAccessStatus("screen")) === "denied") {
    return { error: "permission", platform };
  }
  try {
    const own = new Set(BrowserWindow.getAllWindows().map(win => win.getMediaSourceId()));
    const sources = await desktopCapturer.getSources({ types: ["window"], thumbnailSize: { width: 0, height: 0 } });
    const choices = sources.filter(source => source.id.startsWith("window:") && source.name && !own.has(source.id));
    if (!choices.length) return unavailable;
    const selected = await new Promise(resolve => {
      const menu = Menu.buildFromTemplate(choices.map(source => ({
        label: source.name.replaceAll("&", "&&"),
        click: () => resolve(source),
      })));
      menu.popup({ callback: () => setImmediate(() => resolve(null)) });
    });
    if (!selected) return null;

    // Refresh after the pick. Never substitute another window if this one closed.
    const display = screen.getAllDisplays().find(d => String(d.id) === selected.display_id);
    const windows = await desktopCapturer.getSources({
      types: ["window"], thumbnailSize: captureThumbnailSize(display ?? screen.getPrimaryDisplay()),
    });
    const image = windows.find(source => source.id === selected.id)?.thumbnail;
    return image && !image.isEmpty() ? { png: image.toPNG().toString("base64") } : unavailable;
  } catch {
    return unavailable;
  }
}
