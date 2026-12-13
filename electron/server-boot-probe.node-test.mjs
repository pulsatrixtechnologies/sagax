import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import test from "node:test";

import {
  BOOT_PROBE_FAST_INTERVAL_MS,
  BOOT_PROBE_FAST_WINDOW_MS,
  BOOT_PROBE_INTERVAL_MS,
  DESKTOP_AUTH_RETRY_INTERVAL_MS,
  authorizeDesktopServerBoot,
  bootFailureMessage,
  confirmDesktopAuthorization,
  keepSlowBootChild,
  listeningSignal,
  pollServerIdentity,
  syncDesktopMutationToken,
} from "./server-boot-probe.mjs";

const token = "a".repeat(43);
const companionToken = "b".repeat(43);
const ownerCapability = { token, companionToken, timeoutMs: 30 };
const pair = { token, companionToken };
const ownerAccepted = { type: "openmausbot:desktop-mutation-token-accepted" };

test("the post made when the child spawns carries both capabilities", () => {
  const child = new EventEmitter();
  const sent = [];
  child.postMessage = (message) => sent.push(message);
  syncDesktopMutationToken(child, pair);
  assert.deepEqual(sent, [{ type: "openmausbot:desktop-mutation-token", token, companionToken }]);
});

test("a child that cannot take the spawn-time post is said so, and says nothing more", () => {
  const closed = new EventEmitter();
  closed.postMessage = () => { throw new Error("closed pipe"); };
  const lines = [];
  syncDesktopMutationToken(closed, pair, (line) => lines.push(line));
  assert.match(lines.join("\n"), /desktop mutation capability sync failed/);
});

test("a health-ready boot that never confirms its capability comes back broken", async () => {
  const asked = [];
  const identity = await authorizeDesktopServerBoot({
    proc: {}, port: 8799,
    probe: Promise.resolve({ outcome: "ready" }),
    identity: { outcome: "ready", waitedMs: 1200 },
    capability: pair,
    isCurrent: () => true,
    confirm: async (_proc, capability) => { asked.push(capability.token); return false; },
  });
  assert.deepEqual(asked, [token], "the capability is re-sent once the server answers health");
  assert.equal(identity.outcome, "owner-auth-unavailable");
});

test("a health-ready boot hands this computer again once the child can read", async () => {
  const readable = [];
  const identity = await authorizeDesktopServerBoot({
    proc: { id: "child" }, port: 8799,
    probe: Promise.resolve({ outcome: "ready" }),
    identity: { outcome: "ready" },
    capability: pair,
    isCurrent: () => true,
    confirm: async () => true,
    onChildReadable: (proc) => readable.push(proc.id),
  });
  assert.equal(identity.outcome, "ready");
  assert.deepEqual(readable, ["child"]);
});

test("an early-listener boot does not hand this computer until the child confirms it can read", async () => {
  let resolveProbe;
  const probe = new Promise((resolve) => { resolveProbe = resolve; });
  const readable = [];
  const identity = await authorizeDesktopServerBoot({
    proc: { id: "child" }, port: 8799, probe,
    identity: { outcome: "ready", earlyListener: true },
    capability: pair,
    isCurrent: () => true,
    sleep: async () => {},
    confirm: async () => true,
    onChildReadable: (proc) => readable.push(proc.id),
  });
  assert.equal(identity.outcome, "ready");
  assert.deepEqual(readable, [], "the window opens before the server can read a message");
  resolveProbe({ outcome: "ready" });
  await drain();
  assert.deepEqual(readable, ["child"]);
});

