import assert from "node:assert/strict";
import test from "node:test";
import { createMachineWorker, MODEL_LIST_STALE_READS, publishEngines, readMachineIdentity } from "./machine-worker.mjs";

test("publishEngines lists models and does not copy a key", () => {
  const engines = publishEngines([
    {
      instanceId: "pi",
      displayName: "pi",
      driverKind: "piAgent",
      snapshot: { state: "available" },
      models: { default: "qwen", options: [{ id: "qwen", label: "Qwen" }] },
      config: { apiKey: "secret-value" },
    },
    { instanceId: "down", snapshot: { state: "unavailable" }, models: { options: [{ id: "x", label: "X" }] } },
  ]);
  assert.deepEqual(engines, [{
    instanceId: "pi",
    label: "pi",
    driverKind: "piAgent",
    models: [{ id: "qwen", label: "Qwen" }],
  }]);
  assert.equal(JSON.stringify(engines).includes("secret-value"), false);
});

test("readMachineIdentity keeps one device id", () => {
  const files = new Map();
  const deps = {
    readFileSync: (file) => {
      if (!files.has(file)) throw new Error("missing");
      return files.get(file);
    },
    writeFileSync: (file, text) => files.set(file, text),
    mkdirSync: () => undefined,
    hostname: () => "Studio.local",
    random: () => "abc123",
  };
  const first = readMachineIdentity("/tmp/machine-worker.json", deps);
  const second = readMachineIdentity("/tmp/machine-worker.json", deps);
  assert.equal(first.deviceId, "computer-abc123");
  assert.equal(second.deviceId, first.deviceId);
  assert.equal(first.name, "Studio");
});

test("a cycle registers this computer and posts the reply", async () => {
  const calls = [];
  const worker = createMachineWorker({
    origins: () => ["https://org.example.test"],
    localOrigin: () => "http://127.0.0.1:8799",
    identity: () => ({ deviceId: "laptop", name: "Studio" }),
    engines: async () => [{ instanceId: "pi", label: "pi", models: [{ id: "qwen", label: "Qwen" }] }],
    waitMs: 0,
    log: () => undefined,
    fetchOrg: async (url, init) => {
      calls.push([init?.method ?? "GET", url, init?.body ?? ""]);
      if (url.endsWith("/pull")) return json({ ids: ["m1"], turns: [{ messageId: "m1", botId: "desk" }] });
      if (url.includes("/turns/m1")) {
        if ((init?.method ?? "GET") === "GET") {
          return json({
            prompt: "salut",
            model: { instanceId: "pi", model: "qwen" },
            botId: "desk",
            bot: { id: "desk", name: "Desk", soul: "Be brief." },
            history: [],
            approvals: [],
          });
        }
        return json({ ok: true });
      }
      return json({ worker: { deviceId: "laptop" } });
    },
    fetchLocal: async () => ({
      ok: true,
      body: null,
      text: async () => "data: {\"kind\":\"reply\",\"text\":\"bonjour\",\"runId\":\"abc\"}\n\ndata: {\"kind\":\"done\",\"runId\":\"abc\"}\n\n",
    }),
  });
  await worker.cycle();
  const register = calls.find((call) => call[0] === "POST" && call[1] === "https://org.example.test/api/workers");
  assert.equal(JSON.parse(register[2]).deviceId, "laptop");
  assert.equal(JSON.parse(register[2]).engines[0].instanceId, "pi");
  assert.equal(calls.some((call) => call[0] === "POST" && String(call[2]).includes("\"kind\":\"reply\"")), true);
  assert.equal(calls.some((call) => String(call[1]).includes("ada@")), false);
});

function json(body) {
  return { ok: true, json: async () => body, text: async () => JSON.stringify(body) };
}

test("worker retries back off per origin, reset after recovery and leave other servers running", async () => {
  let now = 0;
  let down = true;
  const calls = [];
  const logs = [];
  const worker = createMachineWorker({
    origins: () => ["https://offline.example.test", "https://ready.example.test"],
    localOrigin: () => "http://127.0.0.1:8799",
    identity: () => ({ deviceId: "laptop", name: "Studio" }),
    engines: async () => [], now: () => now, random: () => 0, log: (line) => logs.push(line),
    fetchLocal: async () => assert.fail("no local turn is due"),
    fetchOrg: async (url) => {
      calls.push(url);
      if (down && url.startsWith("https://offline.")) throw new Error("offline");
      return json(url.endsWith("/pull") ? { turns: [] } : {});
    },
  });
  const attempts = () => calls.filter((url) => url === "https://offline.example.test/api/workers").length;
  await worker.cycle();
  now = 4_999;
  await worker.cycle();
  assert.equal(attempts(), 1);
  now = 5_000;
  await worker.cycle();
  now = 14_999;
  await worker.cycle();
  assert.equal(attempts(), 2);
  assert.equal(logs.length, 2, "skipped retries do not repeat the error log");
  assert.equal(calls.filter((url) => url === "https://ready.example.test/api/workers").length, 4);
  down = false;
  now = 15_000;
  await worker.cycle();
  down = true;
  await worker.cycle();
  assert.equal(attempts(), 4);
  now = 20_000;
  await worker.cycle();
  assert.equal(attempts(), 5, "recovery starts the next backoff at five seconds");
});

