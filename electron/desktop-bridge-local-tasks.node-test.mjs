// The desktop bridge runs local_model tasks beside its loop (#5742 lot 2):
// up to LOCAL_MODEL_CONCURRENCY at once, each under its own job, so a long
// local answer never holds the person's other actions, which still run one
// at a time. A fake organization server hands out the jobs; a fake local
// gateway on 127.0.0.1 answers them.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";

import { createDesktopBridge } from "./desktop-bridge.mjs";
import { LOCAL_MODEL_CONCURRENCY } from "./desktop-bridge-local-tasks.mjs";
import { resetAnthropicProbeCache } from "./local-models.mjs";

const ENDPOINT = "desk9100";
const WAV = Buffer.concat([Buffer.from("RIFF"), Buffer.from(Array.from({ length: 2048 }, (_, index) => index % 256))]);
const jobId = (index) => `6f9619ff-8b86-4011-b42d-${String(index).padStart(12, "0")}`;
const chat = (index) => ({ id: jobId(index), operation: { action: "local_model", endpoint: ENDPOINT, http_method: "POST", http_path: "/chat/completions", json: JSON.stringify({ model: "demo-flash", messages: [{ role: "user", content: `turn ${index}` }] }), timeout_seconds: 60 } });
const speech = (index) => ({ id: jobId(index), operation: { action: "local_model", endpoint: ENDPOINT, http_method: "POST", http_path: "/audio/speech", json: '{"input":"Bonjour","voice":"warm","response_format":"wav"}', timeout_seconds: 60 } });

const listen = async (server) => {
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return `http://127.0.0.1:${server.address().port}`;
};
const close = (server) => { server.closeAllConnections?.(); server.close(); };
const until = async (check, ms = 5000) => {
  for (const started = Date.now(); Date.now() - started < ms; await delay(10)) if (check()) return;
  assert.fail("timed out waiting");
};

/** The person's local gateway: /v1/models for the probe, and each other
 * request answered by `answer(url, req, res)`. */
async function fakeGateway(answer) {
  const requests = [];
  const server = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    if (req.url === "/v1/models") { res.setHeader("content-type", "application/json"); return res.end(JSON.stringify({ data: [{ id: "demo-flash" }] })); }
    if (req.url === "/v1/messages") { res.statusCode = 404; return res.end("no"); }
    const entry = { url: req.url, body: Buffer.concat(chunks).toString("utf8"), at: Date.now(), aborted: false, done: false };
    requests.push(entry);
    res.on("close", () => { if (!res.writableFinished) entry.aborted = true; });
    await answer(req.url, entry, res);
    entry.done = true;
  });
  const origin = await listen(server);
  return { server, requests, base: `${origin}/v1` };
}

/** The organization server: one queued job per poll once the desktop has
 * published its local models. `pollFails({ handed })` answers that poll 502
 * (`handed`: the jobs handed out so far). */
