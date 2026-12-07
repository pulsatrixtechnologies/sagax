// #6601: an installed app's launcher opens sagax://page/<app-id>. Only that
// exact shape is an app's link; every other sagax:// link keeps its handler.
import assert from "node:assert/strict";
import test from "node:test";

import { chatLinkFrom } from "./chat-link.mjs";
import { mainWindowForPageLink, pageIdOfLink, pageLink, pageLinkFrom, pageLinkFromCommandLine, watchPageLinkOpened } from "./page-link.mjs";

const APP_ID = "Rk3_x-9QpZ";

test("recognizes an app's link and keeps the id's case", () => {
  assert.equal(pageLink(APP_ID), `sagax://page/${APP_ID}`);
  assert.equal(pageLinkFrom(`sagax://page/${APP_ID}`), `sagax://page/${APP_ID}`);
  assert.equal(pageLinkFrom(` SAGAX://Page/${APP_ID}/\n`), `sagax://page/${APP_ID}`);
  assert.equal(pageIdOfLink(`sagax://page/${APP_ID}`), APP_ID);
  // a chat link is not an app's link, and an app's link is not a chat link
  assert.equal(chatLinkFrom(`sagax://page/${APP_ID}`), null);
});

test("refuses anything else: no query, no token, no other host, no bad id", () => {
  for (const other of [
    `sagax://page/${APP_ID}?token=abc`,
    `sagax://page/${APP_ID}#bot=x`,
    `sagax://page/${APP_ID}/versions/2`,
    "sagax://page/short",
    `sagax://page/${"x".repeat(41)}`,
    "sagax://page/../../etc",
    `sagax://pages/${APP_ID}`,
    `sagax://thread/${APP_ID}`,
    `https://example.com/sagax://page/${APP_ID}`,
    `otherapp://page/${APP_ID}`,
    "",
    null,
    42,
  ]) assert.equal(pageLinkFrom(other), null, String(other));
  assert.throws(() => pageLink("bad id"));
});

test("finds the link on a command line (Windows and Linux)", () => {
  assert.equal(pageLinkFromCommandLine(["/app/sagax", "--flag", `sagax://page/${APP_ID}`]), `sagax://page/${APP_ID}`);
  assert.equal(pageLinkFromCommandLine(["/app/sagax", "sagax://bot/abc"]), null);
  assert.equal(pageLinkFromCommandLine(undefined), null);
});

test("brings the main window forward when the app's window does not open", async () => {
  let revealed = 0;
  watchPageLinkOpened({ link: `sagax://page/${APP_ID}`, isOpen: () => false, reveal: () => { revealed += 1; }, timeoutMs: 30, every: 5 });
  await new Promise((resolve) => setTimeout(resolve, 80));
  assert.equal(revealed, 1);
});

test("leaves the main window alone once the app's window is open", async () => {
  let revealed = 0;
  const asked = [];
  watchPageLinkOpened({ link: `sagax://page/${APP_ID}`, isOpen: (id) => { asked.push(id); return true; }, reveal: () => { revealed += 1; }, timeoutMs: 30, every: 5 });
  await new Promise((resolve) => setTimeout(resolve, 80));
  assert.equal(revealed, 0);
  assert.deepEqual(asked, [APP_ID]);
});

test("the application not running: macOS starts it with its main window hidden, only the app's window shows (#6602)", () => {
  assert.equal(mainWindowForPageLink({ platform: "darwin", hasMainWindow: false }), "open-hidden");
  // already running: the main window stays as the person left it
  assert.equal(mainWindowForPageLink({ platform: "darwin", hasMainWindow: true }), "keep");
  // Windows and Linux bring it forward
  assert.equal(mainWindowForPageLink({ platform: "win32", hasMainWindow: false }), "reveal");
  assert.equal(mainWindowForPageLink({ platform: "linux", hasMainWindow: true }), "reveal");
});
