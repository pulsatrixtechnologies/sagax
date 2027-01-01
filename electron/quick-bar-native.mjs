import { createReadChannel } from "./quick-bar-read-channel.mjs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { quickBarPermissions } from "./quick-bar-permission.mjs";
import { capturePermission, captureThumbnailSize, pickCaptureSource } from "./screen-capture-hotkey.mjs";

const require = createRequire(import.meta.url);
const valid = p => Number.isFinite(p?.x) && Number.isFinite(p?.y);
// What the tag over an outline shows: the app's name, its icon (a small PNG) and the element's title, one line.
const ICON_MAX = 64 * 1024;
const TITLE_MAX = 200;
function validIcon(icon) {
  return typeof icon === "string" && icon.length <= ICON_MAX && /^[A-Za-z0-9+/]+={0,2}$/.test(icon);
}
const oneLine = value => typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, TITLE_MAX) : "";
function about({ app, icon, title, window }) {
  const found = { app };
  if (validIcon(icon)) found.icon = icon;
  const line = oneLine(title);
  if (line) found.title = line;
  const named = oneLine(window);
  if (named) found.window = named;
  return found;
}

function cropRect(start, end, display, size) {
  const { x, y } = display.bounds;
  const { width, height } = display.size;
  const left = Math.min(start.x, end.x) - x;
  const top = Math.min(start.y, end.y) - y;
  const w = Math.abs(start.x - end.x);
  const h = Math.abs(start.y - end.y);
  if (w < 4 || h < 4 || left < 0 || top < 0 || left + w > width || top + h > height) return null;
  // Round inward so no neighboring pixel is included.
  const px = Math.ceil(left * size.width / width);
  const py = Math.ceil(top * size.height / height);
  const pw = Math.floor((left + w) * size.width / width) - px;
  const ph = Math.floor((top + h) * size.height / height) - py;
  return pw > 0 && ph > 0 ? { x: px, y: py, width: pw, height: ph } : null;
}

// Main only. Call beginPick from the person's pick action. isCurrent must
// identify the original private conversation AND pick, even across navigation.
export function createQuickBarReader({
  platform = process.platform, version = process.getSystemVersion?.(),
  // The native reader is built at packaging time (build:speech runs
  // electron/build-quick-bar.mjs) and listed in electron-builder.yml, so a
  // source checkout does not hold it: it loads only when a pick starts, by a
  // path, and a missing build leaves picking off (beginPick answers null).
  load = () => require(fileURLToPath(new URL("./resources/quick-bar.node", import.meta.url))),
  createChannel = createReadChannel, screen, desktopCapturer, systemPreferences,
}) {
  const permissions = quickBarPermissions(platform, version);
  if (!permissions.length) return null;
  let active;
  function beginPick(isCurrent, onSecure = () => {}) {
    active?.close();
    if (!isCurrent()) return null;
    let native;
    try {
      native = load();
    } catch {
      return null;
    }
    const channel = createChannel();
    function allowed() {
      if (active !== session) return false;
      if (!isCurrent()) {
        session.close();
        return false;
      }
      // A safe drag origin cannot establish that the rest of a crop is safe.
      if (native.secure()) {
        onSecure();
        return false;
      }
      return native.trusted();
    }
    async function read(mode, p) {
      if (!valid(p) || !allowed()) return null;
      const raw = await channel.read(mode, p.x, p.y);
      if (!allowed() || !raw) return null;
      const result = JSON.parse(raw);
      if (!result) return null;
      if (mode === "hover") return { role: result.role, frame: result.frame };
      if (mode === "source") return typeof result.app === "string" ? about(result) : null;
      if (!validIcon(result.icon)) delete result.icon;
      const named = oneLine(result.window);
      if (named) result.window = named;
      else delete result.window;
      if (mode === "selection" && !result.text) return null;
      return result;
    }
    async function startRegion(p) {
      const start = { x: p?.x, y: p?.y };
      const app = (await read("source", start))?.app;
      if (!app) return null;
      const display = screen.getDisplayNearestPoint(start);
      let used = false;
      return async function finishRegion(point) {
        if (used) return null;
        used = true;
        const end = { x: point?.x, y: point?.y };
        if (!valid(end) || !allowed() || !cropRect(start, end, display, display.size)) return null;
        const status = () => systemPreferences.getMediaAccessStatus("screen");
        if (capturePermission(platform, status) === "denied") return null;
        try {
          const sources = await desktopCapturer.getSources({
            types: ["screen"], thumbnailSize: captureThumbnailSize(display),
          });
          if (!allowed() || status() !== "granted") return null;
          const source = pickCaptureSource(sources, display.id);
          if (source?.display_id !== String(display.id) || source.thumbnail.isEmpty()) return null;
          const rect = cropRect(start, end, display, source.thumbnail.getSize());
          if (!rect) return null;
          const png = source.thumbnail.crop(rect).toPNG();
          return png.length && allowed() ? { app, png } : null;
        } catch {
          return null;
        }
      };
    }
    const session = {
      hover: point => read("hover", point),
      // The tag above the outline: the app's name and icon and the element's title, the read a drag makes first.
      source: point => read("source", point),
      element: point => read("element", point),
      selection: () => read("selection", { x: 0, y: 0 }),
      startRegion,
      close() {
        if (active !== session) return;
        active = null;
        channel.close();
      },
    };
    active = session;
    return session;
  }
  return { permissions, beginPick };
}