async function fakeOrg({ base, jobs, pollFails = () => false, refuse = () => false }) {
  const queue = [...jobs];
  const events = [];
  let published = false;
  let polls = 0;
  let handed = 0;
  const server = http.createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    const send = (value, status = 200) => { res.statusCode = status; res.setHeader("content-type", "application/json"); res.end(JSON.stringify(value)); };
    const url = req.url;
    if (url === "/api/auth/session") return send({ kind: "session", identity: "perspicax" });
    if (url === "/api/me/preferences") return send({ preferences: {} });
    if (url === "/api/me/local-models") return send({ expose: true, share: false, endpoints: [{ id: ENDPOINT, label: "Gateway", baseUrl: base }] });
    if (url === "/api/desktop-bridge/connect") {
      const parsed = JSON.parse(body);
      events.push({ kind: "connect", id: parsed.id, capabilities: parsed.capabilities });
      if (refuse(parsed)) return send({ error: "Invalid desktop registration" }, 400);
      return send({ ok: true });
    }
    const registration = url.split("/")[3];
    if (url.endsWith("/local-models")) { if (JSON.parse(body).endpoints.length) published = true; return send({ ok: true }); }
    if (url.endsWith("/poll")) {
      polls += 1;
      if (pollFails({ handed })) return send({ error: "Bad gateway" }, 502);
      if (published && queue.length) { handed += 1; return send({ job: queue.shift() }); }
      await delay(50);
      return send({ job: null });
    }
    if (url.endsWith("/lease")) return send({ active: true });
    if (url.endsWith("/progress")) {
      const { jobId, localModelChunk } = JSON.parse(body);
      events.push({ kind: "chunk", jobId, registration, localModelChunk });
      return send({ ok: true });
    }
    if (url.endsWith("/result")) {
      const parsed = JSON.parse(body);
      events.push({ kind: "result", at: Date.now(), registration, jobId: parsed.jobId, header: req.headers["x-sagax-bridge-job"], result: parsed.result });
      return send({ ok: true });
    }
    if (url.endsWith("/disconnect")) { events.push({ kind: "disconnect", registration }); return send({ ok: true }); }
    send({}, 404);
  });
  const origin = await listen(server);
  return { server, origin, events, results: () => events.filter((event) => event.kind === "result"), polls: () => polls };
}

function bridgeFor(origin, context, agentSessions = null) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "sagax-bridge-local-"));
  resetAnthropicProbeCache();
  const bridge = createDesktopBridge({
    environment: () => ({ id: "org", name: "Example", origin }), fetch: globalThis.fetch, cookieHeader: async () => "",
    home, attachmentsDir: path.join(home, "attachments"), activityFile: path.join(home, "activity.jsonl"),
    WebSocketImpl: null, agentSessions, retryMs: 50, hostname: "Ada-Mac", platform: "linux",
  });
  context.after(() => { bridge.close(); fs.rmSync(home, { recursive: true, force: true }); });
  bridge.sync();
  return bridge;
}

test("the connected desktop posts the first bytes under the live job before it reports the result", async (context) => {
  const finish = Promise.withResolvers();
  const first = "data: first\n\n", last = "data: [DONE]\n\n";
  const gateway = await fakeGateway(async (_, _entry, res) => {
    res.writeHead(200, { "content-type": "text/event-stream" });
    res.write(first);
    await finish.promise;
    res.end(last);
  });
  const job = chat(1);
  job.operation.arguments = { streamResponse: true };
  const org = await fakeOrg({ base: gateway.base, jobs: [job] });
  context.after(() => { finish.resolve(); close(org.server); close(gateway.server); });
  bridgeFor(org.origin, context);
  await until(() => org.events.some((event) => event.kind === "chunk"));
  const firstPost = org.events.find((event) => event.kind === "chunk");
  assert.equal(firstPost.jobId, job.id);
  assert.equal(firstPost.localModelChunk.offset, 0);
  assert.equal(Buffer.from(firstPost.localModelChunk.data, "base64").toString(), first);
  assert.equal(org.results().length, 0);
  finish.resolve();
  await until(() => org.results().length === 1);
  assert.equal(org.results()[0].result.localModel.streamBytes, Buffer.byteLength(first + last));
});

test("a 2-second local chat answer does not delay a speech task", async (context) => {
  const gateway = await fakeGateway(async (url, _entry, res) => {
    if (url === "/v1/chat/completions") {
      await delay(2000);
      res.setHeader("content-type", "application/json");
      return res.end('{"choices":[{"message":{"content":"done"}}]}');
    }
    res.setHeader("content-type", "audio/wav");
    res.end(WAV);
  });
  const org = await fakeOrg({ base: gateway.base, jobs: [chat(1), speech(2)] });
  context.after(() => { close(org.server); close(gateway.server); });
  bridgeFor(org.origin, context);
  await until(() => org.results().length === 2, 8000);
  const [first, second] = org.results();
  const chatAsked = gateway.requests.find((entry) => entry.url === "/v1/chat/completions").at;
  assert.equal(first.jobId, jobId(2), "the spoken phrase answers first");
  assert.ok(first.at - chatAsked < 1500, `speech answered ${first.at - chatAsked} ms after the chat began`);
  assert.ok(Buffer.from(first.result.localModel.bodyBase64, "base64").equals(WAV));
  assert.equal(second.jobId, jobId(1));
  assert.ok(second.at - chatAsked >= 1900, "the chat answer took its own time");
  assert.equal(second.result.localModel.body, '{"choices":[{"message":{"content":"done"}}]}');
  // Each result names its own job, in its body and in the header the server sizes it by.
  assert.ok(org.results().every((event) => event.header === event.jobId));
});