for (const status of [401, 403, 404]) {
  test(`worker pauses a server that refuses registration or polling (${status})`, async () => {
    for (const refusedRoute of ["register", "pull"]) {
      let now = 0;
      let attempts = 0;
      const worker = createMachineWorker({
        origins: () => ["https://example.test"], localOrigin: () => "http://127.0.0.1:8799",
        identity: () => ({ deviceId: "laptop", name: "Studio" }), engines: async () => [],
        now: () => now, random: () => 0,
        fetchLocal: async () => assert.fail("no local turn is due"),
        fetchOrg: async (url) => {
          const registration = url.endsWith("/workers");
          if (registration) attempts++;
          return (registration ? refusedRoute === "register" : refusedRoute === "pull")
            ? { ok: false, status } : json({});
        },
      });
      await worker.cycle();
      now = 59_999;
      await worker.cycle();
      assert.equal(attempts, 1, refusedRoute);
      now = 60_000;
      await worker.cycle();
      assert.equal(attempts, 2, refusedRoute);
    }
  });
}

test("removing an origin drops its retry state", async () => {
  let origins = ["https://example.test"];
  let attempts = 0;
  const worker = createMachineWorker({
    origins: () => origins, localOrigin: () => "http://127.0.0.1:8799",
    identity: () => ({ deviceId: "laptop", name: "Studio" }), engines: async () => [],
    now: () => 0, random: () => 0,
    fetchOrg: async () => { attempts++; return { ok: false, status: 401 }; },
    fetchLocal: async () => assert.fail("no local turn is due"),
  });
  await worker.cycle();
  origins = [];
  await worker.cycle();
  origins = ["https://example.test"];
  await worker.cycle();
  assert.equal(attempts, 2, "a newly reconnected origin retries immediately");
});

function localTurnFixture(fetchLocal) {
  const notices = [];
  const worker = createMachineWorker({
    origins: () => ["https://example.test"], localOrigin: () => "http://127.0.0.1:8799",
    identity: () => ({ deviceId: "laptop", name: "Studio" }), engines: async () => [],
    fetchLocal,
    fetchOrg: async (url, options) => {
      if (url.endsWith("/pull")) return json({ turns: [{ messageId: "m1", botId: "desk" }] });
      if (url.includes("/turns/m1") && options?.method !== "POST") return json({ prompt: "Hello", model: {}, botId: "desk" });
      if (url.includes("/turns/m1") && options?.method === "POST") {
        assert.equal(options.signal.aborted, false, "failure delivery outlives the stopped local request");
        notices.push(JSON.parse(options.body));
      }
      return json({});
    },
  });
  return { worker, notices };
}

for (const failure of ["connection", "stream", "empty", "status"]) {
  test(`a local ${failure} failure settles the claimed organization turn`, async () => {
    const { worker, notices } = localTurnFixture(async () => {
      if (failure === "connection") throw new Error("local server is down");
      if (failure === "status") return { ok: false, status: 503 };
      if (failure === "empty") return new Response("");
      return new Response(new ReadableStream({ start(controller) { controller.error(new Error("local server restarted")); } }));
    });
    await worker.cycle();
    assert.deepEqual(notices.map((notice) => notice.kind), ["failed"]);
    assert.match(notices[0].text, /could not finish/);
  });
}

test("stopping cancels a local turn and an immediate restart waits for its failure delivery", async () => {
  let entered;
  let active = new Promise((resolve) => { entered = resolve; });
  const signals = [];
  const { worker, notices } = localTurnFixture(async (_url, options) => {
    signals.push(options.signal);
    entered();
    return new Promise((_resolve, reject) => options.signal.addEventListener("abort", () => reject(options.signal.reason), { once: true }));
  });
  const first = worker.start();
  await active;
  const stopping = worker.stop();
  active = new Promise((resolve) => { entered = resolve; });
  const restarted = worker.start();
  await stopping;
  await active;
  assert.equal(signals[0].aborted, true);
  assert.equal(signals[1].aborted, false);
  await worker.stop();
  await Promise.all([first, restarted]);
  assert.deepEqual(notices.map((notice) => notice.kind), ["failed", "failed"]);
});

