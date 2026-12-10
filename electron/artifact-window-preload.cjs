// Preload for an artifact or page window (electron/artifact-window.mjs).
// Sandboxed and context-isolated: the page sees only this narrow surface to
// read and toggle always-on-top for its own window (#2046), OS fullscreen
// for its own BrowserWindow (#2043), and fit-to-content for a page window
// (#2051). It holds no token and reaches no file, no network and no other
// window. Main answers only for the BrowserWindow that loaded this preload.
// On macOS a page window also lists and uninstalls the apps installed on this
// computer (#6602): a deleted app's window offers to remove its entry; the
// same local-only channels as the main page (electron/app-launchers.mjs).
// A page window draws its window's chrome as the main window's page does
// (M-20261207-027): main says so with PAGE_WINDOW_ARG (artifact-window.mjs),
// and only then the page gets the platform (macOS keeps the traffic lights
// clear, Windows draws the caption buttons) and the caption controls, the
// same channels as the main page's: they act on this window only.
// A record's own window (M-20261210-006) may bring the app's window forward
// (showMain) and say its record is drawn so the window shows (ready,
// D-20261210-023): main answers only for a record's window, and nothing else.
const { contextBridge, ipcRenderer } = require("electron");

// Detached conversations use the same composer as the main window.
ipcRenderer.on("window:focus", () => {
  window.dispatchEvent(new Event("sagax:window-focus"));
});

const PAGE_WINDOW_ARG = "--sagax-page-window=1";
const chatWindow = Array.isArray(process.argv) && process.argv.includes("--sagax-chat-window=1");
const pageWindow = Array.isArray(process.argv) && process.argv.includes(PAGE_WINDOW_ARG);

const finite = (value) => (typeof value === "number" && Number.isFinite(value) ? value : 0);

contextBridge.exposeInMainWorld("artifactWindowSelf", {
  isAlwaysOnTop: () => ipcRenderer.invoke("artifact-window:get-top"),
  setAlwaysOnTop: (on) => ipcRenderer.invoke("artifact-window:set-top", { on: on === true }),
  // The cursor entered (true) or left (false) this window: its content frame
  // swallows pointer events, so main watches the cursor (#2336).
  onPointer: (cb) => {
    const handler = (_event, inside) => cb(inside === true);
    ipcRenderer.on("artifact-window:pointer", handler);
    return () => ipcRenderer.removeListener("artifact-window:pointer", handler);
  },
  fitContent: (size) => ipcRenderer.invoke("artifact-window:fit-content", {
    width: finite(size && size.width),
    height: finite(size && size.height),
  }),
  showMain: () => ipcRenderer.invoke("artifact-window:show-main"),
  ...(chatWindow ? { requestRecordOpen: (request) => ipcRenderer.invoke("artifact-window:request-record-open", request) } : {}),
  ready: () => ipcRenderer.invoke("artifact-window:ready"),
});

contextBridge.exposeInMainWorld("ogb", {
  ...(pageWindow ? {
    platform: process.platform,
    windowControls: {
      minimize: () => ipcRenderer.invoke("window:minimize"),
      toggleMaximize: () => ipcRenderer.invoke("window:toggle-maximize"),
      close: () => ipcRenderer.invoke("window:close"),
      state: () => ipcRenderer.invoke("window:state"),
      onMaximizedChanged: (cb) => {
        const handler = (_event, maximized) => cb(maximized === true);
        ipcRenderer.on("window:maximized-changed", handler);
        return () => ipcRenderer.removeListener("window:maximized-changed", handler);
      },
    },
  } : {}),
  ...(process.platform === "darwin" ? {
    installedApps: {
      list: () => ipcRenderer.invoke("installed-apps:list"),
      uninstall: (request) => ipcRenderer.invoke("installed-apps:uninstall", { appId: String(request?.appId ?? "") }),
    },
  } : {}),
  windowFullscreen: {
    set: (on) => ipcRenderer.invoke("window:set-fullscreen", on === true),
    state: () => ipcRenderer.invoke("window:fullscreen-state"),
    onChanged: (cb) => {
      const handler = (_event, fullscreen) => cb(fullscreen === true);
      ipcRenderer.on("window:fullscreen-changed", handler);
      return () => ipcRenderer.removeListener("window:fullscreen-changed", handler);
    },
  },
});
