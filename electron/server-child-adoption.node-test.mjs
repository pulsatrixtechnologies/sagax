import assert from "node:assert/strict";
import test from "node:test";

import { adoptWhenReady } from "./server-child-adoption.mjs";

const listening = { heard: () => false };
const capability = { token: "a".repeat(43), companionToken: "b".repeat(43) };

test("a slow child that answers as ours hands this computer again when it can read", async () => {
  const proc = { pid: 4242 };
  const granted = [];
  let seen = null;
  const outcome = await adoptWhenReady({
    proc, port: 8799, listening,
    bootTimeoutMs: 10, listeningGraceMs: 20,
    capability,
    isCurrent: () => true,
    isShuttingDown: () => false,
    onChildReadable: () => granted.push("grant"),
    adopt: () => true,
    poll: async () => ({ outcome: "ready" }),
    authorize: async (options) => {
      seen = options.onChildReadable;
      options.onChildReadable?.(proc);
      return { outcome: "ready" };
    },
  });
  assert.equal(outcome, "adopted");
  assert.equal(typeof seen, "function");
  assert.deepEqual(granted, ["grant"]);
});

test("a slow child that answers as ours is adopted once, on the port it answered (#6833)", async () => {
  const proc = { pid: 4242 };
  const adopted = [];
  let authorized = 0;
  let seenPoll = null;
  const outcome = await adoptWhenReady({
    proc, port: 8799, listening,
    bootTimeoutMs: 10, listeningGraceMs: 20,
    capability,
    isCurrent: () => true,
    isShuttingDown: () => false,
    adopt: (child, port) => { adopted.push([child, port]); return true; },
    poll: async (options) => { seenPoll = options; return { outcome: "ready" }; },
    authorize: async () => { authorized += 1; return { outcome: "ready" }; },
  });
  assert.equal(outcome, "adopted");
  assert.deepEqual(adopted, [[proc, 8799]]);
  assert.equal(authorized, 1);
  assert.equal(seenPoll.port, 8799);
  assert.equal(seenPoll.bootTimeoutMs, 10);
  assert.equal(seenPoll.listeningGraceMs, 20);
});

test("a child taken by another caller while the late probe runs is left alone", async () => {
  const proc = { pid: 4242 };
  let current = true;
  const adopted = [];
  let authorized = 0;
  const outcome = await adoptWhenReady({
    proc, port: 8799, listening,
    bootTimeoutMs: 10, listeningGraceMs: 20,
    capability,
    isCurrent: () => current,
    isShuttingDown: () => false,
    adopt: (child, port) => { adopted.push([child, port]); return true; },
    // An environment switch reaped the child and took its place.
    poll: async () => { current = false; return { outcome: "ready" }; },
    authorize: async () => { authorized += 1; return { outcome: "ready" }; },
  });
  assert.equal(outcome, "superseded");
  assert.deepEqual(adopted, [], "a superseded adoption never adopts");
  assert.equal(authorized, 0, "and never authorizes");
});

test("a quit in progress ends the adoption before anything is adopted", async () => {
  const proc = { pid: 4242 };
  let quitting = false;
  const adopted = [];
  const outcome = await adoptWhenReady({
    proc, port: 8799, listening,
    bootTimeoutMs: 10, listeningGraceMs: 20,
    capability,
    isCurrent: () => true,
    isShuttingDown: () => quitting,
    adopt: (child, port) => { adopted.push([child, port]); return true; },
    poll: async (options) => {
      assert.equal(options.isExited(), false, "the quit has not started while the probe runs");
      quitting = true;
      return { outcome: "ready" };
    },
    authorize: async () => ({ outcome: "ready" }),
  });
  assert.equal(outcome, "superseded");
  assert.deepEqual(adopted, []);
});

test("the late probe is told to stop the moment the child stops being current", async () => {
  const proc = { pid: 4242 };
  let current = true;
  const seen = [];
  const outcome = await adoptWhenReady({
    proc, port: 8799, listening,
    bootTimeoutMs: 10, listeningGraceMs: 20,
    capability,
    isCurrent: () => current,
    isShuttingDown: () => false,
    adopt: () => true,
    poll: async (options) => {
      seen.push(options.isExited());
      current = false;
      seen.push(options.isExited());
      return { outcome: "ready" };
    },
  });
  assert.equal(outcome, "superseded");
  assert.deepEqual(seen, [false, true], "isExited reports the supersession so a stopped probe cannot adopt");
});

test("a late probe that times out, throws, or answers as a foreign owner fails the adoption", async () => {
  const outcomes = {
    timeout: async () => ({ outcome: "timeout" }),
    "poll-throws": async () => { throw new Error("the probe broke"); },
    "foreign-owner": async () => ({ outcome: "foreign-owner" }),
    exited: async () => ({ outcome: "exited" }),
  };
  for (const [name, poll] of Object.entries(outcomes)) {
    const adopted = [];
    const outcome = await adoptWhenReady({
      proc: { pid: 4242 }, port: 8799, listening,
      bootTimeoutMs: 10, listeningGraceMs: 20,
      capability,
      isCurrent: () => true,
      isShuttingDown: () => false,
      adopt: (child, port) => { adopted.push([child, port]); return true; },
      poll,
      authorize: async () => ({ outcome: "ready" }),
    });
    assert.equal(outcome, "failed", name);
    assert.deepEqual(adopted, [], name);
  }
});

test("a child that answers health but fails its capability confirmation is not adopted", async () => {
  let authorized = 0;
  const outcome = await adoptWhenReady({
    proc: { pid: 4242 }, port: 8799, listening,
    bootTimeoutMs: 10, listeningGraceMs: 20,
    capability,
    isCurrent: () => true,
    isShuttingDown: () => false,
    adopt: () => true,
    poll: async () => ({ outcome: "ready" }),
    authorize: async () => { authorized += 1; return { outcome: "owner-auth-unavailable" }; },
  });
  assert.equal(outcome, "failed");
  assert.equal(authorized, 1, "the capability confirmation ran and refused");
});

test("a refused adopt() (the child stopped being owned meanwhile) fails the adoption", async () => {
  const outcome = await adoptWhenReady({
    proc: { pid: 4242 }, port: 8799, listening,
    bootTimeoutMs: 10, listeningGraceMs: 20,
    capability,
    isCurrent: () => true,
    isShuttingDown: () => false,
    adopt: () => false,
    poll: async () => ({ outcome: "ready" }),
    authorize: async () => ({ outcome: "ready" }),
  });
  assert.equal(outcome, "failed");
});