test("a newer stop cancels a restart queued while an interrupted turn settles", async () => {
  let entered;
  const active = new Promise((resolve) => { entered = resolve; });
  let starts = 0;
  const { worker } = localTurnFixture(async (_url, options) => {
    starts++;
    entered();
    return new Promise((_resolve, reject) => options.signal.addEventListener("abort", () => reject(options.signal.reason), { once: true }));
  });
  const first = worker.start();
  await active;
  void worker.stop();
  const restarted = worker.start();
  await worker.stop();
  await Promise.all([first, restarted]);
  assert.equal(starts, 1);
});

// #5968: an organization server keeps its registrations in memory. This
// fake does the same, so a restart forgets every computer.
function organizationServer() {
  const state = { registered: new Map(), mode: "up", registrations: 0 };
  const refuse = (status) => ({ ok: false, status, json: async () => ({}) });
  return {
    state,
    restart() { state.registered.clear(); },
    fetch: async (url, init) => {
      if (state.mode === "frozen") {
        return new Promise((_resolve, reject) => {
          init.signal.addEventListener("abort", () => reject(new Error("This operation was aborted")), { once: true });
        });
      }
      if (state.mode === "down") return refuse(503);
      if (state.mode === "network") throw new Error("net::ERR_NETWORK_CHANGED");
      const body = init?.body ? JSON.parse(init.body) : {};
      if (url.endsWith("/api/workers")) {
        state.registrations++;
        const before = state.registered.get(body.deviceId);
        state.registered.set(body.deviceId, { engines: body.engines ?? before?.engines ?? [] });
        return json({ worker: { deviceId: body.deviceId } });
      }
      const device = /\/api\/workers\/([\w-]+)\/pull$/.exec(url)?.[1];
      if (device && !state.registered.has(device)) return refuse(409);
      return json({ turns: [] });
    },
  };
}

const demoEngines = [{ instanceId: "pi", label: "pi", models: [{ id: "demo", label: "Demo" }] }];

for (const outage of ["down", "network", "frozen"]) {
  test(`a registration refused while the server is ${outage} ends registered once it is healthy`, async () => {
    const server = organizationServer();
    let now = 0;
    const logs = [];
    const worker = createMachineWorker({
      origins: () => ["https://org.example.test"], localOrigin: () => "http://127.0.0.1:8799",
      identity: () => ({ deviceId: "demo-computer", name: "Demo" }), engines: async () => demoEngines,
      now: () => now, random: () => 0, waitMs: 0, requestTimeoutMs: 20, log: (line) => logs.push(line),
      fetchLocal: async () => assert.fail("no local turn is due"),
      fetchOrg: server.fetch,
    });
    server.state.mode = outage;
    // two hours of an outage, one attempt a minute at most
    for (let minute = 0; minute < 120; minute++) {
      now = minute * 60_000;
      await worker.cycle();
    }
    assert.equal(server.state.registered.size, 0);
    assert.ok(logs.length >= 100, "it never gives up asking");
    server.state.mode = "up";
    now += 60_000;
    await worker.cycle();
    assert.deepEqual(server.state.registered.get("demo-computer"), { engines: demoEngines });
  });
}

test("a server restart while this computer is registered ends registered again without an app restart", async () => {
  const server = organizationServer();
  let now = 0;
  const worker = createMachineWorker({
    origins: () => ["https://org.example.test"], localOrigin: () => "http://127.0.0.1:8799",
    identity: () => ({ deviceId: "demo-computer", name: "Demo" }), engines: async () => demoEngines,
    now: () => now, random: () => 0, waitMs: 0,
    fetchLocal: async () => assert.fail("no local turn is due"),
    fetchOrg: async (url, init) => {
      // the restart lands between this computer's registration and its pull
      if (url.endsWith("/pull") && server.state.registrations === 2) server.restart();
      return server.fetch(url, init);
    },
  });
  await worker.cycle();
  assert.equal(server.state.registered.has("demo-computer"), true);
  await worker.cycle();
  assert.equal(server.state.registered.has("demo-computer"), false, "the server forgot it");
  now = 5_000;
  await worker.cycle();
  assert.equal(server.state.registered.has("demo-computer"), true, "registered again five seconds later, not a minute or more");
});