test("a long local answer never holds another action, and every other action still waits its turn", async (context) => {
  const target = [];
  const site = http.createServer((req, res) => {
    target.push({ url: req.url, at: Date.now() });
    setTimeout(() => res.end(`page ${req.url}`), req.url === "/slow" ? 1000 : 0);
  });
  const siteOrigin = await listen(site);
  const gateway = await fakeGateway(async (_url, _entry, res) => {
    await delay(2500);
    res.setHeader("content-type", "application/json");
    res.end("{}");
  });
  const org = await fakeOrg({
    base: gateway.base,
    jobs: [
      chat(1),
      { id: jobId(2), operation: { action: "fetch_url", url: `${siteOrigin}/slow` } },
      { id: jobId(3), operation: { action: "fetch_url", url: `${siteOrigin}/next` } },
    ],
  });
  context.after(() => { close(org.server); close(gateway.server); close(site); });
  bridgeFor(org.origin, context);
  await until(() => org.results().length === 3, 8000);
  const chatAsked = gateway.requests[0].at;
  const slow = target.find((entry) => entry.url === "/slow");
  const next = target.find((entry) => entry.url === "/next");
  assert.ok(slow.at - chatAsked < 1000, "the first action started while the chat answer ran");
  assert.ok(next.at - slow.at >= 950, `the second action waited for the first (${next.at - slow.at} ms)`);
  assert.deepEqual(org.results().map((event) => event.jobId), [jobId(2), jobId(3), jobId(1)]);
  assert.match(org.results()[0].result.content[0].text, /page \/slow/);
});

test(`${LOCAL_MODEL_CONCURRENCY} local tasks at once: the next waits a slot, and the poll goes on`, async (context) => {
  assert.equal(LOCAL_MODEL_CONCURRENCY, 4);
  const held = [];
  const gateway = await fakeGateway((_url, entry, res) => new Promise((resolve) => {
    held.push(() => { res.setHeader("content-type", "application/json"); res.end(JSON.stringify({ answer: entry.body })); resolve(); });
  }));
  const site = http.createServer((_req, res) => res.end("ok"));
  const siteOrigin = await listen(site);
  const org = await fakeOrg({
    base: gateway.base,
    jobs: [chat(1), chat(2), chat(3), chat(4), chat(5), { id: jobId(6), operation: { action: "fetch_url", url: `${siteOrigin}/` } }],
  });
  context.after(() => { for (const release of held) release(); close(org.server); close(gateway.server); close(site); });
  bridgeFor(org.origin, context);
  await until(() => gateway.requests.length === 4);
  // The fifth job was taken, yet waits; the loop polled on and ran the action behind it.
  await until(() => org.results().some((event) => event.jobId === jobId(6)));
  await delay(300);
  assert.equal(gateway.requests.length, 4, "never more than four at once");
  held.shift()();
  await until(() => gateway.requests.length === 5);
  assert.match(gateway.requests[4].body, /turn 5/);
  while (held.length) held.shift()();
  await until(() => org.results().length === 6);
  // One result per job, each the answer to its own request.
  const answers = org.results().filter((event) => event.jobId !== jobId(6));
  assert.deepEqual(answers.map((event) => event.jobId).sort(), [1, 2, 3, 4, 5].map(jobId));
  for (const event of answers) {
    const turn = Number(event.jobId.slice(-1));
    assert.match(JSON.parse(event.result.localModel.body).answer, new RegExp(`turn ${turn}"`));
  }
});

