// Point and chat in real Electron windows (#11705): the desktop mascot's window, the layer that covers the
// screen and the Quick bar's window, with the app's own pages and preloads, on Linux under Xvfb.
//
//   xvfb-run -a pnpm exec electron --no-sandbox scripts/smoke-point-and-chat.mjs [--out DIR]
//
// What is under the pointer is a fixture: the reader is the Mac's own system call and has its own test
// (scripts/testing/quick-bar-ax.test.m). Everything else is the shipped code: a real press on the mascot,
// its window leaving the desktop and coming back to the same place, the mascot at the pointer, the label,
// Escape, and a typed message that reaches the app's page. Never the live app, no server, no session.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { createFloatingBotWindows, FLOATING_QUERY } from "../electron/floating-bot-window.mjs";
import { createPointing } from "../electron/quick-bar-point.mjs";

const { app, BrowserWindow, ipcMain, screen } = createRequire(import.meta.url)("electron");
const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const at = process.argv.indexOf("--out");
const out = at > 0 ? resolve(process.argv[at + 1]) : undefined;
app.setPath("userData", mkdtempSync(join(tmpdir(), "point-and-chat-smoke-")));
app.on("window-all-closed", () => {});

async function until(what, check, ms = 30_000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const found = await check();
    if (found) return found;
    await delay(50);
  }
  throw new Error(`timed out: ${what}`);
}
async function freePort() {
  const server = createServer();
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  const { port } = server.address();
  await new Promise((done) => server.close(done));
  return port;
}
const inPage = (win, code) => win.webContents.executeJavaScript(code);
async function capture(win, name) {
  if (!out) return;
  mkdirSync(out, { recursive: true });
  writeFileSync(join(out, `${name}.png`), (await win.webContents.capturePage()).toPNG());
}