test("the loop survives a cycle that throws and registers on the next one", async () => {
  const server = organizationServer();
  let reads = 0;
  const logs = [];
  const worker = createMachineWorker({
    origins: () => ["https://org.example.test"], localOrigin: () => "http://127.0.0.1:8799",
    identity: () => {
      if (reads++ === 0) throw new Error("the identity file could not be written");
      return { deviceId: "demo-computer", name: "Demo" };
    },
    engines: async () => demoEngines, waitMs: 0, log: (line) => logs.push(line),
    fetchLocal: async () => assert.fail("no local turn is due"),
    fetchOrg: async (url, init) => {
      const answer = await server.fetch(url, init);
      if (url.endsWith("/pull")) void worker.stop();
      return answer;
    },
  });
  await worker.start();
  assert.deepEqual(logs, ["machine worker: the identity file could not be written"]);
  assert.equal(server.state.registered.has("demo-computer"), true);
});

test("a model list this computer could not read is unknown, then ages out", async () => {
  const server = organizationServer();
  const logs = [];
  let local = "ready";
  const worker = createMachineWorker({
    origins: () => ["https://org.example.test"], localOrigin: () => "http://127.0.0.1:8799",
    identity: () => ({ deviceId: "demo-computer", name: "Demo" }),
    waitMs: 0, requestTimeoutMs: 20, log: (line) => logs.push(line),
    fetchLocal: async (url, init) => {
      assert.equal(url, "http://127.0.0.1:8799/api/instances");
      if (local === "refused") return { ok: false, status: 500 };
      if (local === "silent") {
        return new Promise((_resolve, reject) => {
          init.signal.addEventListener("abort", () => reject(new Error("This operation was aborted")), { once: true });
        });
      }
      return json({ instances: local === "none" ? [] : [{ instanceId: "pi", displayName: "pi", snapshot: { state: "available" }, models: { options: [{ id: "demo", label: "Demo" }] } }] });
    },
    fetchOrg: server.fetch,
  });
  assert.equal(MODEL_LIST_STALE_READS, 3, "the failure ladder below is written for this many reads");
  await worker.cycle();
  assert.deepEqual(server.state.registered.get("demo-computer"), { engines: demoEngines });
  // A list that could not be read is unknown, never empty: the models the
  // organization already shows stay while the local server restarts.
  for (const failure of ["refused", "silent"]) {
    local = failure;
    await worker.cycle();
    assert.deepEqual(server.state.registered.get("demo-computer"), { engines: demoEngines }, failure);
  }
  assert.deepEqual(logs, [
    "machine worker: this computer's models could not be listed (status 500)",
    "machine worker: this computer's models could not be listed (This operation was aborted)",
  ]);
  // The third read in a row that could not answer ages the kept list out: the
  // computer stops advertising a model it may no longer serve (#5994).
  local = "refused";
  await worker.cycle();
  assert.deepEqual(server.state.registered.get("demo-computer"), { engines: [] }, "a kept list past its reads is published as none");
  assert.deepEqual(logs, [
    "machine worker: this computer's models could not be listed (status 500)",
    "machine worker: this computer's models could not be listed (This operation was aborted)",
    "machine worker: this computer's models could not be listed (status 500)",
    "machine worker: the model list kept from this computer is too old to publish, so it publishes none",
  ]);
  // A read that answers brings the models back on the next check-in.
  local = "ready";
  await worker.cycle();
  assert.deepEqual(server.state.registered.get("demo-computer"), { engines: demoEngines });
  local = "none";
  await worker.cycle();
  await worker.cycle();
  assert.deepEqual(server.state.registered.get("demo-computer"), { engines: [] }, "a list it did read replaces the old one");
  assert.equal(logs.at(-1), "machine worker: no model is ready on this computer, so it publishes none");
  assert.equal(logs.length, 5, "said once, not at every cycle");
});

// #6019: a turn held for this computer must leave a trace on both sides. These
// tests read the app's own log lines and the words the conversation gets.
const sseTurn = (events) => new Response(new ReadableStream({
  start(controller) {
    for (const event of events) controller.enqueue(new TextEncoder().encode(`data: ${JSON.stringify(event)}\n\n`));
    controller.close();
  },
}), { headers: { "content-type": "text/event-stream" } });

function loggedTurnWorker({ fetchLocal, fetchTurn, runTimeoutMs }) {
  const logs = [];
  const notices = [];
  const worker = createMachineWorker({
    origins: () => ["https://example.test"], localOrigin: () => "http://127.0.0.1:8799",
    identity: () => ({ deviceId: "laptop", name: "Studio" }), engines: async () => [],
    log: (line) => logs.push(line),
    ...(runTimeoutMs !== undefined ? { runTimeoutMs } : {}),
    fetchLocal,
    fetchOrg: async (url, options) => {
      if (url.endsWith("/pull")) return json({ turns: [{ messageId: "m1", botId: "desk" }] });
      if (url.includes("/turns/m1") && options?.method === "POST") { notices.push(JSON.parse(options.body)); return json({}); }
      if (url.includes("/turns/m1")) return fetchTurn ?? json({ prompt: "Hello", model: { instanceId: "pi", model: "demo" }, botId: "desk" });
      return json({});
    },
  });
  return { worker, logs, notices };
}