test("a confirmed capability leaves a health-ready boot ready, and a shutdown is not a refusal", async () => {
  const confirmed = await authorizeDesktopServerBoot({
    proc: {}, port: 8799,
    probe: Promise.resolve({ outcome: "ready" }),
    identity: { outcome: "ready" },
    capability: pair,
    isCurrent: () => true,
    confirm: async () => true,
  });
  assert.equal(confirmed.outcome, "ready");

  let asked = 0;
  const quitting = await authorizeDesktopServerBoot({
    proc: {}, port: 8799,
    probe: Promise.resolve({ outcome: "ready" }),
    identity: { outcome: "ready" },
    capability: pair,
    isCurrent: () => true,
    shuttingDown: () => true,
    confirm: async () => { asked += 1; return false; },
  });
  assert.equal(asked, 1);
  assert.equal(quitting.outcome, "ready", "an app on its way out does not fail its boot over an acknowledgement");

  const gone = await authorizeDesktopServerBoot({
    proc: {}, port: 8799,
    probe: Promise.resolve({ outcome: "ready" }),
    identity: { outcome: "foreign-owner" },
    capability: pair,
    isCurrent: () => true,
    confirm: async () => { asked += 1; return true; },
  });
  assert.equal(gone.outcome, "foreign-owner");
  assert.equal(asked, 1, "a boot that never got ready asks for nothing");
});

// The early-listener ask runs in the background, and its repeat is a timer the
// tests hand themselves: `isCurrent` stands for the child still being the current
// server, which the supervisor drops the moment it exits. Drain the settled
// promises, then the background ask has run as far as the fake child lets it.
async function drain() {
  for (let i = 0; i < 20; i += 1) await new Promise((resolve) => setImmediate(resolve));
}

test("the early-listener boot opens the window now and confirms the capability once health lands", async () => {
  let resolveProbe;
  const probe = new Promise((resolve) => { resolveProbe = resolve; });
  const asked = [];
  const lines = [];
  let current = true;
  const identity = await authorizeDesktopServerBoot({
    proc: {}, port: 8799, probe,
    identity: { outcome: "ready", earlyListener: true },
    capability: pair,
    isCurrent: () => current,
    log: (line) => lines.push(line),
    sleep: async () => { current = false; },
    confirm: async () => { asked.push("asked"); return false; },
  });
  assert.equal(identity.outcome, "ready", "the window is not held back while the server loads");
  assert.deepEqual(asked, [], "and nothing is asked before the child can read a message");

  resolveProbe({ outcome: "ready" });
  await drain();
  assert.deepEqual(asked, ["asked"], "the capability goes as soon as the server reports ready");
  assert.match(lines.join("\n"), /has not confirmed desktop authorization/);
});

test("an early-listener boot whose server never answers health still gets the capability", async () => {
  const asked = [];
  const sleeps = [];
  let current = true;
  const identity = await authorizeDesktopServerBoot({
    proc: {}, port: 8799,
    probe: Promise.resolve({ outcome: "timeout", waitedMs: 60_000 }),
    identity: { outcome: "ready", earlyListener: true },
    capability: pair,
    // A health timeout is a slow boot, not a child that cannot read: the ask goes
    // anyway, and comes back on its interval until the child stops being current.
    isCurrent: () => current,
    sleep: async (ms) => {
      sleeps.push(ms);
      if (sleeps.length === 2) current = false;
    },
    confirm: async (_proc, capability) => { asked.push(capability.token); return false; },
  });
  assert.equal(identity.outcome, "ready", "a slow boot still opens its window");
  await drain();
  assert.deepEqual(asked, [token, token], "the capability is asked, and asked again, while the child lives");
  assert.deepEqual(sleeps, [DESKTOP_AUTH_RETRY_INTERVAL_MS, DESKTOP_AUTH_RETRY_INTERVAL_MS]);
  assert.equal(current, false, "and the ask stops with the child, without waiting for an answer");
});

test("the early-listener ask repeats until the child answers, and the refusal is said once", async () => {
  const asked = [];
  const lines = [];
  await authorizeDesktopServerBoot({
    proc: {}, port: 8799,
    probe: Promise.resolve({ outcome: "timeout", waitedMs: 60_000 }),
    identity: { outcome: "ready", earlyListener: true },
    capability: pair,
    isCurrent: () => true,
    log: (line) => lines.push(line),
    sleep: async () => {},
    confirm: async () => {
      asked.push("asked");
      return asked.length === 3;
    },
  });
  await drain();
  assert.equal(asked.length, 3, "the ask stops the moment the server says it took the capability");
  assert.equal(lines.filter((line) => /has not confirmed desktop authorization/.test(line)).length, 1, "one line, not one per repeat");
});

