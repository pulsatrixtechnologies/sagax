// Sleep disconnects the desktop bridge at once, and wake registers it again.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import { EventEmitter } from "node:events";

import { createDesktopBridge } from "./desktop-bridge.mjs";

function homeDir() {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "sagax-bridge-sleep-"));
  fs.mkdirSync(path.join(home, "app-data"));
  fs.mkdirSync(path.join(home, "tmp"));
  return home;
}

for (const delayed of [false, true]) {
  test(delayed ? "suspend disconnects while the registration answer is pending" : "suspend disconnects and resume registers again", () => exerciseSleep(delayed));
}

async function exerciseSleep(delayed) {
  let registrationId;
  let disconnectPath;
  let hint;
  const seen = { connect: 0, disconnect: 0 };
  const power = new EventEmitter();
  const server = http.createServer(async (req, res) => {
    const send = (value) => {
      if (res.writableEnded) return;
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify(value));
    };
    if (req.url === "/api/auth/session") return send({ kind: "session", identity: "perspicax" });
    if (req.url === "/api/me/preferences") return send({ preferences: {} });
    if (req.url === "/api/me/local-models") return send({ expose: false });
    if (req.url === "/api/desktop-bridge/connect") {
      let body = "";
      for await (const chunk of req) body += chunk;
      registrationId = JSON.parse(body).id;
      seen.connect += 1;
      if (delayed && seen.connect === 1) {
        power.emit("suspend");
        await new Promise(resolve => setTimeout(resolve, 100));
      }
      return send({ ok: true });
    }
    if (req.url?.endsWith("/disconnect")) {
      let body = "";
      for await (const chunk of req) body += chunk;
      disconnectPath = req.url;
      hint = JSON.parse(body).powerHint;
      seen.disconnect += 1;
      return send({ ok: true });
    }
    if (req.url?.endsWith("/poll")) {
      await new Promise((resolve) => setTimeout(resolve, 400));
      return send({ job: null });
    }
    send({ ok: true });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  const origin = `http://127.0.0.1:${address.port}`;
  const home = homeDir();
  const bridge = createDesktopBridge({
    environment: () => ({ id: "org", name: "Example", origin, org: true }),
    fetch: globalThis.fetch,
    cookieHeader: async () => "",
    home,
    attachmentsDir: path.join(home, "tmp"),
    protectedPaths: [path.join(home, "app-data")],
    activityFile: path.join(home, "app-data", "bridge-activity.jsonl"),
    WebSocketImpl: null,
    hostname: "Laptop",
    platform: "darwin",
    retryMs: 50,
    power,
  });
  const waitFor = async (read) => {
    for (let tries = 0; tries < 80; tries++) {
      if (read()) return;
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    throw new Error(`timed out with connect ${seen.connect} disconnect ${seen.disconnect}`);
  };
  try {
    bridge.sync();
    if (!delayed) {
      await waitFor(() => bridge.state().connected);
      power.emit("suspend");
    }
    await waitFor(() => seen.disconnect === 1);
    assert.equal(disconnectPath, `/api/desktop-bridge/${registrationId}/disconnect`);
    assert.equal(hint, "sleep");
    bridge.sync();
    await new Promise((resolve) => setTimeout(resolve, 150));
    assert.equal(seen.connect, 1);
    power.emit("resume");
    await waitFor(() => seen.connect === 2 && bridge.state().connected);
    assert.equal(seen.disconnect, 1);
  } finally {
    bridge.close();
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(home, { recursive: true, force: true });
  }
}
