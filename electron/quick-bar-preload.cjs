const { contextBridge, ipcRenderer } = require("electron");
// A snapshot may arrive before React mounts the panel.
let latest;
let listener;
ipcRenderer.on("quick:view", (_, data) => {
  latest = data;
  listener?.(data);
});
contextBridge.exposeInMainWorld("quickPanel", {
  input: action => ipcRenderer.send("quick:input", action),
  subscribe(cb) {
    listener = cb;
    if (latest) cb(latest);
    return () => { if (listener === cb) listener = undefined; };
  },
});