test("a job handed out again while it runs is not run twice: one request, one answer", async (context) => {
  const gateway = await fakeGateway(async (_url, _entry, res) => {
    await delay(500);
    res.setHeader("content-type", "application/json");
    res.end("{}");
  });
  const org = await fakeOrg({ base: gateway.base, jobs: [chat(1), chat(1)] });
  context.after(() => { close(org.server); close(gateway.server); });
  bridgeFor(org.origin, context);
  await until(() => org.results().length === 1);
  await delay(800);
  assert.equal(gateway.requests.length, 1);
  assert.equal(org.results().length, 1);
});

test("the app quits with a local task in flight: the task stops and the server hears it at once", async (context) => {
  const gateway = await fakeGateway(() => new Promise(() => {}));
  const org = await fakeOrg({ base: gateway.base, jobs: [chat(1)] });
  context.after(() => { close(org.server); close(gateway.server); });
  const bridge = bridgeFor(org.origin, context);
  await until(() => gateway.requests.length === 1);
  bridge.close();
  await until(() => gateway.requests[0].aborted && org.events.some((event) => event.kind === "disconnect"));
  await delay(200);
  assert.equal(org.results().length, 0, "nothing answers for a registration that said goodbye");
});

test("a poll that fails while a local task runs: its answer reaches the registration that took it, before the next one", async (context) => {
  const gateway = await fakeGateway(async (_url, _entry, res) => {
    await delay(600);
    res.setHeader("content-type", "application/json");
    res.end('{"ok":true}');
  });
  let failed = false;
  const org = await fakeOrg({ base: gateway.base, jobs: [chat(1)], pollFails: ({ handed }) => handed === 1 && !failed && (failed = true) });
  context.after(() => { close(org.server); close(gateway.server); });
  bridgeFor(org.origin, context);
  await until(() => org.events.filter((event) => event.kind === "connect").length === 2);
  const connects = org.events.filter((event) => event.kind === "connect");
  const result = org.results()[0];
  assert.ok(result, "the answer was delivered");
  assert.equal(result.registration, connects[0].id);
  assert.equal(result.result.localModel.body, '{"ok":true}');
  assert.ok(org.events.indexOf(result) < org.events.indexOf(connects[1]), "answered before connecting again");
});

test("the desktop offers the large local chat and the local media; a server that predates them gets the older offer", async (context) => {
  const base = Object.fromEntries([["shell", true], ["files", true], ["fetch", true], ["browser", false], ["computer", false], ["localVm", true]]);
  const models = { ...base, localModels: true };
  const media = { ...models, localMedia: true };
  const chat = { ...media, localChatStream: true };
  const create = { ...chat, exclusiveWrite: true };
  const withSessions = [
    { ...create, agentSessions: true },
    create,
    { ...chat, agentSessions: true },
    chat,
    media,
    models,
  ];

  for (const { name, agentSessions, rejected, expected } of [
    { name: "before exclusive writes", agentSessions: null, rejected: "exclusiveWrite", expected: [create, chat] },
    { name: "before exclusive writes with sessions", agentSessions: () => {}, rejected: "exclusiveWrite", expected: withSessions.slice(0, 3) },
    { name: "without agent sessions", agentSessions: null, rejected: "localMedia", expected: [create, chat, media, models] },
    { name: "with agent sessions", agentSessions: () => {}, rejected: "localMedia", expected: withSessions },
    { name: "before local models", agentSessions: () => {}, rejected: "localModels", expected: [...withSessions, base] },
  ]) {
    await context.test(name, async (t) => {
      const gateway = await fakeGateway(() => {});
      const org = await fakeOrg({ base: gateway.base, jobs: [], refuse: ({ capabilities }) => rejected in capabilities });
      t.after(() => { close(org.server); close(gateway.server); });
      bridgeFor(org.origin, t, agentSessions);
      await until(() => org.polls() > 0);
      const offers = org.events.filter((event) => event.kind === "connect").map((event) => event.capabilities);
      assert.deepEqual(offers, expected);
    });
  }
});
