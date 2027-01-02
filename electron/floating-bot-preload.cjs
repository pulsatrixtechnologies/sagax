// Preload for a floating bot window (floating-bot-window.mjs). Sandboxed and
// context-isolated: the page sees only this narrow surface to move its own
// window (by hand, or by the mascot flying off and back), size it to the
// balloon, let clicks through where it is transparent,
// and trade plain messages with the main app window through main. It holds no
// token and reaches no file, no network and no other window directly. It does
// not even know which bot it draws: main answers for that.
const { contextBridge, ipcRenderer } = require("electron");

const finite = (value) => (typeof value === "number" && Number.isFinite(value) ? value : 0);

contextBridge.exposeInMainWorld("floatingBotWindow", {
  moveBy: (dx, dy) => ipcRenderer.invoke("floating-bots:move-by", { dx: finite(dx), dy: finite(dy) }),
  moved: () => ipcRenderer.send("floating-bots:moved"),
  moveTo: (x, y) => ipcRenderer.invoke("floating-bots:move-to", { x: finite(x), y: finite(y) }),
  geometry: () => ipcRenderer.invoke("floating-bots:geometry"),
  // where the pointer is, told as it moves near the mascot, from watchPointer(true) to watchPointer(false)
  watchPointer: (on) => ipcRenderer.send("floating-bots:watch-pointer", on === true),
  onPointer: (callback) => {
    const handler = (_event, geometry) => callback(geometry);
    ipcRenderer.on("floating-bot:pointer", handler);
    return () => ipcRenderer.removeListener("floating-bot:pointer", handler);
  },
  autopilot: (on) => ipcRenderer.send("floating-bots:autopilot", on === true),
  resize: (width, height, anchor) => ipcRenderer.invoke("floating-bots:resize", {
    width: finite(width),
    height: finite(height),
    anchorX: anchor && anchor.x === "left" ? "left" : "right",
    anchorY: anchor && anchor.y === "top" ? "top" : "bottom",
  }),
  // the character's box in the window: main keeps it on screen, the rest may hang off;
  // `keep` is what hangs on it (the input pill), kept on screen with it
  setBody: (rect, keep) => ipcRenderer.send("floating-bots:body", rect && typeof rect === "object"
    ? {
        x: finite(rect.x),
        y: finite(rect.y),
        width: finite(rect.width),
        height: finite(rect.height),
        keep: keep && typeof keep === "object" ? { x: finite(keep.x), y: finite(keep.y), width: finite(keep.width), height: finite(keep.height) } : null,
      }
    : null),
  // a new layout of the window (the chat's room on another side): the character stays put on screen
  frame: (width, height, rect, from) => ipcRenderer.invoke("floating-bots:frame", {
    width: finite(width),
    height: finite(height),
    body: rect && typeof rect === "object" ? { x: finite(rect.x), y: finite(rect.y), width: finite(rect.width), height: finite(rect.height) } : null,
    // where the character was drawn just before (main moves the window so it stays there)
    from: from && typeof from === "object" ? { x: finite(from.x), y: finite(from.y), width: finite(from.width), height: finite(from.height) } : null,
  }),
  setInteractive: (on) => ipcRenderer.send("floating-bots:set-interactive", on === true),
  setFocusable: (on) => ipcRenderer.send("floating-bots:set-focusable", on === true),
  send: (event) => ipcRenderer.send("floating-bots:event", event),
  popupMenu: (x, y) => ipcRenderer.send("floating-bots:menu", { x: finite(x), y: finite(y) }),
  ready: () => ipcRenderer.send("floating-bots:ready"),
  onState: (callback) => {
    const handler = (_event, state) => callback(state);
    ipcRenderer.on("floating-bot:state", handler);
    return () => ipcRenderer.removeListener("floating-bot:state", handler);
  },
  // a move chosen in the native menu's "Moves": main sends the clip's name
  onMove: (callback) => {
    const handler = (_event, clip) => {
      if (typeof clip === "string") callback(clip);
    };
    ipcRenderer.on("floating-bot:move", handler);
    return () => ipcRenderer.removeListener("floating-bot:move", handler);
  },
  onLevel: (callback) => {
    const handler = (_event, levels) => callback(levels);
    ipcRenderer.on("floating-bot:level", handler);
    return () => ipcRenderer.removeListener("floating-bot:level", handler);
  },
});