let vite;
async function run() {
  await app.whenReady();
  const port = await freePort();
  const origin = `http://127.0.0.1:${port}`;
  vite = spawn(process.execPath, [join(root, "node_modules/vite/bin/vite.js"), "--host", "127.0.0.1", "--port", String(port), "--strictPort"],
    { cwd: root, stdio: "ignore", env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" } });
  await until("the page server", () => fetch(origin).then((r) => r.ok, () => false), 120_000);

  // The app's page: it owns the conversation. Here it only records what reaches it.
  const main = new BrowserWindow({ show: false });
  await main.loadURL("about:blank");
  const said = [];
  const send = main.webContents.send.bind(main.webContents);
  main.webContents.send = (channel, value) => { said.push([channel, value]); send(channel, value); };
  const actions = () => said.filter(([channel]) => channel === "quick:action").map(([, action]) => action);
  const fromPage = (channel, value) => ipcMain.emit(channel, { sender: main.webContents, senderFrame: main.webContents.mainFrame }, value);

  const floats = createFloatingBotWindows({
    BrowserWindow, screen, ipcMain, getMainWindow: () => main, isTrustedMain: (event) => event.sender === main.webContents,
    pageUrl: () => `${origin}/?${FLOATING_QUERY}`, preload: join(root, "electron/floating-bot-preload.cjs"),
    log: (line) => console.log(line),
  });
  const mascot = floats.open("wren");
  fromPage("floating-bots:update", { botId: "wren", snapshot: {
    v: 1, id: "wren", name: "Wren", label: "Wren", color: "green", skin: "none", avatar: null, pose: "idle", reduced: true, retro: false, sparkle: 0,
    locale: "en", menu: [], balloon: null, task: "idle", mood: 0.6, flyAway: false, point: true, hints: { mood: "", working: "" }, mascot: { character: "owl" } } });
  await until("the mascot on the desktop", async () => mascot.isVisible() && await inPage(mascot, 'Boolean(document.querySelector(".fb-art"))'));
  await delay(1000);
  const home = mascot.getBounds();

  // A real press on the character, as the system delivers it.
  // read on a page that is there: a page the window replaced in between has no character for a moment
  let spot = null;
  await until("the character's place", async () => {
    spot = await inPage(mascot, '(() => { const r = document.querySelector(".fb-art")?.getBoundingClientRect(); return r ? { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) } : null; })()');
    return Boolean(spot);
  });
  const press = (win, { x, y }) => {
    win.webContents.sendInputEvent({ type: "mouseMove", x, y });
    win.webContents.sendInputEvent({ type: "mouseDown", x, y, button: "left", clickCount: 1 });
    win.webContents.sendInputEvent({ type: "mouseUp", x, y, button: "left", clickCount: 1 });
  };
  press(mascot, spot);
  await until("the press reaches the app as a start", () => said.some(([channel, value]) => channel === "floating-bots:event" && value.botId === "wren" && value.event.type === "point"));
  console.log("ok: a press on the mascot asks for point and chat");

  const area = screen.getPrimaryDisplay().bounds;
  const under = { role: "AXTextArea", app: "Mail", title: "Body", window: "Q4 budget review", text: "", frame: { x: area.x + 80, y: area.y + 90, width: 320, height: 60 } };
  const start = createPointing({
    platform: "darwin", version: "27.1", BrowserWindow, ipcMain, screen, page: () => main.webContents, mascots: floats,
    url: () => `${origin}/?quick-bar=1`, preload: join(root, "electron/quick-bar-preload.cjs"), session: () => null,
    load: () => ({ trusted: () => true, secure: () => false }),
    createChannel: () => ({ read: async () => JSON.stringify(under), close() {} }),
  });
  fromPage("quick:snapshot", { bots: [{ id: "wren", name: "Wren", title: "", color: "green" }], selected: "wren", locale: "en", app: "Sagax",
    target: { kind: "privateBot", account: "a", viewer: "ada", botId: "wren", threadId: "home", revision: 1 } });
  const begin = async () => {
    const bar = new BrowserWindow({ width: 544, height: 112, show: false, frame: false });
    const before = new Set(BrowserWindow.getAllWindows());
    start(bar.webContents);
    const layer = BrowserWindow.getAllWindows().find((win) => !before.has(win));
    await until("the layer on screen with the mascot at the pointer", async () => layer.isVisible() && await inPage(layer, 'Boolean(document.querySelector("[data-point-mascot]"))'));
    await until("the mascot off the desktop", () => !mascot.isVisible());
    return { bar, layer };
  };
  const back = async () => {
    await until("the mascot back on the desktop", () => mascot.isVisible());
    assert.deepEqual(mascot.getBounds(), home);
  };

  const first = await begin();
  await until("the label names the app and its window", () => inPage(first.layer, '(document.querySelector("[data-pick-tag]")?.textContent ?? "").endsWith("MailQ4 budget review")'));
  // The pointer's node follows by transform, in place.
  first.layer.webContents.sendInputEvent({ type: "mouseMove", x: 240, y: 260 });
  await until("the pointer follows", () => inPage(first.layer, 'document.querySelector("[data-point-cursor]").style.transform === "translate3d(240px, 260px, 0px)"'));
  await delay(400);
  await capture(first.layer, "point-and-chat-layer");
  first.layer.webContents.sendInputEvent({ type: "keyDown", keyCode: "Escape" });
  await until("Escape closes the layer and the bar", () => first.layer.isDestroyed() && first.bar.isDestroyed());
  await back();
  console.log("ok: the mascot hides, follows the pointer with the label, and Escape brings it back to its place");

  const second = await begin();
  await inPage(second.layer, 'document.querySelector("[data-point-bar] input").focus()');
  await second.layer.webContents.insertText("What is this?");
  second.layer.webContents.sendInputEvent({ type: "keyDown", keyCode: "Return" });
  second.layer.webContents.sendInputEvent({ type: "char", keyCode: "\r" });
  await until("the message reaches the app's page", () => actions().some((action) => action.kind === "send" && action.text === "What is this?" && action.botId === "wren"));
  await until("the send closes the layer and leaves the bar", () => second.layer.isDestroyed() && !second.bar.isDestroyed() && second.bar.isVisible());
  await back();
  assert.deepEqual(actions().filter((action) => action.kind === "pickEnd").map((action) => action.reason), ["cancelled", "sent"]);
  console.log("ok: a typed message is sent, the bar stays for the answer, and the mascot is back");
}

run().then(() => {
  console.log("point and chat smoke: passed");
  vite?.kill();
  app.exit(0);
}, (error) => {
  console.error(error);
  vite?.kill();
  app.exit(1);
});