test("the early-listener ask stops when the app quits, or when the probe saw the child exit", async () => {
  const quitting = [];
  let appQuitting = false;
  await authorizeDesktopServerBoot({
    proc: {}, port: 8799,
    probe: Promise.resolve({ outcome: "ready" }),
    identity: { outcome: "ready", earlyListener: true },
    capability: pair,
    isCurrent: () => true,
    shuttingDown: () => appQuitting,
    sleep: async () => { appQuitting = true; },
    confirm: async () => { quitting.push("asked"); return false; },
  });
  const gone = [];
  await authorizeDesktopServerBoot({
    proc: {}, port: 8799,
    probe: Promise.resolve({ outcome: "exited" }),
    identity: { outcome: "ready", earlyListener: true },
    capability: pair,
    isCurrent: () => true,
    sleep: async () => {},
    confirm: async () => { gone.push("asked"); return false; },
  });
  await drain();
  assert.deepEqual(quitting, ["asked"], "an app on its way out stops asking");
  assert.deepEqual(gone, [], "and a child that is gone is not asked at all");
});

test("re-sends the capability pair and waits for the child's acknowledgement", async () => {
  const child = new EventEmitter();
  const sent = [];
  child.postMessage = (message) => {
    sent.push(message);
    child.emit("message", ownerAccepted);
  };

  assert.equal(await confirmDesktopAuthorization(child, ownerCapability), true);
  assert.deepEqual(sent, [{
    type: "openmausbot:desktop-mutation-token",
    token: ownerCapability.token,
    companionToken: ownerCapability.companionToken,
  }]);
  assert.equal(child.listenerCount("message"), 0);
  assert.equal(child.listenerCount("exit"), 0);
});

test("the acknowledgement listener is on the child before its credential is sent", async () => {
  const child = new EventEmitter();
  const listeningBeforeSend = [];
  child.postMessage = () => listeningBeforeSend.push(child.listenerCount("message"));
  await confirmDesktopAuthorization(child, ownerCapability);
  assert.deepEqual(listeningBeforeSend, [1]);
});

test("another child's answer or an unrelated message confirms nothing", async () => {
  const child = new EventEmitter();
  const other = new EventEmitter();
  child.postMessage = () => {
    other.emit("message", ownerAccepted);
    child.emit("message", { type: "health-ready" });
  };

  assert.equal(await confirmDesktopAuthorization(child, ownerCapability), false);
  child.emit("message", ownerAccepted);
  assert.equal(child.listenerCount("message"), 0);
  assert.equal(child.listenerCount("exit"), 0);
});

test("a child that exits, or cannot receive its credential, fails closed", async () => {
  const exited = new EventEmitter();
  exited.postMessage = () => exited.emit("exit", 1);
  const disconnected = new EventEmitter();
  disconnected.postMessage = () => { throw new Error("closed pipe"); };

  for (const child of [exited, disconnected]) {
    assert.equal(await confirmDesktopAuthorization(child, ownerCapability), false);
    assert.equal(child.listenerCount("message"), 0);
    assert.equal(child.listenerCount("exit"), 0);
  }
  assert.match(bootFailureMessage(8799, { outcome: "owner-auth-unavailable" }), /could not confirm desktop authorization/);
});

test("only a timed-out boot that still owns its child is kept (#6833)", () => {
  const alive = { exited: false, current: true, shuttingDown: false, paused: false };
  assert.equal(keepSlowBootChild({ outcome: "timeout" }, alive), true);
  assert.equal(keepSlowBootChild({ outcome: "timeout", waitedMs: 60_000 }, alive), true);
  // A child that already exited, a switch that paused recovery, or a quit in
  // progress must still be reaped. So must every failure that is not "still starting".
  assert.equal(keepSlowBootChild({ outcome: "timeout" }, { ...alive, exited: true }), false);
  assert.equal(keepSlowBootChild({ outcome: "timeout" }, { ...alive, current: false }), false);
  assert.equal(keepSlowBootChild({ outcome: "timeout" }, { ...alive, shuttingDown: true }), false);
  assert.equal(keepSlowBootChild({ outcome: "timeout" }, { ...alive, paused: true }), false);
  for (const outcome of ["exited", "foreign-owner", "owner-auth-unavailable", "ready"]) {
    assert.equal(keepSlowBootChild({ outcome }, alive), false, outcome);
  }
  assert.equal(keepSlowBootChild(undefined, alive), false);
  assert.equal(keepSlowBootChild({ outcome: "timeout" }), false);
});

