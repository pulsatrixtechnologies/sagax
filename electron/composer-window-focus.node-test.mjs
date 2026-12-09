import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { runInNewContext } from "node:vm";

for (const file of ["preload.cjs", "artifact-window-preload.cjs"]) {
  test(`native focus crosses ${file} only as a DOM event for the focused window`, () => {
    const native = new Map();
    const ipc = new Map();
    const dom = new EventTarget();
    const events = [];
    dom.addEventListener("sagax:window-focus", (event) => events.push(event.type));

    const main = readFileSync(new URL("./main.mjs", import.meta.url), "utf8");
    const registration = main.match(/^app\.on\("browser-window-focus",[\s\S]+?^\}\);/m)?.[0];
    assert.ok(registration);
    runInNewContext(registration, { app: { on: (name, listener) => native.set(name, listener) } });

    const preload = readFileSync(new URL(file, import.meta.url), "utf8");
    runInNewContext(preload, {
      require: () => ({
        ipcRenderer: { on: (name, listener) => ipc.set(name, listener) },
        contextBridge: { exposeInMainWorld() {} },
      }),
      process: { argv: [], platform: "darwin" },
      window: dom,
      Event,
    });

    const focus = native.get("browser-window-focus");
    const webContents = { isDestroyed: () => false, send: (channel) => ipc.get(channel)?.({}) };
    focus({}, { webContents });
    assert.deepEqual(events, ["sagax:window-focus"]);

    webContents.isDestroyed = () => true;
    focus({}, { webContents });
    assert.deepEqual(events, ["sagax:window-focus"]);
  });
}
