import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { EventEmitter } from "node:events";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { setTimeout as delay } from "node:timers/promises";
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

const SESSION = "app_session_1_demo";

/** The two events the cookie store reports when a server sends the same session cookie again. */
function reissue(cookies, domain, value) {
  cookies.emit("changed", {}, { domain, name: SESSION, path: "/", value }, "overwrite", true);
  cookies.emit("changed", {}, { domain, name: SESSION, path: "/", value }, "inserted-no-value-change-overwrite", false);
}

async function until(check, label) {
  for (let i = 0; i < 400; i++) {
    if (check()) return;
    await delay(5);
  }
  assert.fail(label);
}

function briefAnswer(person, botId, soul = person) {
  const brief = { soul, rules: "", memory: "", skills: [], model: null };
  const hash = createHash("sha256").update(JSON.stringify(brief)).digest("hex");
  return Response.json({ person, botId, savedAt: 42, hash, brief });
}

test("session changes invalidate briefs only for the current origin", () => {
  const cookies = new EventEmitter();
  const calls = [];
  let origin = null;
  watchBriefSession(cookies, () => origin, (...args) => calls.push(args));
  let serial = 0;
  const change = (domain, name = SESSION) =>
    cookies.emit("changed", {}, { domain, name, path: "/", value: "v" + serial++ }, "explicit", false);
  change("first.example.test");
  origin = "https://first.example.test";
  change("first.example.test", "theme");
  origin = "https://second.example.test";
  change("first.example.test");
  change(".second.example.test");
  assert.deepEqual(calls, [[origin, null]]);
});

test("a session cookie sent again with the same value changes nothing; a new value or a removal invalidates", async () => {
  const cookies = new EventEmitter();
  const calls = [];
  const origin = "https://example.test";
  watchBriefSession(cookies, () => origin, (...args) => calls.push(args), { settleMs: 20 });
  const event = (value, cause, removed) =>
    cookies.emit("changed", {}, { domain: "example.test", name: SESSION, path: "/", value }, cause, removed);
  // Already signed in when the app starts: the first answers renew the cookie.
  for (let i = 0; i < 5; i++) reissue(cookies, "example.test", "first");
  // Runtimes that report the renewal as a plain insertion behave the same.
  event("first", "overwrite", true);
  event("first", "explicit", false);
  await delay(60);
  assert.deepEqual(calls, []);
  // Another session takes its place.
  event("first", "overwrite", true);
  event("second", "explicit", false);
  assert.equal(calls.length, 1);
  reissue(cookies, "example.test", "second");
  await delay(60);
  assert.equal(calls.length, 1);
  // Signed out: the cookie is removed for good, at once.
  event("second", "expired-overwrite", true);
  assert.equal(calls.length, 2);
  // Signed in again, even with a value seen before.
  event("second", "explicit", false);
  assert.equal(calls.length, 3);
  // An overwrite whose insertion never comes is a session that ended.
  event("second", "overwrite", true);
  assert.equal(calls.length, 3);
  await delay(60);
  assert.equal(calls.length, 4);
  assert.deepEqual(calls.at(-1), [origin, null]);
});

test("a server that renews the session cookie with every answer is asked once and every brief stays", { timeout: 10000 }, async () => {
  const root = mkdtempSync(join(tmpdir(), "brief-renew-"));
  const origin = "https://example.test";
  const cookies = new EventEmitter();
  const seen = { manifest: 0, waiting: 0, brief: 0 };
  const signals = new Set();
  const ids = ["survey", "notes", "plans"];
  const watch = createBriefWatcher({
    load: async () => personal,
    dataDir: () => root,
    fetch: async (url, { signal }) => {
      const { pathname, searchParams } = new URL(url);
      signals.add(signal);
      // Every signed-in answer carries the cookie again: two events each time.
      const renewed = (response) => { reissue(cookies, "example.test", "token"); return response; };
      if (searchParams.get("offlineBriefs")) {
        seen.waiting++;
        reissue(cookies, "example.test", "token");
        return new Promise((_, reject) => signal.addEventListener("abort", () => reject(signal.reason)));
      }
      if (pathname === "/api/bots") {
        seen.manifest++;
        return renewed(Response.json({ person: "one", cursor: "current", entries: ids.map(id => ({ id, name: id, revision: "same" })) }));
      }
      seen.brief++;
      return renewed(briefAnswer("one", decodeURIComponent(pathname.split("/")[3])));
    },
  });
  watchBriefSession(cookies, () => origin, watch, { settleMs: 20 });
  try {
    watch(origin);
    await until(() => seen.waiting === 1, "the watch never reached its waiting request");
    // Well past the settle delay: nothing may restart or erase.
    for (let i = 0; i < 20; i++) {
      await delay(10);
      assert.deepEqual(personal.listOfflineBriefs(root).map(row => row.botId).sort(), [...ids].sort());
    }
    assert.deepEqual(seen, { manifest: 1, waiting: 1, brief: ids.length });
    assert.equal([...signals].some(signal => signal.aborted), false);
  } finally {
    watch(null);
    rmSync(root, { recursive: true, force: true });
  }
});

for (const [label, denied] of [["a brief", "brief"], ["the manifest", "manifest"]]) {
  test(`a 401 on ${label} erases every brief of that person on this computer`, { timeout: 10000 }, async () => {
    const root = mkdtempSync(join(tmpdir(), "brief-401-"));
    const origin = "https://example.test";
    let signedIn = true;
    let waits = 0;
    let refused = 0;
    const entries = revision => ["survey", "notes"].map(id => ({ id, name: id, revision: id === "survey" ? revision : "same" }));
    const watch = createBriefWatcher({
      load: async () => personal,
      dataDir: () => root,
      fetch: async (url, { signal }) => {
        const { pathname, searchParams } = new URL(url);
        const manifest = pathname === "/api/bots";
        if (!signedIn && (denied === "manifest" ? manifest : !manifest)) {
          refused++;
          return Response.json({ error: "Sign in first." }, { status: 401 });
        }
        if (manifest && searchParams.get("offlineBriefs")) {
          if (waits++ > 0) return new Promise((_, reject) => signal.addEventListener("abort", () => reject(signal.reason)));
          // The first waiting request is answered once the session has ended.
          await until(() => !signedIn, "the session never ended");
          return Response.json({ person: "one", cursor: "next", entries: entries("changed") });
        }
        if (manifest) return Response.json({ person: "one", cursor: "current", entries: entries("same") });
        return briefAnswer("one", decodeURIComponent(pathname.split("/")[3]));
      },
    });
    try {
      watch(origin);
      await until(() => personal.listOfflineBriefs(root).length === 2, "the briefs were never stored");
      const folder = dirname(personal.offlineBriefPath(root, "notes"));
      signedIn = false;
      await until(() => refused > 0, "the refused request never came");
      await until(() => !existsSync(folder), "the person's folder is still on this computer");
      assert.deepEqual(personal.listOfflineBriefs(root), []);
      assert.equal(personal.readOfflineBrief(root, "notes"), null);
    } finally {
      watch(null);
      rmSync(root, { recursive: true, force: true });
    }
  });
}
