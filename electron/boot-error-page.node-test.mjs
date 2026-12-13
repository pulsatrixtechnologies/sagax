import assert from "node:assert/strict";
import test from "node:test";

import { buildBootErrorPage } from "./boot-error-page.mjs";

const page = (allPortsOccupied) => decodeURIComponent(buildBootErrorPage({ allPortsOccupied, serverLogPath: "/logs/server.log", toHref: (value) => `file://${value}` }).slice("data:text/html;charset=utf-8,".length));

test("the slow-start page tells the person to quit and reopen and links the server log", () => {
  const html = page(false);
  assert.match(html, /Couldn't start the bot server/);
  // The apostrophe is escaped on the page (escapeHtml), the rest reads as-is.
  assert.match(html, /didn&#39;t come up in time — this is usually slow startup, not a port conflict/);
  assert.match(html, /href="file:\/\/\/logs\/server\.log"/);
  assert.match(html, />\/logs\/server\.log</);
});

test("the port-conflict page names the other program instead of the slow start", () => {
  const html = page(true);
  assert.match(html, /answered health checks from another process/);
  assert.doesNotMatch(html, /didn't come up in time/);
});