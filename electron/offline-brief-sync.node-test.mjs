import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { EventEmitter } from "node:events";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import * as personal from "../server/offline-brief.ts";
import { createBriefWatcher, watchBriefSession } from "./offline-brief-sync.mjs";

test("switching desktop accounts cancels the previous watch and isolates identical bot ids", { timeout: 5000 }, async () => {
  const root = mkdtempSync(join(tmpdir(), "brief-watch-"));
  const first = "https://first.example.test";
  const second = "https://second.example.test";
  const waits = new Map([first, second].map(origin => [origin, Promise.withResolvers()]));
  const watch = createBriefWatcher({
    load: async () => personal,
    dataDir: () => root,
    fetch: async (url, options) => {
      const { origin, pathname, searchParams } = new URL(url);
      const person = origin === first ? "one" : "two";
      if (searchParams.get("offlineBriefs")) {
        waits.get(origin).resolve(options.signal);
        return new Promise((_, reject) => options.signal.addEventListener("abort", () => reject(options.signal.reason)));
      }
      if (pathname === "/api/bots") {
        return Response.json({ person, cursor: "current", entries: [{ id: "survey", name: "Survey", revision: "same" }] });
      }
      const brief = { soul: person, rules: "", memory: "", skills: [], model: null };
      const hash = createHash("sha256").update(JSON.stringify(brief)).digest("hex");
      return Response.json({ person, botId: "survey", savedAt: 42, hash, brief });
    },
  });
  try {
    watch(first);
    const signal = await waits.get(first).promise;
    const file = personal.offlineBriefPath(root, "survey");
    assert.equal(personal.readOfflineBrief(root, "survey").soul, "one");
    watch(second);
    assert.equal(signal.aborted, true);
    const next = await waits.get(second).promise;
    assert.notEqual(personal.offlineBriefPath(root, "survey"), file);
    assert.deepEqual(personal.listOfflineBriefs(root).map(row => row.soul), ["two"]);
    watch(null);
    assert.equal(next.aborted, true);
  } finally {
    watch(null);
    rmSync(root, { recursive: true, force: true });
  }
});

test("a new person at the same origin immediately removes the old files while offline", { timeout: 5000 }, async () => {
  const root = mkdtempSync(join(tmpdir(), "brief-person-"));
  const origin = "https://example.test";
  const waiting = Promise.withResolvers();
  const watch = createBriefWatcher({
    load: async () => personal,
    dataDir: () => root,
    fetch: async (url, { signal }) => {
      const { pathname, searchParams } = new URL(url);
      if (searchParams.get("offlineBriefs")) {
        waiting.resolve(signal);
        return new Promise((_, reject) => signal.addEventListener("abort", () => reject(signal.reason)));
      }
      if (pathname === "/api/bots") {
        return Response.json({ person: "one", cursor: "current", entries: [{ id: "survey", name: "Survey", revision: "same" }] });
      }
      const brief = { soul: "one", rules: "", memory: "", skills: [], model: null };
      const hash = createHash("sha256").update(JSON.stringify(brief)).digest("hex");
      return Response.json({ person: "one", botId: "survey", savedAt: 42, hash, brief });
    },
  });
  try {
    watch(origin);
    const signal = await waiting.promise;
    const file = personal.offlineBriefPath(root, "survey");
    assert.ok(existsSync(file));
    watch(origin, "one");
    assert.equal(signal.aborted, false);
    watch(origin, "two");
    assert.equal(signal.aborted, true);
    assert.equal(existsSync(file), false);
    assert.deepEqual(personal.listOfflineBriefs(root), []);
  } finally {
    watch(null);
    rmSync(root, { recursive: true, force: true });
  }
});

test("session changes invalidate briefs only for the current origin", () => {
  const cookies = new EventEmitter();
  const calls = [];
  let origin = null;
  watchBriefSession(cookies, () => origin, (...args) => calls.push(args));
  const change = (domain, name = "app_session_1_demo") => cookies.emit("changed", {}, { domain, name });
  change("first.example.test");
  origin = "https://first.example.test";
  change("first.example.test", "theme");
  origin = "https://second.example.test";
  change("first.example.test");
  change(".second.example.test");
  assert.deepEqual(calls, [[origin, null]]);
});