const OUR_BODY = () => ({ app: "openmausbot", pid: 4242, static: true });

function okFetch({ body = OUR_BODY(), status = 200 } = {}) {
  return async () => ({
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  });
}

test("returns ready when our own child answers with its identity", async () => {
  const outcome = await pollServerIdentity({
    port: 8799,
    pid: () => 4242,
    bootTimeoutMs: 5_000,
    fetchImpl: okFetch(),
  });
  assert.equal(outcome.outcome, "ready");
});

test("still returns ready for a server that answers app sagax (0.8.190)", async () => {
  // The desktop launches and probes in one upgrade step; a 0.8.190 child that
  // answered the product name as `app` must not be reaped as a foreign owner.
  const outcome = await pollServerIdentity({
    port: 8799,
    pid: () => 4242,
    bootTimeoutMs: 5_000,
    fetchImpl: okFetch({ body: { app: "sagax", pid: 4242, static: true } }),
  });
  assert.equal(outcome.outcome, "ready");
});

test("a never-completing /api/health cannot wedge the launcher past the boot budget", async () => {
  // Hangs until the probe aborts it, exactly like a server that accepts the
  // connection but never writes a response.
  const hangUntilAborted = async (_url, { signal }) =>
    new Promise((_resolve, reject) => {
      signal?.addEventListener("abort", () => reject(signal.reason));
    });
  const startedAt = Date.now();
  const outcome = await pollServerIdentity({
    port: 8799,
    pid: () => 4242,
    bootTimeoutMs: 300,
    fetchImpl: hangUntilAborted,
  });
  assert.equal(outcome.outcome, "timeout");
  assert.ok(Date.now() - startedAt < 5_000, "must bail out well before an unbounded wait");
});

test("a non-2xx health response is a foreign owner, reported without waiting out the budget", async () => {
  let attempts = 0;
  const fetchImpl = async () => {
    attempts += 1;
    return { ok: false, status: 503, json: async () => null };
  };
  const startedAt = Date.now();
  const outcome = await pollServerIdentity({
    port: 18799,
    pid: () => 4242,
    bootTimeoutMs: 60_000,
    fetchImpl,
  });
  assert.equal(outcome.outcome, "foreign-owner");
  assert.equal(attempts, 1);
  assert.ok(Date.now() - startedAt < 1_000);
});

test("a non-JSON body on an HTTP response counts as a foreign owner too", async () => {
  const outcome = await pollServerIdentity({
    port: 28799,
    pid: () => 4242,
    bootTimeoutMs: 60_000,
    fetchImpl: async () => ({ ok: true, status: 200, json: async () => "not json-shaped" }),
  });
  assert.equal(outcome.outcome, "foreign-owner");
});

test("an incomplete response body that reaches the deadline is a timeout", async () => {
  let atDeadline = false;
  const outcome = await pollServerIdentity({
    port: 28799,
    pid: () => 4242,
    bootTimeoutMs: 1_000,
    now: () => (atDeadline ? 1_000 : 0),
    fetchImpl: async () => ({
      ok: true,
      status: 200,
      json: async () => {
        atDeadline = true;
        throw new DOMException("body aborted", "AbortError");
      },
    }),
  });
  assert.equal(outcome.outcome, "timeout");
});

test("an identity mismatch (same payload shape, wrong pid) stays foreign", async () => {
  const outcome = await pollServerIdentity({
    port: 8799,
    pid: () => 4242,
    bootTimeoutMs: 5_000,
    fetchImpl: okFetch({ body: { app: "openmausbot", pid: 999, static: true } }),
  });
  assert.equal(outcome.outcome, "foreign-owner");
});

test("a response that lands after the deadline never returns ready", async () => {
  // The clock crosses the budget while the matching response is in flight.
  let reads = 0;
  const now = () => [0, 0, 1_001][Math.min(reads++, 2)];
  const outcome = await pollServerIdentity({
    port: 8799,
    pid: () => 4242,
    bootTimeoutMs: 1_000,
    now,
    sleep: async () => {},
    fetchImpl: okFetch(),
  });
  assert.equal(outcome.outcome, "timeout");
});