test("a computer's turn writes one line per step of it", async () => {
  const { worker, logs, notices } = loggedTurnWorker({
    fetchLocal: async () => sseTurn([
      { kind: "progress", text: "looking", runId: "r1" },
      { kind: "reply", text: "answered here", runId: "r1" },
    ]),
  });
  await worker.cycle();
  assert.deepEqual(notices.map((notice) => notice.kind), ["progress", "reply", "done"]);
  assert.deepEqual(logs, [
    "machine worker: turn taken (m1)",
    "machine worker: turn started (m1)",
    "machine worker: turn answered (m1)",
  ]);
  assert.equal(logs.join(" ").includes("answered here"), false, "the log never repeats what was said");
});

test("a turn this computer cannot start says why, in its own words", async () => {
  const { worker, logs, notices } = loggedTurnWorker({
    fetchLocal: async () => ({ ok: false, status: 400, json: async () => ({ error: "That engine is not on this computer." }) }),
  });
  await worker.cycle();
  assert.deepEqual(notices.map((notice) => notice.kind), ["failed"]);
  assert.match(notices[0].text, /This computer could not finish the turn\./);
  assert.match(notices[0].text, /That engine is not on this computer\./);
  assert.match(logs.join("\n"), /turn failed \(m1\): This computer could not start the turn: That engine is not on this computer\./);
});

test("a reason the organization server gave for a turn reaches that conversation", async () => {
  const refusalNote = "Gil's Mac does not have qwen-local: this bot's model is not on it.";
  const { worker, logs, notices } = loggedTurnWorker({
    fetchLocal: async () => assert.fail("the turn never gets this far"),
    fetchTurn: { ok: false, status: 409, json: async () => ({ error: refusalNote }) },
  });
  await worker.cycle();
  assert.deepEqual(notices.map((notice) => notice.kind), ["failed"]);
  assert.equal(notices[0].text, `This computer could not finish the turn. (${refusalNote})`);
  assert.match(logs.join("\n"), new RegExp(`turn failed \\(m1\\): ${refusalNote}`));
});

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

test("a run that keeps reporting progress past the silence bound is not cut", async () => {
  const { worker, notices, logs } = loggedTurnWorker({
    runTimeoutMs: 80,
    fetchLocal: async () => new Response(new ReadableStream({
      async start(controller) {
        const enc = new TextEncoder();
        const send = (event) => controller.enqueue(enc.encode(`data: ${JSON.stringify(event)}\n\n`));
        send({ kind: "progress", text: "a", runId: "r1" });
        await pause(50);
        send({ kind: "progress", text: "b", runId: "r1" });
        await pause(50);
        send({ kind: "progress", text: "c", runId: "r1" });
        await pause(50);
        send({ kind: "reply", text: "still working", runId: "r1" });
        controller.close();
      },
    }), { headers: { "content-type": "text/event-stream" } }),
  });
  await worker.cycle();
  assert.deepEqual(notices.map((notice) => notice.kind), ["progress", "progress", "progress", "reply", "done"]);
  assert.equal(logs.includes("machine worker: turn answered (m1)"), true);
  assert.equal(notices.some((notice) => notice.kind === "failed"), false);
});

test("a run that goes quiet past the silence bound ends with the runTimeout line", async () => {
  const { worker, notices, logs } = loggedTurnWorker({
    runTimeoutMs: 50,
    fetchLocal: async () => new Response(new ReadableStream({
      start(controller) {
        const enc = new TextEncoder();
        controller.enqueue(enc.encode(`data: ${JSON.stringify({ kind: "progress", text: "a", runId: "r1" })}\n\n`));
        // Stay open with no further notice until the silence bound cancels the reader.
      },
      cancel() { /* silence abort */ },
    }), { headers: { "content-type": "text/event-stream" } }),
  });
  await worker.cycle();
  assert.equal(notices.some((notice) => notice.kind === "failed"), true);
  const failed = notices.find((notice) => notice.kind === "failed");
  assert.match(failed.text, /stopped answering/i);
  assert.match(logs.join("\n"), /turn failed \(m1\): This computer's model stopped answering\./);
});
