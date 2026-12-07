import test from "node:test";
import assert from "node:assert/strict";
import { getEventListeners } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { createDesktopBridge } from "./desktop-bridge.mjs";

test("tunnel retries keep one cancellation listener and close the current tunnel", async (context) => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "sagax-bridge-retry-"));
  context.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const signals = [];
  const any = AbortSignal.any;
  context.mock.method(AbortSignal, "any", (sources) => {
    const signal = any(sources);
    signals.push(signal);
    return signal;
  });
  const sockets = [];
  class Socket {
    constructor() {
      sockets.push(this);
      queueMicrotask(() => {
        if (sockets.length < 20) this.onerror();
        else this.onopen();
      });
    }
    close() { this.closed = true; this.onclose(); }
  }
  const bridge = createDesktopBridge({
    environment: () => ({ id: "org", name: "Example", origin: "https://example.test" }),
    fetch: async (url, options) => {
      const route = new URL(url).pathname;
      if (route.endsWith("/poll")) await delay(60_000, undefined, { signal: options.signal });
      const body = route === "/api/auth/session" ? { kind: "session", identity: "perspicax" }
        : route === "/api/me/preferences" ? { preferences: {} } : { ok: true };
      return new Response(JSON.stringify(body));
    },
    cookieHeader: async () => "", WebSocketImpl: Socket, retryMs: 1,
    home, attachmentsDir: path.join(home, "attachments"), activityFile: path.join(home, "activity.jsonl"),
    systemInfo: async () => ({ info: {}, sample: null }),
  });
  context.after(() => bridge.close());
  bridge.sync();
  for (let attempt = 0; attempt < 200 && sockets.length < 20; attempt++) await delay(5);
  assert.equal(sockets.length, 20, "the tunnel retried while the same registration stayed active");
  assert.equal(bridge.state().connected, true);
  assert.ok(getEventListeners(signals[0], "abort").length <= 8, "retries must not add listeners to the registration");
  bridge.close();
  assert.equal(sockets.at(-1).closed, true, "cancelling closes the currently connected socket");
  await delay(10);
  assert.equal(sockets.length, 20, "cancelling stops retries");
});

test("a stop while the preferences read is out leaves no timer running and nothing sent but the goodbye", async (context) => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "sagax-bridge-retry-"));
  context.after(() => fs.rmSync(home, { recursive: true, force: true }));
  // The intervals the bridge starts, until it clears them.
  const running = new Set();
  const realSetInterval = globalThis.setInterval;
  const realClearInterval = globalThis.clearInterval;
  context.mock.method(globalThis, "setInterval", (...args) => { const handle = realSetInterval(...args); running.add(handle); return handle; });
  context.mock.method(globalThis, "clearInterval", (handle) => { running.delete(handle); realClearInterval(handle); });
  // A failed check must not also keep this file from ending.
  context.after(() => { for (const handle of running) realClearInterval(handle); });
  const sent = [];
  let stopped = false;
  const bridge = createDesktopBridge({
    environment: () => ({ id: "org", name: "Example", origin: "https://example.test" }),
    fetch: async (url, options) => {
      // Like fetch: a request whose signal is already aborted never leaves.
      options?.signal?.throwIfAborted();
      const route = new URL(url).pathname.replace(/[0-9a-f-]{36}/, "<id>");
      sent.push({ route, afterStop: stopped });
      // The person leaves this server while the preferences read is out.
      if (route === "/api/me/preferences" && !stopped) { stopped = true; bridge.close(); }
      if (route.endsWith("/poll")) await delay(60_000, undefined, { signal: options.signal });
      const body = route === "/api/auth/session" ? { kind: "session", identity: "perspicax" }
        : route === "/api/me/preferences" ? { preferences: {} } : { ok: true };
      return new Response(JSON.stringify(body));
    },
    cookieHeader: async () => "", WebSocketImpl: null, retryMs: 1,
    home, attachmentsDir: path.join(home, "attachments"), activityFile: path.join(home, "activity.jsonl"),
  });
  context.after(() => bridge.close());
  bridge.sync();
  for (let attempt = 0; attempt < 200 && !stopped; attempt++) await delay(5);
  await delay(20);
  assert.equal(stopped, true, "the bridge read the preferences");
  assert.equal(running.size, 0, "no timer of the stopped registration keeps calling the server it left");
  assert.deepEqual(sent.filter(request => request.afterStop).map(request => request.route), ["/api/desktop-bridge/<id>/disconnect"]);
  assert.equal(bridge.state().connected, false);
});

test("a stop while the tunnel's cookie is read opens no tunnel after it", async (context) => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "sagax-bridge-retry-"));
  context.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const sockets = [];
  class Socket {
    constructor() { sockets.push(this); }
    close() { this.closed = true; this.onclose?.(); }
  }
  let stopped = false;
  const bridge = createDesktopBridge({
    environment: () => ({ id: "org", name: "Example", origin: "https://example.test" }),
    fetch: async (url, options) => {
      options?.signal?.throwIfAborted();
      const route = new URL(url).pathname;
      if (route.endsWith("/poll")) await delay(60_000, undefined, { signal: options.signal });
      const body = route === "/api/auth/session" ? { kind: "session", identity: "perspicax" }
        : route === "/api/me/preferences" ? { preferences: {} } : { ok: true };
      return new Response(JSON.stringify(body));
    },
    // The person leaves this server while the tunnel's cookie is read.
    cookieHeader: async () => { stopped = true; bridge.close(); return ""; },
    WebSocketImpl: Socket, retryMs: 1,
    home, attachmentsDir: path.join(home, "attachments"), activityFile: path.join(home, "activity.jsonl"),
  });
  context.after(() => bridge.close());
  bridge.sync();
  for (let attempt = 0; attempt < 200 && !stopped; attempt++) await delay(5);
  await delay(20);
  assert.equal(stopped, true, "the bridge read the tunnel's cookie");
  assert.equal(sockets.length, 0, "no tunnel opens after the stop");
  assert.equal(bridge.state().tunnel, false);
});