test("connection failures keep retrying until the budget runs out", async () => {
  let attempts = 0;
  const refused = async () => {
    attempts += 1;
    throw new Error("ECONNREFUSED");
  };
  const outcome = await pollServerIdentity({
    port: 8799,
    pid: () => 4242,
    bootTimeoutMs: 1_500,
    fetchImpl: refused,
    sleep: async () => {},
  });
  assert.equal(outcome.outcome, "timeout");
  assert.ok(attempts >= 2, `expected several polls, saw ${attempts}`);
});

test("reports exit instead of polling after the child has died", async () => {
  let attempts = 0;
  const outcome = await pollServerIdentity({
    port: 8799,
    pid: () => 4242,
    bootTimeoutMs: 5_000,
    isExited: () => true,
    fetchImpl: async () => {
      attempts += 1;
      throw new Error("should not be reached");
    },
  });
  assert.equal(outcome.outcome, "exited");
  assert.equal(attempts, 0);
});

test("regression: a pid read before the spawn event must not doom our own child", async () => {
  // Mirrors the packaged-app smoke failure: Electron's utilityProcess assigns
  // proc.pid on the async `spawn` event, so a value captured at fork() time is
  // undefined while the child is already binding its port. The first probe is
  // refused (still booting), the second gets our child's real identity — and
  // the pid getter now reports the spawned pid. A pid *value* captured at
  // fork time turned this exact sequence into "foreign-owner" + a reaped
  // healthy child.
  let spawned = false;
  let calls = 0;
  const fetchImpl = async () => {
    calls += 1;
    if (calls === 1) throw new Error("ECONNREFUSED");
    return { ok: true, status: 200, json: async () => ({ app: "openmausbot", pid: 4242, static: true }) };
  };
  const outcome = await pollServerIdentity({
    port: 8799,
    pid: () => (spawned ? 4242 : undefined),
    bootTimeoutMs: 5_000,
    sleep: async () => {
      spawned = true; // the spawn event lands while we back off between polls
    },
    fetchImpl,
  });
  assert.equal(outcome.outcome, "ready");
  assert.equal(calls, 2);
});

test("an answer that arrives while the pid is still unknown is a foreign owner", async () => {
  // A child that has not spawned yet cannot be listening; if somebody
  // answers anyway, it is genuinely not ours.
  const outcome = await pollServerIdentity({
    port: 8799,
    pid: () => undefined,
    bootTimeoutMs: 5_000,
    fetchImpl: okFetch(),
  });
  assert.equal(outcome.outcome, "foreign-owner");
});

// A fake clock that only moves when the probe sleeps or a fetch costs time, so
// the poll schedule is asserted exactly instead of against a loaded machine.
function fakeClock() {
  const clock = { t: 0, sleeps: [] };
  clock.now = () => clock.t;
  clock.sleep = async (ms) => {
    clock.sleeps.push({ at: clock.t, ms });
    clock.t += ms;
  };
  return clock;
}

test("a server that binds shortly after fork is noticed within one fast poll", async () => {
  // Typical packaged boot: the child listens a couple hundred ms after fork.
  // A flat 500 ms back-off only noticed it on the next poll, ~285 ms late.
  const listensAt = 215;
  const clock = fakeClock();
  const fetchImpl = async () => {
    clock.t += 1;
    if (clock.t < listensAt) throw new Error("ECONNREFUSED");
    return { ok: true, status: 200, json: async () => OUR_BODY() };
  };
  const outcome = await pollServerIdentity({
    port: 8799,
    pid: () => 4242,
    bootTimeoutMs: 60_000,
    now: clock.now,
    sleep: clock.sleep,
    fetchImpl,
  });
  assert.equal(outcome.outcome, "ready");
  assert.ok(
    outcome.latencyMs - listensAt <= BOOT_PROBE_FAST_INTERVAL_MS + 1,
    `noticed ${outcome.latencyMs - listensAt} ms after the server listened`,
  );
});

test("polls fast during the usual boot window, then falls back to the slow interval", async () => {
  const clock = fakeClock();
  const bootTimeoutMs = BOOT_PROBE_FAST_WINDOW_MS + 3 * BOOT_PROBE_INTERVAL_MS;
  const outcome = await pollServerIdentity({
    port: 8799,
    pid: () => 4242,
    bootTimeoutMs,
    now: clock.now,
    sleep: clock.sleep,
    fetchImpl: async () => {
      throw new Error("ECONNREFUSED");
    },
  });
  assert.equal(outcome.outcome, "timeout");
  const early = clock.sleeps.filter(({ at }) => at < BOOT_PROBE_FAST_WINDOW_MS);
  const late = clock.sleeps.filter(({ at }) => at >= BOOT_PROBE_FAST_WINDOW_MS);
  assert.ok(early.length > 0 && early.every(({ ms }) => ms === BOOT_PROBE_FAST_INTERVAL_MS));
  assert.deepEqual(
    late.map(({ ms }) => ms),
    [BOOT_PROBE_INTERVAL_MS, BOOT_PROBE_INTERVAL_MS, BOOT_PROBE_INTERVAL_MS],
  );
});

test("each probe's abort timer is the remaining boot budget, not the poll interval", async (t) => {
  // A slow but healthy /api/health must not be cut off just because polling
  // got faster: the per-fetch timeout stays tied to the wall-clock deadline.
  const timeout = t.mock.method(AbortSignal, "timeout");
  const clock = fakeClock();
  const bootTimeoutMs = 1_000;
  const remainingAtFetch = [];
  const outcome = await pollServerIdentity({
    port: 8799,
    pid: () => 4242,
    bootTimeoutMs,
    now: clock.now,
    sleep: clock.sleep,
    fetchImpl: async () => {
      remainingAtFetch.push(bootTimeoutMs - clock.t);
      throw new Error("ECONNREFUSED");
    },
  });
  assert.equal(outcome.outcome, "timeout");
  assert.ok(remainingAtFetch.length > 1);
  assert.deepEqual(
    timeout.mock.calls.map((call) => call.arguments[0]),
    remainingAtFetch,
  );
});

test("a child that says it is listening gets the grace before it times out", async () => {
  const startedAt = Date.now();
  // Answers only after the plain budget, like a listening server too loaded to reply.
  const lateFetch = async (...args) => {
    if (Date.now() - startedAt < 400) throw new Error("ECONNREFUSED");
    return okFetch()(...args);
  };
  const probe = (listening) => pollServerIdentity({
    port: 8799, pid: () => 4242, bootTimeoutMs: 200, listeningGraceMs: 2_000,
    isListening: () => listening, fetchImpl: lateFetch,
  });
  const plain = await probe(false);
  assert.equal(plain.outcome, "timeout");
  assert.ok(plain.waitedMs >= 200);
  assert.equal(
    bootFailureMessage(8799, { outcome: "timeout", waitedMs: 240_000 }),
    "child on port 8799 did not answer /api/health within 240s",
  );
  assert.equal((await probe(true)).outcome, "ready");
});

test("the listening line is heard when stdout splits it across chunks", () => {
  const listening = listeningSignal();
  listening.hear("boot… openmausbot ser");
  assert.equal(listening.heard(), false);
  listening.hear("ver on http://127.0.0.1:8799\n");
  assert.equal(listening.heard(), true);
  listening.hear("later output");
  assert.equal(listening.heard(), true);
  const quiet = listeningSignal();
  quiet.hear("nothing to see");
  assert.equal(quiet.heard(), false);
});

test("an answer in flight when the child starts listening gets the grace", async () => {
  let listening = false;
  // The answer lands after the plain budget; the child says it is listening meanwhile.
  const slowAnswer = async (...args) => {
    setTimeout(() => { listening = true; }, 50);
    await new Promise((resolve) => setTimeout(resolve, 300));
    return okFetch()(...args);
  };
  const outcome = await pollServerIdentity({
    port: 8799, pid: () => 4242, bootTimeoutMs: 1_000, listeningGraceMs: 2_000,
    isListening: () => listening, fetchImpl: slowAnswer,
    now: (() => { const t0 = Date.now(); return () => t0 + (Date.now() - t0) * 5; })(),
  });
  assert.equal(outcome.outcome, "ready");
});
