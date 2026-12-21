// Desktop local-model guard: only an allowlisted path on a published loopback base.
import test from "node:test";
import assert from "node:assert/strict";

import http from "node:http";
import os from "node:os";
import path from "node:path";

import { createDesktopBridge, validBridgeOperation } from "./desktop-bridge.mjs";
import { executeLocalModel, modelDetailsFromPayload, modelIdsFromPayload, normalizeLoopbackBase, probeAnthropicMessages, probeLoopbackCatalog, probeLoopbackModels, resetAnthropicProbeCache, SEED_ENDPOINTS } from "./local-models.mjs";
// The media paths of D-20261129-059 (#5742 lot 2).
import { LOCAL_CHAT_JSON_BYTES, LOCAL_MEDIA_PATHS, LOCAL_MODEL_PATHS } from "./local-models.mjs";

test("only a chat POST can carry a large UTF-8 conversation to a local model", async () => {
  const text = JSON.stringify({ messages: [{ role: "user", content: "é".repeat(500_000) }] });
  const operation = { action: "local_model", endpoint: "deskdemo", http_method: "POST", json: text };
  const loopback = () => "http://127.0.0.1:4100/v1";
  let calls = 0;
  const transport = async (_url, init) => {
    assert.equal(init.body, text);
    calls++;
    return new Response("{}");
  };
  for (const http_path of ["/chat/completions", "/messages"]) {
    const chat = { ...operation, http_path };
    assert.equal(validBridgeOperation(chat), true);
    await executeLocalModel(chat, loopback, transport, undefined, () => true);
    assert.equal(validBridgeOperation({ ...chat, http_method: "GET" }), false);
  }
  for (const http_path of ["/models", "/images/generations", "/audio/speech"]) {
    const other = { ...operation, http_path };
    assert.equal(validBridgeOperation(other), false);
    await assert.rejects(() => executeLocalModel(other, loopback, transport), /refused/);
  }
  const tooLarge = { ...operation, http_path: "/chat/completions", json: "é".repeat(LOCAL_CHAT_JSON_BYTES / 2 + 1) };
  assert.equal(validBridgeOperation(tooLarge), false);
  await assert.rejects(() => executeLocalModel(tooLarge, loopback, transport), /refused/);
  assert.equal(calls, 2);
});

test("a non-allowlisted path and a non-loopback base are refused before any fetch", async () => {
  assert.equal(normalizeLoopbackBase("http://10.0.0.8:8002/v1"), null);
  assert.equal(normalizeLoopbackBase("https://127.0.0.1:8002/v1"), null);
  assert.equal(normalizeLoopbackBase("http://[::1]:8002/v1"), null);
  assert.equal(normalizeLoopbackBase("http://127.0.0.1:8002/v1/models"), null);
  assert.equal(normalizeLoopbackBase("http://127.0.0.1:8002/v1"), "http://127.0.0.1:8002/v1");
  assert.equal(normalizeLoopbackBase("http://localhost:9338/v1/"), "http://localhost:9338/v1");

  let fetched = false;
  const fetchImpl = () => { fetched = true; throw new Error("fetched"); };
  const chat = { action: "local_model", endpoint: "deskdemo", http_method: "POST", http_path: "/chat/completions", json: "{}" };
  // /messages needs a base the desktop probed as speaking it; anything else is refused before a fetch.
  const messages = { ...chat, http_path: "/messages" };
  await assert.rejects(() => executeLocalModel(messages, () => "http://127.0.0.1:8002/v1", fetchImpl));
  await assert.rejects(() => executeLocalModel(messages, () => "http://127.0.0.1:8002/v1", fetchImpl, undefined, () => false));
  await assert.rejects(() => executeLocalModel(messages, () => "http://10.0.0.8:8002/v1", fetchImpl, undefined, () => true));
  await assert.rejects(() => executeLocalModel({ ...messages, http_method: "GET" }, () => "http://127.0.0.1:8002/v1", fetchImpl, undefined, () => true));
  await assert.rejects(() => executeLocalModel({ ...messages, endpoint: "not-a-desk" }, () => "http://127.0.0.1:8002/v1", fetchImpl, undefined, () => true));
  await assert.rejects(() => executeLocalModel({ ...messages, json: "x".repeat(LOCAL_CHAT_JSON_BYTES + 1) }, () => "http://127.0.0.1:4100/v1", fetchImpl, undefined, () => true));
  await assert.rejects(() => executeLocalModel(chat, () => "http://10.0.0.8:8002/v1", fetchImpl));
  await assert.rejects(() => executeLocalModel({ ...chat, url: "http://10.0.0.8/v1" }, () => "http://127.0.0.1:8002/v1", fetchImpl));
  await assert.rejects(() => executeLocalModel({ ...chat, http_method: "GET", http_path: "/models" }, () => null, fetchImpl));
  assert.equal(fetched, false);

  assert.equal(validBridgeOperation({ action: "local_model", endpoint: "deskdemo", http_method: "POST", http_path: "/messages" }), true);
  assert.equal(validBridgeOperation({ action: "local_model", endpoint: "deskdemo", http_method: "POST", http_path: "/embeddings" }), false);
  assert.equal(validBridgeOperation({ action: "local_model", endpoint: "deskdemo", http_method: "POST", http_path: "/messages", url: "http://127.0.0.1:8002/v1" }), false);
  assert.equal(validBridgeOperation({ action: "local_model", endpoint: "deskdemo", http_method: "POST", http_path: "/chat/completions", url: "http://127.0.0.1:8002/v1" }), false);
  assert.equal(validBridgeOperation({ action: "local_model", endpoint: "not-a-desk", http_method: "GET", http_path: "/models" }), false);
  assert.equal(validBridgeOperation({ action: "local_model", endpoint: "deskdemo", http_method: "GET", http_path: "/models" }), true);
});

// A sample OpenAI-format model catalog with optional model metadata.
const ds4Row = id => ({
  id, object: "model", created: 1767225600, owned_by: "example", name: "Harbor Swift", context_length: 262144,
  top_provider: { context_length: 262144, max_completion_tokens: 262144, is_moderated: false },
  supported_parameters: ["tools", "tool_choice", "max_tokens", "temperature", "top_p", "stream", "reasoning_effort"],
});
const DS4_MODELS = { object: "list", data: [ds4Row("demo-chat"), ds4Row("demo-chat-chat"), { id: "nomic-embed-text", name: "Embed" }] };

const GATEWAY_MODELS = { object: "list", data: [
  { id: "demo-flash", name: "Demo Flash", capabilities: ["chat.completions", "messages", "future.thing"], ready: true },
  { id: "demo-image", name: "Demo Image", capabilities: ["images.generations"], ready: false },
  { id: "demo-voice", name: "Demo Voice", capabilities: ["audio.speech", "audio.transcriptions", 7] },
  { id: "clef-flash", capabilities: ["systemone"] },
  { id: "plain" },
] };

test("a gateway's capabilities and ready flag are kept, unknown strings dropped", () => {
  assert.deepEqual(modelDetailsFromPayload(GATEWAY_MODELS), [
    { id: "demo-flash", name: "Demo Flash", capabilities: ["chat.completions", "messages"], ready: true },
    { id: "demo-image", name: "Demo Image", capabilities: ["images.generations"], ready: false },
    { id: "demo-voice", name: "Demo Voice", capabilities: ["audio.speech", "audio.transcriptions"] },
    // #8129: a decision model's capability is one the desktop knows
    { id: "clef-flash", capabilities: ["systemone"] },
    { id: "plain" },
  ]);
  const many = { data: [{ id: "m", capabilities: Array.from({ length: 20 }, () => "messages") }] };
  assert.deepEqual(modelDetailsFromPayload(many)[0].capabilities, ["messages"]);
});

test("the Demo server /v1/models shape yields ids, names and context windows", async () => {
  assert.deepEqual(modelIdsFromPayload(DS4_MODELS), ["demo-chat", "demo-chat-chat"]);
  assert.deepEqual(modelDetailsFromPayload(DS4_MODELS), [
    { id: "demo-chat", name: "Harbor Swift", contextLength: 262144 },
    { id: "demo-chat-chat", name: "Harbor Swift", contextLength: 262144 },
  ]);
  // No name, a name equal to the id, a nonsense window: only what is useful stays.
  assert.deepEqual(modelDetailsFromPayload({ data: [{ id: "a" }, { id: "b", name: "b", context_length: -5 }, { id: "c", top_provider: { context_length: 4096 } }] }),
    [{ id: "a" }, { id: "b" }, { id: "c", contextLength: 4096 }]);
  assert.deepEqual(modelDetailsFromPayload(null), []);

  const urls = [];
  const fetchImpl = async (url, init) => {
    urls.push({ url, method: init.method, redirect: init.redirect });
    return new Response(JSON.stringify(DS4_MODELS), { status: 200, headers: { "content-type": "application/json" } });
  };
  const probed = await probeLoopbackCatalog("http://127.0.0.1:8002/v1", fetchImpl);
  assert.deepEqual(probed.models, ["demo-chat", "demo-chat-chat"]);
  assert.equal(probed.details[0].name, "Harbor Swift");
  // The catalog probe also asks /v1/messages once (no body that runs a model).
  assert.deepEqual(urls, [
    { url: "http://127.0.0.1:8002/v1/models", method: "GET", redirect: "error" },
    { url: "http://127.0.0.1:8002/v1/messages", method: "POST", redirect: "error" },
  ]);
  assert.equal(probed.anthropic, true);
  assert.deepEqual(await probeLoopbackModels("http://127.0.0.1:8002/v1", fetchImpl), ["demo-chat", "demo-chat-chat"]);
  assert.equal(probed.status, "answered");
  // An invalid loopback base is the only null: a reachable base always carries
  // a status for the Settings panel.
  assert.equal(await probeLoopbackCatalog("http://10.0.0.8:8002/v1", fetchImpl), null);
  assert.equal((await probeLoopbackCatalog("http://127.0.0.1:8002/v1", async () => new Response("down", { status: 503 }))).status, "offline");
  assert.equal((await probeLoopbackCatalog("http://127.0.0.1:8002/v1", async () => { throw new Error("ECONNREFUSED"); })).status, "offline");
  // A server that is up but wants an API key reads as "needs_key", not dropped as "offline".
  for (const code of [401, 403]) {
    const needsKey = await probeLoopbackCatalog("http://127.0.0.1:8002/v1", async () => new Response("unauthorized", { status: code }));
    assert.equal(needsKey.status, "needs_key", `status ${code}`);
    assert.deepEqual(needsKey.models, []);
    assert.equal(await probeLoopbackModels("http://127.0.0.1:8002/v1", async () => new Response("no", { status: code })), null);
  }
  // A 200 with no usable model is "empty", never "answered".
  const empty = await probeLoopbackCatalog("http://127.0.0.1:8002/v1", async () => new Response(JSON.stringify({ data: [{ id: "nomic-embed-text" }] }), { status: 200, headers: { "content-type": "application/json" } }));
  assert.equal(empty.status, "empty");
  assert.deepEqual(empty.models, []);
});

test("the bridge publishes names, falls back for an older server, and probes again when the picker opens", async () => {
  // A local model server that is down at launch and starts later.
  let modelServerUp = false;
  let modelProbes = 0;
  const modelServer = http.createServer((req, res) => {
    modelProbes++;
    if (!modelServerUp || req.url !== "/v1/models") { res.statusCode = 503; return res.end("down"); }
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify(DS4_MODELS));
  });
  await new Promise(resolve => modelServer.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${modelServer.address().port}/v1`;
  const publishes = [];
  const org = http.createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    const send = (value, status = 200) => { res.statusCode = status; res.setHeader("content-type", "application/json"); res.end(JSON.stringify(value)); };
    if (req.url === "/api/auth/session") return send({ kind: "session", identity: "perspicax" });
    if (req.url === "/api/me/preferences") return send({ preferences: {} });
    if (req.url === "/api/desktop-bridge/connect") return send({ ok: true });
    if (req.url === "/api/me/local-models") return send({ expose: true, share: false, endpoints: [{ id: "deskdemo", label: "Demo server", baseUrl: base }] });
    if (req.url.endsWith("/local-models")) {
      const parsed = JSON.parse(body);
      publishes.push(parsed);
      // An older server refuses the details field.
      if (parsed.endpoints.some(row => "details" in row)) return send({ error: "Invalid local model catalog." }, 400);
      return send({ ok: true });
    }
    if (req.url.endsWith("/poll")) { await new Promise(resolve => setTimeout(resolve, 200)); return send({ job: null }); }
    res.statusCode = 404; send({});
  });
  await new Promise(resolve => org.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${org.address().port}`;
  const bridge = createDesktopBridge({
    environment: () => ({ id: "org", name: "Example", origin }), fetch: globalThis.fetch, cookieHeader: async () => "",
    home: os.tmpdir(), attachmentsDir: path.join(os.tmpdir(), "sagax-bridge-models"), activityFile: path.join(os.tmpdir(), `sagax-bridge-models-${process.pid}.jsonl`),
    WebSocketImpl: null, retryMs: 50, localModelFreshMs: 300,
  });
  try {
    bridge.sync();
    for (let tries = 0; tries < 100 && publishes.length === 0; tries++) await new Promise(resolve => setTimeout(resolve, 20));
    // Down at launch: nothing published as a model, but the panel learns the
    // server did not answer. The failure itself is not remembered for probing.
    assert.deepEqual(publishes[0], { endpoints: [], probes: [{ id: "deskdemo", status: "offline" }] });
    await new Promise(resolve => setTimeout(resolve, 350));
    modelServerUp = true;
    await bridge.refreshLocalModels();
    const withDetails = publishes.find(row => row.endpoints[0]?.details);
    assert.deepEqual(withDetails.endpoints[0].models, ["demo-chat", "demo-chat-chat"]);
    assert.deepEqual(withDetails.endpoints[0].details[0], { id: "demo-chat", name: "Harbor Swift", contextLength: 262144 });
    const plain = publishes.at(-1);
    assert.deepEqual(plain, { endpoints: [{ id: "deskdemo", label: "Demo server", models: ["demo-chat", "demo-chat-chat"] }] });
    assert.equal(JSON.stringify(publishes).includes(base), false, "the server never receives the loopback URL");
    // Reopening at once reuses the fresh answer.
    const probes = modelProbes;
    await bridge.refreshLocalModels();
    assert.equal(modelProbes, probes);
  } finally {
    bridge.close();
    org.close();
    modelServer.close();
  }
});

test("the bridge probes its endpoints at once, so a slow one never holds back the others", async () => {
  const slowServer = () => http.createServer((req, res) => {
    setTimeout(() => {
      if (req.url !== "/v1/models") { res.statusCode = 404; return res.end("no"); }
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify(DS4_MODELS));
    }, 600);
  });
  const servers = [slowServer(), slowServer(), slowServer()];
  for (const server of servers) await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const endpoints = servers.map((server, index) => ({ id: `desk900${index}`, label: `S${index}`, baseUrl: `http://127.0.0.1:${server.address().port}/v1` }));
  const publishes = [];
  const org = http.createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    const send = (value, status = 200) => { res.statusCode = status; res.setHeader("content-type", "application/json"); res.end(JSON.stringify(value)); };
    if (req.url === "/api/auth/session") return send({ kind: "session", identity: "perspicax" });
    if (req.url === "/api/me/preferences") return send({ preferences: {} });
    if (req.url === "/api/desktop-bridge/connect") return send({ ok: true });
    if (req.url === "/api/me/local-models") return send({ expose: true, share: false, endpoints });
    if (req.url.endsWith("/local-models")) { publishes.push({ at: Date.now(), ...JSON.parse(body) }); return send({ ok: true }); }
    if (req.url.endsWith("/poll")) { await new Promise(resolve => setTimeout(resolve, 200)); return send({ job: null }); }
    res.statusCode = 404; send({});
  });
  await new Promise(resolve => org.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${org.address().port}`;
  resetAnthropicProbeCache();
  const started = Date.now();
  const bridge = createDesktopBridge({
    environment: () => ({ id: "org", name: "Example", origin }), fetch: globalThis.fetch, cookieHeader: async () => "",
    home: os.tmpdir(), attachmentsDir: path.join(os.tmpdir(), "sagax-bridge-models-par"), activityFile: path.join(os.tmpdir(), `sagax-bridge-models-par-${process.pid}.jsonl`),
    WebSocketImpl: null, retryMs: 50, localModelFreshMs: 300,
  });
  try {
    bridge.sync();
    for (let tries = 0; tries < 200 && publishes.length === 0; tries++) await new Promise(resolve => setTimeout(resolve, 20));
    // Three servers that each take 0.6 s for /models and 0.6 s for /messages:
    // in turn that is 3.6 s, at once about 1.2 s.
    assert.deepEqual(publishes[0].endpoints.map(row => row.id), ["desk9000", "desk9001", "desk9002"]);
    assert.ok(publishes[0].at - started < 3000, `published after ${publishes[0].at - started} ms`);
  } finally {
    bridge.close();
    org.close();
    for (const server of servers) server.close();
  }
});

test("the bridge forwards /v1/messages to an allowed loopback base and nothing else", async () => {
  const seen = [];
  const fetchImpl = async (url, init) => {
    seen.push({ url, method: init.method, redirect: init.redirect, headers: init.headers, body: init.body });
    return new Response('{"type":"message"}', { status: 200, headers: { "content-type": "application/json" } });
  };
  const operation = { action: "local_model", endpoint: "deskdemo", http_method: "POST", http_path: "/messages", json: '{"model":"m","max_tokens":1,"messages":[]}', timeout_seconds: 240 };
  const result = await executeLocalModel(operation, () => "http://127.0.0.1:8002/v1", fetchImpl, undefined, endpoint => endpoint === "deskdemo");
  assert.equal(result.localModel.status, 200);
  assert.equal(result.localModel.body, '{"type":"message"}');
  assert.equal(seen.length, 1);
  assert.equal(seen[0].url, "http://127.0.0.1:8002/v1/messages");
  assert.equal(seen[0].redirect, "error");
  assert.equal(seen[0].headers.Authorization, "Bearer local");
  assert.equal(seen[0].headers["x-api-key"], "local");
  // localhost is loopback too; another host or a base outside /v1 is not.
  await executeLocalModel(operation, () => "http://localhost:11434/v1", fetchImpl, undefined, () => true);
  assert.equal(seen[1].url, "http://localhost:11434/v1/messages");
  await assert.rejects(() => executeLocalModel(operation, () => "http://192.168.1.5:8002/v1", fetchImpl, undefined, () => true));
  await assert.rejects(() => executeLocalModel(operation, () => "http://127.0.0.1:8002/other", fetchImpl, undefined, () => true));
  assert.equal(seen.length, 2);
});

// ── the media paths of the person's local servers (D-20261129-059, #5742 lot 2) ──

const media = (http_path, extra = {}) => ({ action: "local_model", endpoint: "deskdemo", http_method: LOCAL_MEDIA_PATHS[http_path].method, http_path, timeout_seconds: 60, ...extra });
const multipart = (boundary, audio) => Buffer.concat([
  Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="model"\r\n\r\nvoice-1\r\n--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="clip.wav"\r\nContent-Type: audio/wav\r\n\r\n`),
  audio,
  Buffer.from(`\r\n--${boundary}--\r\n`),
]);
const everyByte = Buffer.from(Array.from({ length: 4096 }, (_, index) => index % 256));

test("each media path goes only to a published loopback base, with its one method and the same key", async () => {
  const seen = [];
  const fetchImpl = async (url, init) => {
    seen.push({ url, method: init.method, redirect: init.redirect, headers: init.headers });
    return new Response("{}", { status: 200, headers: { "content-type": "application/json" } });
  };
  const loopback = () => "http://127.0.0.1:8002/v1";
  const ops = [
    media("/images/generations", { json: '{"prompt":"a lighthouse","size":"512x512"}' }),
    media("/audio/speech", { json: '{"input":"Bonjour","voice":"default","response_format":"wav"}' }),
    media("/audio/transcriptions", { body_base64: multipart("b0und", everyByte).toString("base64"), content_type: "multipart/form-data; boundary=b0und" }),
    media("/voices"),
    media("/systemone", { json: '{"model":"clef-flash","state":{},"questions":{}}' }),
  ];
  for (const op of ops) {
    // Not published, not loopback, not under /v1: refused before any fetch.
    await assert.rejects(() => executeLocalModel(op, () => null, fetchImpl), /refused/);
    await assert.rejects(() => executeLocalModel(op, () => "http://10.0.0.8:8002/v1", fetchImpl), /refused/);
    await assert.rejects(() => executeLocalModel(op, () => "http://127.0.0.1:8002/other", fetchImpl), /refused/);
    await assert.rejects(() => executeLocalModel({ ...op, endpoint: "not-a-desk" }, loopback, fetchImpl), /refused/);
    await assert.rejects(() => executeLocalModel({ ...op, url: "http://10.0.0.8/v1" }, loopback, fetchImpl), /refused/);
    // The other method is refused: /voices is a GET, the others are POSTs.
    await assert.rejects(() => executeLocalModel({ ...op, http_method: op.http_method === "GET" ? "POST" : "GET" }, loopback, fetchImpl), /refused/);
  }
  assert.equal(seen.length, 0);
  for (const op of ops) await executeLocalModel(op, loopback, fetchImpl, undefined, undefined, () => "sk-gateway");
  assert.deepEqual(seen.map((row) => `${row.method} ${row.url}`), [
    "POST http://127.0.0.1:8002/v1/images/generations",
    "POST http://127.0.0.1:8002/v1/audio/speech",
    "POST http://127.0.0.1:8002/v1/audio/transcriptions",
    "GET http://127.0.0.1:8002/v1/voices",
    "POST http://127.0.0.1:8002/v1/systemone",
  ]);
  assert.ok(seen.every((row) => row.redirect === "error" && row.headers.Authorization === "Bearer sk-gateway" && !("x-api-key" in row.headers)));
  assert.equal(seen[0].headers["content-type"], "application/json");
  assert.equal(seen[2].headers["content-type"], "multipart/form-data; boundary=b0und");
  assert.equal("content-type" in seen[3].headers, false);
  // A body of the wrong kind, on any path, is refused before a fetch.
  const before = seen.length;
  const audio = { body_base64: multipart("b0und", everyByte).toString("base64"), content_type: "multipart/form-data; boundary=b0und" };
  await assert.rejects(() => executeLocalModel({ ...ops[0], ...audio }, loopback, fetchImpl), /refused/);
  await assert.rejects(() => executeLocalModel({ action: "local_model", endpoint: "deskdemo", http_method: "POST", http_path: "/chat/completions", json: "{}", ...audio }, loopback, fetchImpl), /refused/);
  await assert.rejects(() => executeLocalModel({ ...ops[2], json: "{}" }, loopback, fetchImpl), /refused/);
  await assert.rejects(() => executeLocalModel({ ...ops[3], json: "{}" }, loopback, fetchImpl), /refused/);
  await assert.rejects(() => executeLocalModel({ ...ops[2], content_type: "application/json" }, loopback, fetchImpl), /refused/);
  await assert.rejects(() => executeLocalModel({ ...ops[2], content_type: "multipart/form-data; boundary=x\r\nX-Evil: 1" }, loopback, fetchImpl), /refused/);
  await assert.rejects(() => executeLocalModel({ ...ops[2], content_type: undefined }, loopback, fetchImpl), /refused/);
  await assert.rejects(() => executeLocalModel({ ...ops[2], body_base64: "not base64!" }, loopback, fetchImpl), /refused/);
  await assert.rejects(() => executeLocalModel({ ...ops[2], body_base64: undefined }, loopback, fetchImpl), /refused/);
  await assert.rejects(() => executeLocalModel({ ...ops[0], http_path: "/images/edits" }, loopback, fetchImpl), /refused/);
  await assert.rejects(() => executeLocalModel({ ...ops[0], http_path: "/embeddings" }, loopback, fetchImpl), /refused/);
  assert.equal(seen.length, before);
});

test("a transcription's multipart body arrives byte for byte, and speech comes back in base64, identical", async () => {
  const received = [];
  const wav = Buffer.concat([Buffer.from("RIFF"), everyByte, Buffer.from([0, 0xff, 0x80, 0x7f])]);
  const server = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    received.push({ url: req.url, method: req.method, type: req.headers["content-type"], auth: req.headers.authorization, body: Buffer.concat(chunks) });
    if (req.url === "/v1/audio/speech") { res.setHeader("content-type", "audio/wav"); return res.end(wav); }
    if (req.url === "/v1/images/generations") { res.setHeader("content-type", "application/json"); return res.end(JSON.stringify({ data: [{ b64_json: everyByte.toString("base64") }] })); }
    if (req.url === "/v1/voices" || req.url === "/v1/audio/voices") { res.setHeader("content-type", "application/json"); return res.end(JSON.stringify({ voices: ["warm"] })); }
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify({ text: "bonjour, été" }));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${server.address().port}/v1`;
  try {
    const body = multipart("----sagax7Qx", everyByte);
    const heard = await executeLocalModel(media("/audio/transcriptions", { body_base64: body.toString("base64"), content_type: "multipart/form-data; boundary=----sagax7Qx" }), () => base);
    assert.equal(received[0].url, "/v1/audio/transcriptions");
    assert.equal(received[0].type, "multipart/form-data; boundary=----sagax7Qx");
    assert.equal(received[0].auth, "Bearer local");
    assert.ok(received[0].body.equals(body), "the multipart body reached the server byte for byte");
    // A JSON answer stays text.
    assert.deepEqual(heard.localModel, { status: 200, contentType: "application/json", body: JSON.stringify({ text: "bonjour, été" }) });

    const spoken = await executeLocalModel(media("/audio/speech", { json: '{"input":"Bonjour","voice":"warm","response_format":"wav"}' }), () => base);
    assert.equal(received[1].body.toString("utf8"), '{"input":"Bonjour","voice":"warm","response_format":"wav"}');
    assert.equal(spoken.localModel.contentType, "audio/wav");
    assert.equal("body" in spoken.localModel, false);
    assert.ok(Buffer.from(spoken.localModel.bodyBase64, "base64").equals(wav), "the audio came back identical");

    const image = await executeLocalModel(media("/images/generations", { json: '{"prompt":"a lighthouse"}' }), () => base);
    assert.equal(JSON.parse(image.localModel.body).data[0].b64_json, everyByte.toString("base64"));
    for (const path of ["/voices", "/audio/voices"]) {
      const voices = await executeLocalModel(media(path), () => base);
      assert.deepEqual(JSON.parse(voices.localModel.body), { voices: ["warm"] });
      const request = received.at(-1);
      assert.equal(request.url, `/v1${path}`);
      assert.equal(request.method, "GET");
      assert.equal(request.body.length, 0);
    }
  } finally {
    server.close();
  }
});

test("each media path keeps its caps: 3 MB of audio out; 12 MB of image, 8 MB of speech, 1 MB of text back", async () => {
  let fetched = 0;
  const sized = (bytes, type) => async () => {
    fetched++;
    return new Response(Buffer.alloc(bytes, 0x61), { status: 200, headers: { "content-type": type } });
  };
  const loopback = () => "http://127.0.0.1:8002/v1";
  const audio = Buffer.alloc(3_000_000, 1);
  const transcription = (bytes) => media("/audio/transcriptions", { body_base64: bytes.toString("base64"), content_type: "multipart/form-data; boundary=b" });
  await assert.rejects(() => executeLocalModel(transcription(Buffer.alloc(3_000_001, 1)), loopback, sized(10, "application/json")), /refused/);
  await assert.rejects(() => executeLocalModel(media("/images/generations", { json: "x".repeat(1_000_001) }), loopback, sized(10, "application/json")), /refused/);
  assert.equal(fetched, 0);
  await executeLocalModel(transcription(audio), loopback, sized(1_000_000, "application/json"));
  await assert.rejects(() => executeLocalModel(transcription(audio), loopback, sized(1_000_001, "application/json")), /too large/);
  await executeLocalModel(media("/images/generations", { json: "{}" }), loopback, sized(12_000_000, "application/json"));
  await assert.rejects(() => executeLocalModel(media("/images/generations", { json: "{}" }), loopback, sized(12_000_001, "image/png")), /too large/);
  const speech = await executeLocalModel(media("/audio/speech", { json: "{}" }), loopback, sized(8_000_000, "audio/mpeg"));
  assert.equal(Buffer.from(speech.localModel.bodyBase64, "base64").length, 8_000_000);
  await assert.rejects(() => executeLocalModel(media("/audio/speech", { json: "{}" }), loopback, sized(8_000_001, "application/octet-stream")), /too large/);
  await assert.rejects(() => executeLocalModel(media("/voices"), loopback, sized(1_000_001, "application/json")), /too large/);
  // A media answer that names no type is read from its bytes: an image stays
  // the bytes it is, a JSON answer stays text.
  const bare = (bytes) => async () => new Response(bytes, { status: 200 });
  const raster = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0xff, 0xd8, 0x00, 0xfe]);
  const picture = await executeLocalModel(media("/images/generations", { json: "{}" }), loopback, bare(raster));
  assert.equal(picture.localModel.contentType, "application/octet-stream");
  assert.ok(Buffer.from(picture.localModel.bodyBase64, "base64").equals(raster), "the untyped image came back byte for byte");
  const listed = await executeLocalModel(media("/images/generations", { json: "{}" }), loopback, bare(Buffer.from('{"data":[]}')));
  assert.deepEqual(listed.localModel, { status: 200, contentType: "application/json", body: '{"data":[]}' });
  // The chat paths keep theirs, and never answer in base64.
  const chat = { action: "local_model", endpoint: "deskdemo", http_method: "POST", http_path: "/chat/completions", json: "{}" };
  const binary = await executeLocalModel(chat, loopback, sized(10, "application/octet-stream"));
  assert.equal(binary.localModel.body, "aaaaaaaaaa");
  await assert.rejects(() => executeLocalModel(chat, loopback, sized(1_500_001, "application/json")), /too large/);
});

test("the bridge's checks take the media fields for a local model only, and both lists match the server's", async () => {
  const audio = { body_base64: "AAAA", content_type: "multipart/form-data; boundary=b" };
  for (const http_path of LOCAL_MODEL_PATHS) assert.equal(validBridgeOperation({ action: "local_model", endpoint: "deskdemo", http_method: "POST", http_path }), true, http_path);
  assert.equal(validBridgeOperation({ action: "local_model", endpoint: "deskdemo", http_method: "POST", http_path: "/audio/transcriptions", ...audio }), true);
  assert.equal(validBridgeOperation({ action: "local_model", endpoint: "deskdemo", http_method: "POST", http_path: "/images/edits" }), false);
  assert.equal(validBridgeOperation({ action: "write_file", path: "~/x", ...audio }), false);
  assert.equal(validBridgeOperation({ action: "run_command", command: "ls", content_type: "text/plain" }), false);
  assert.equal(validBridgeOperation({ action: "local_model", endpoint: "deskdemo", http_method: "POST", http_path: "/audio/transcriptions", body_base64: "A".repeat(4_000_004), content_type: audio.content_type }), false);
  assert.equal(validBridgeOperation({ action: "local_model", endpoint: "deskdemo", http_method: "POST", http_path: "/audio/transcriptions", body_base64: 7 }), false);
  assert.equal(validBridgeOperation({ action: "local_model", endpoint: "deskdemo", http_method: "POST", http_path: "/audio/transcriptions", content_type: "x".repeat(201) }), false);
  // The server's schema (server/desktop/desktop-bridge.ts) carries exactly these paths.
  const { desktopBridgeOperation } = await import("../server/desktop/desktop-bridge.ts");
  assert.deepEqual([...desktopBridgeOperation.shape.http_path.unwrap().options].sort(), [...LOCAL_MODEL_PATHS].sort());
  assert.equal(desktopBridgeOperation.safeParse({ action: "local_model", endpoint: "deskdemo", http_method: "POST", http_path: "/audio/transcriptions", ...audio }).success, true);
});

test("the Anthropic probe posts an empty object, a yes cached for 10 minutes, a no for a minute, and failures are not cached", async () => {
  resetAnthropicProbeCache();
  const base = "http://127.0.0.1:8002/v1";
  let clock = 1000;
  const now = () => clock;
  const calls = [];
  const answer = status => async (url, init) => { calls.push({ url, method: init.method, body: init.body }); return new Response("{}", { status }); };
  assert.equal(await probeAnthropicMessages(base, answer(400), now), true);
  assert.deepEqual(calls[0], { url: `${base}/messages`, method: "POST", body: "{}" });
  // A yes is reused for 10 minutes, whatever the server says now.
  clock += 9 * 60_000;
  assert.equal(await probeAnthropicMessages(base, answer(404), now), true);
  assert.equal(calls.length, 1);
  clock += 61_000;
  assert.equal(await probeAnthropicMessages(base, answer(404), now), false);
  assert.equal(calls.length, 2);
  // A no is reused for a minute: four 15 s ticks ask nothing.
  clock += 45_000;
  assert.equal(await probeAnthropicMessages(base, answer(400), now), false);
  assert.equal(calls.length, 2);
  clock += 16_000;
  assert.equal(await probeAnthropicMessages(base, answer(400), now), true);
  assert.equal(calls.length, 3);
  for (const status of [405, 501, 503]) {
    resetAnthropicProbeCache();
    assert.equal(await probeAnthropicMessages(base, answer(status), now), false, `status ${status}`);
  }
  resetAnthropicProbeCache();
  assert.equal(await probeAnthropicMessages(base, answer(200), now), true);
  // A connection failure is not cached: the next call asks again.
  resetAnthropicProbeCache();
  assert.equal(await probeAnthropicMessages(base, async () => { throw new Error("ECONNREFUSED"); }, now), false);
  assert.equal(await probeAnthropicMessages(base, answer(400), now), true);
  // Not a loopback base: no request at all.
  resetAnthropicProbeCache();
  const before = calls.length;
  assert.equal(await probeAnthropicMessages("http://10.0.0.8:8002/v1", answer(200), now), false);
  assert.equal(calls.length, before);
});

test("the Anthropic probe never sends a catalog model to a generation, and a 404 is a no", async () => {
  resetAnthropicProbeCache();
  const base = "http://127.0.0.1:8002/v1";
  const now = () => 1000;
  const seen = [];
  const catalog = async (url, init) => {
    seen.push({ url: String(url), method: init.method, body: init.body });
    if (String(url).endsWith("/models")) {
      return new Response(JSON.stringify({ data: [{ id: "local-35b" }, { id: "local-122b" }] }), { status: 200, headers: { "content-type": "application/json" } });
    }
    return new Response(JSON.stringify({ type: "error", error: { type: "invalid_request_error", message: "messages is required" } }), { status: 400 });
  };
  const probed = await probeLoopbackCatalog(base, catalog);
  assert.equal(probed.status, "answered");
  assert.deepEqual(probed.models, ["local-35b", "local-122b"]);
  assert.equal(seen[0].method, "GET");
  assert.equal(seen[0].body, undefined);
  assert.equal(seen[1].url.endsWith("/messages"), true);
  assert.equal(seen[1].method, "POST");
  assert.equal(seen[1].body, "{}");
  assert.equal(seen[1].body.includes("local-35b"), false);
  assert.equal(seen[1].body.includes("max_tokens"), false);
  assert.equal(seen[1].body.includes("messages"), false);
  assert.equal(probed.anthropic, true);
  // A 404 is the route missing, even when the text names a model. The probe
  // does not read that body, and it does not post the listed id to find out.
  resetAnthropicProbeCache();
  const refused = async (_url, init) => {
    assert.equal(init.body, "{}");
    return new Response(JSON.stringify({ detail: "Model 'local-35b' not found" }), { status: 404 });
  };
  assert.equal(await probeAnthropicMessages(base, refused, now), false);
  resetAnthropicProbeCache();
  assert.equal(await probeAnthropicMessages(base, async () => new Response("Not Found", { status: 404 }), now), false);
  resetAnthropicProbeCache();
});

test("a busy server keeps its last Anthropic answer: a timeout or a 5xx is not a no", async () => {
  resetAnthropicProbeCache();
  const base = "http://127.0.0.1:8002/v1";
  let clock = 1000;
  const now = () => clock;
  const timeout = async () => { throw new DOMException("The operation was aborted due to timeout", "TimeoutError"); };
  const answer = status => async () => new Response("{}", { status });
  // Never answered yet: no is the safe default.
  assert.equal(await probeAnthropicMessages(base, timeout, now), false);
  assert.equal(await probeAnthropicMessages(base, answer(200), now), true);
  // Past the fresh window, while a long generation holds the only slot.
  clock += 11 * 60_000;
  assert.equal(await probeAnthropicMessages(base, timeout, now), true);
  assert.equal(await probeAnthropicMessages(base, answer(503), now), true);
  // No answer renews the window: the next tick does not probe again.
  let probes = 0;
  const counted = async () => { probes += 1; throw new DOMException("timeout", "TimeoutError"); };
  clock += 9 * 60_000;
  assert.equal(await probeAnthropicMessages(base, counted, now), true);
  assert.equal(probes, 0);
  clock += 2 * 60_000;
  assert.equal(await probeAnthropicMessages(base, answer(404), now), false);
  assert.equal(await probeAnthropicMessages(base, timeout, now), false);
  resetAnthropicProbeCache();
});

test("a server that stops answering /models forgets its Anthropic answer", async () => {
  resetAnthropicProbeCache();
  const base = "http://127.0.0.1:8002/v1";
  const models = { data: [{ id: "qwen3" }] };
  let up = true;
  let messages = 200;
  const server = async url => {
    if (!up) throw new Error("ECONNREFUSED");
    return String(url).endsWith("/messages")
      ? (messages === 0 ? Promise.reject(new Error("timeout")) : new Response("{}", { status: messages }))
      : new Response(JSON.stringify(models), { status: 200, headers: { "content-type": "application/json" } });
  };
  assert.equal((await probeLoopbackCatalog(base, server)).anthropic, true);
  up = false;
  assert.equal((await probeLoopbackCatalog(base, server)).status, "offline");
  // Another server on the same port, busy at its first probe: not taken as the old one.
  up = true;
  messages = 0;
  assert.equal((await probeLoopbackCatalog(base, server)).anthropic, false);
  resetAnthropicProbeCache();
});

test("the port 8000 seed retains its endpoint address", () => {
  const endpoint = SEED_ENDPOINTS.find((row) => row.id === "desk8000");
  assert.equal(endpoint.baseUrl, "http://127.0.0.1:8000/v1");
  assert.equal(endpoint.id, "desk8000");
  assert.equal(SEED_ENDPOINTS.some((row) => row.baseUrl.includes(":8080")), false, "the stale :8080 seed is gone");
});

test("the probe uses the per-endpoint key, so a key-required server flips from needs_key to answered", async () => {
  const base = "http://127.0.0.1:8000/v1";
  const models = { data: [{ id: "demo-chat" }] };
  // The fixture returns 401 until the client sends the configured key.
  const serverFor = (right) => async (url, init) => {
    if (url.endsWith("/health")) return Response.json({ ready: true, model_loaded: true, engine_type: "demo", model_lifecycle: null });
    const auth = init.headers?.Authorization ?? init.headers?.authorization;
    if (auth !== `Bearer ${right}`) return new Response("API key required", { status: 401 });
    return String(url).endsWith("/messages")
      ? new Response("{}", { status: 400 })
      : new Response(JSON.stringify(models), { status: 200, headers: { "content-type": "application/json" } });
  };
  // No key: reachable but reads as needs_key, and nothing is selectable.
  resetAnthropicProbeCache();
  const anon = await probeLoopbackCatalog(base, serverFor("sk-demo-fixture"));
  assert.equal(anon.status, "needs_key");
  assert.deepEqual(anon.models, []);
  // A wrong key stays needs_key.
  resetAnthropicProbeCache();
  const wrong = await probeLoopbackCatalog(base, serverFor("sk-demo-fixture"), "sk-wrong");
  assert.equal(wrong.status, "needs_key");
  assert.deepEqual(wrong.models, []);
  // The right key: answered, the model becomes selectable, and the Anthropic
  // probe went out with the key too.
  resetAnthropicProbeCache();
  const ok = await probeLoopbackCatalog(base, serverFor("sk-demo-fixture"), "sk-demo-fixture");
  assert.equal(ok.status, "answered");
  assert.deepEqual(ok.models, ["demo-chat"]);
  assert.equal(ok.anthropic, true);
  resetAnthropicProbeCache();
});

test("executeLocalModel sends the per-endpoint key as the bearer; no key keeps the anonymous 'local' path", async () => {
  const seen = [];
  const fetchImpl = async (_url, init) => { seen.push(init.headers); return new Response("{}", { status: 200, headers: { "content-type": "application/json" } }); };
  const op = { action: "local_model", endpoint: "deskstudio", http_method: "POST", http_path: "/messages", json: "{}", timeout_seconds: 60 };
  // With a key: Authorization and x-api-key both carry it.
  await executeLocalModel(op, () => "http://127.0.0.1:8000/v1", fetchImpl, undefined, () => true, () => "sk-demo-fixture");
  assert.equal(seen[0].Authorization, "Bearer sk-demo-fixture");
  assert.equal(seen[0]["x-api-key"], "sk-demo-fixture");
  // No key resolver, or a null key: the anonymous path, unchanged ("local").
  await executeLocalModel(op, () => "http://127.0.0.1:8000/v1", fetchImpl, undefined, () => true);
  assert.equal(seen[1].Authorization, "Bearer local");
  assert.equal(seen[1]["x-api-key"], "local");
  await executeLocalModel(op, () => "http://127.0.0.1:8000/v1", fetchImpl, undefined, () => true, () => null);
  assert.equal(seen[2].Authorization, "Bearer local");
  // The real store is async: an async resolver is awaited.
  await executeLocalModel({ ...op, http_path: "/chat/completions" }, () => "http://127.0.0.1:8000/v1", fetchImpl, undefined, () => true, async () => "sk-async");
  assert.equal(seen[3].Authorization, "Bearer sk-async");
});

test("the bridge authenticates a key-required server with the desktop key, and never sends the key to the org", async () => {
  const KEY = "sk-demo-fixture-secret";
  const modelServer = http.createServer((req, res) => {
    if (req.headers.authorization !== `Bearer ${KEY}`) { res.statusCode = 401; return res.end("API key required"); }
    if (req.url === "/v1/messages") { res.statusCode = 400; return res.end("{}"); }
    if (req.url !== "/v1/models") { res.statusCode = 404; return res.end("no"); }
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify({ data: [{ id: "demo-chat" }] }));
  });
  await new Promise((resolve) => modelServer.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${modelServer.address().port}/v1`;
  const publishes = [];
  const org = http.createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    const send = (value, status = 200) => { res.statusCode = status; res.setHeader("content-type", "application/json"); res.end(JSON.stringify(value)); };
    if (req.url === "/api/auth/session") return send({ kind: "session", identity: "perspicax" });
    if (req.url === "/api/me/preferences") return send({ preferences: {} });
    if (req.url === "/api/desktop-bridge/connect") return send({ ok: true });
    if (req.url === "/api/me/local-models") return send({ expose: true, share: false, endpoints: [{ id: "deskstudio", label: "Demo server", baseUrl: base }] });
    if (req.url.endsWith("/local-models")) { publishes.push(JSON.parse(body)); return send({ ok: true }); }
    if (req.url.endsWith("/poll")) { await new Promise((resolve) => setTimeout(resolve, 200)); return send({ job: null }); }
    res.statusCode = 404; send({});
  });
  await new Promise((resolve) => org.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${org.address().port}`;
  resetAnthropicProbeCache();
  const bridge = createDesktopBridge({
    environment: () => ({ id: "org", name: "Example", origin }), fetch: globalThis.fetch, cookieHeader: async () => "",
    home: os.tmpdir(), attachmentsDir: path.join(os.tmpdir(), "sagax-bridge-key"), activityFile: path.join(os.tmpdir(), `sagax-bridge-key-${process.pid}.jsonl`),
    WebSocketImpl: null, retryMs: 50, localModelFreshMs: 300,
    localModelKeyFor: (candidate) => (candidate === base ? KEY : null),
  });
  try {
    bridge.sync();
    for (let tries = 0; tries < 200 && !publishes.some((row) => row.endpoints.length); tries++) await new Promise((resolve) => setTimeout(resolve, 20));
    const answered = publishes.find((row) => row.endpoints.length);
    assert.deepEqual(answered.endpoints[0].models, ["demo-chat"]);
    assert.deepEqual(answered.probes.find((row) => row.id === "deskstudio"), { id: "deskstudio", status: "answered" });
    // The key never rides the org-bound payload.
    assert.equal(JSON.stringify(publishes).includes(KEY), false, "the key must never reach the organization server");
  } finally {
    bridge.close();
    org.close();
    modelServer.close();
  }
});

test("the catalog probe reports whether the server speaks the Anthropic protocol", async () => {
  const models = { data: [{ id: "qwen3" }] };
  const server = status => async url => String(url).endsWith("/messages")
    ? new Response("{}", { status })
    : new Response(JSON.stringify(models), { status: 200, headers: { "content-type": "application/json" } });
  resetAnthropicProbeCache();
  assert.equal((await probeLoopbackCatalog("http://127.0.0.1:8002/v1", server(400))).anthropic, true);
  resetAnthropicProbeCache();
  assert.equal((await probeLoopbackCatalog("http://127.0.0.1:8002/v1", server(404))).anthropic, false);
  resetAnthropicProbeCache();
});

test("the first chat SSE bytes cross the desktop link before the model finishes", async () => {
  const first = Buffer.from("data: first\n\n");
  const last = Buffer.from("data: [DONE]\n\n");
  let upstream;
  const body = new ReadableStream({ start(controller) { upstream = controller; controller.enqueue(first); } });
  const seen = [];
  const operation = { action: "local_model", endpoint: "deskchat", http_method: "POST", http_path: "/chat/completions",
    json: '{"stream":true}', arguments: { streamResponse: true } };
  const answer = executeLocalModel(operation, () => "http://localhost:12345/v1",
    async () => new Response(body, { headers: { "content-type": "text/event-stream" } }), undefined, undefined, undefined,
    async (chunk) => { seen.push(chunk); });
  await new Promise((resolve) => setImmediate(resolve));
  const beforeEnd = seen.map((chunk) => Buffer.from(chunk.data, "base64"));
  upstream.enqueue(last);
  upstream.close();
  const result = await answer;
  assert.deepEqual(beforeEnd, [first]);
  assert.deepEqual(seen.map((chunk) => chunk.offset), [0, first.length]);
  assert.equal(result.localModel.streamBytes, first.length + last.length);
  assert.equal(result.localModel.body, undefined);
});

test("a slow desktop link groups available bytes and keeps each POST bounded", async () => {
  const first = Buffer.from("a");
  const part = Buffer.alloc(4096, 42);
  const total = 12;
  let upstream;
  const body = new ReadableStream({ start(controller) { upstream = controller; controller.enqueue(first); } });
  const sent = [];
  let acknowledge;
  const stopped = new Promise((resolve) => { acknowledge = resolve; });
  const firstPosted = Promise.withResolvers();
  const operation = { action: "local_model", endpoint: "deskfixture", http_method: "POST", http_path: "/messages",
    json: "{}", arguments: { streamResponse: true } };
  const answer = executeLocalModel(operation, () => "http://localhost:12345/v1",
    async () => new Response(body, { headers: { "content-type": "text/event-stream; charset=utf-8" } }),
    undefined, () => true, undefined, async (chunk) => {
      sent.push(Buffer.from(chunk.data, "base64"));
      if (sent.length === 1) { firstPosted.resolve(); await stopped; }
    });
  await firstPosted.promise;
  for (let i = 0; i < total; i++) upstream.enqueue(part);
  upstream.close();
  await new Promise((resolve) => setImmediate(resolve));
  acknowledge();
  const result = await answer;
  assert.ok(sent.length < total);
  assert.ok(sent.every((bytes) => bytes.length <= 32_768));
  assert.deepEqual(Buffer.concat(sent), Buffer.concat([first, ...Array(total).fill(part)]));
  assert.equal(result.localModel.streamBytes, first.length + total * part.length);
});

/** A loopback speech server that makes its audio in blocks, one every
 * `everyMs`, and notes when the desktop closed its request before the end. */
async function slowSpeech({ blocks = 4, everyMs = 40, type = "audio/pcm", status = 200 } = {}) {
  const made = { written: 0, closedEarly: false };
  const server = http.createServer((req, res) => {
    req.resume();
    req.on("end", () => {
      res.on("close", () => { if (!res.writableFinished) made.closedEarly = true; });
      res.writeHead(status, { "content-type": type });
      if (status !== 200) return res.end('{"error":{"message":"no such voice"}}');
      const next = () => {
        if (res.destroyed) return;
        made.written += 1;
        const block = Buffer.alloc(960, made.written);
        if (made.written < blocks) { res.write(block); setTimeout(next, everyMs); } else res.end(block);
      };
      next();
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return { made, server, base: `http://127.0.0.1:${server.address().port}/v1` };
}

// M-20261207-025: a call's voice made on the person's computer reaches the
// call as it is made, not as one file once the whole sentence is done.
test("a spoken answer the server asked to stream crosses the desktop link block by block, its audio type on each", async () => {
  const { made, server, base } = await slowSpeech({ blocks: 4, everyMs: 60 });
  try {
    const sent = [];
    const spoken = { ...media("/audio/speech", { json: '{"input":"Bonjour","voice":"warm","response_format":"pcm"}' }), arguments: { streamResponse: true } };
    const result = await executeLocalModel(spoken, () => base, undefined, undefined, undefined, undefined, async (chunk) => { sent.push({ ...chunk, written: made.written }); });
    assert.equal(sent[0].written, 1, "the first block left before the server made the second");
    assert.ok(sent.every((chunk) => chunk.contentType === "audio/pcm" && chunk.status === 200));
    const bytes = Buffer.concat(sent.map((chunk) => Buffer.from(chunk.data, "base64")));
    assert.equal(bytes.length, 4 * 960);
    assert.deepEqual(sent.map((chunk) => chunk.offset), sent.map((_, index) => sent.slice(0, index).reduce((sum, chunk) => sum + Buffer.from(chunk.data, "base64").length, 0)));
    assert.deepEqual(result, { localModel: { streamBytes: 4 * 960 } });
  } finally {
    server.close();
  }
});

test("a spoken answer stays one body for a server that did not ask, for a refusal and for an answer that is not audio", async () => {
  const relayed = [];
  const postChunk = async (chunk) => { relayed.push(chunk); };
  const ask = (extra = {}) => ({ ...media("/audio/speech", { json: '{"input":"Bonjour"}' }), ...extra });
  // a server from before the relay never asks: the whole answer, as before
  let fake = await slowSpeech();
  try {
    const whole = await executeLocalModel(ask(), () => fake.base, undefined, undefined, undefined, undefined, postChunk);
    assert.equal(whole.localModel.contentType, "audio/pcm");
    assert.equal(Buffer.from(whole.localModel.bodyBase64, "base64").length, 4 * 960);
  } finally { fake.server.close(); }
  // a refused voice comes back whole with its status, for the server to sort
  fake = await slowSpeech({ status: 400, type: "application/json" });
  try {
    const refused = await executeLocalModel(ask({ arguments: { streamResponse: true } }), () => fake.base, undefined, undefined, undefined, undefined, postChunk);
    assert.equal(refused.localModel.status, 400);
    assert.match(refused.localModel.body, /no such voice/);
  } finally { fake.server.close(); }
  // an answer that names no audio type is read whole, and an image never streams
  fake = await slowSpeech({ type: "text/plain" });
  try {
    const text = await executeLocalModel(ask({ arguments: { streamResponse: true } }), () => fake.base, undefined, undefined, undefined, undefined, postChunk);
    assert.equal(text.localModel.contentType, "text/plain");
    const image = await executeLocalModel({ ...media("/images/generations", { json: "{}" }), arguments: { streamResponse: true } }, () => fake.base, undefined, undefined, undefined, undefined, postChunk);
    assert.equal(typeof image.localModel.body, "string");
  } finally { fake.server.close(); }
  assert.equal(relayed.length, 0);
});

test("a call that stops listening stops the relay and closes the computer's request", async () => {
  const { made, server, base } = await slowSpeech({ blocks: 20, everyMs: 30 });
  try {
    let posts = 0;
    const spoken = { ...media("/audio/speech", { json: '{"input":"A long answer"}' }), arguments: { streamResponse: true } };
    // the server's chunk route answers "no longer active" once the person spoke over the voice
    await assert.rejects(executeLocalModel(spoken, () => base, undefined, undefined, undefined, undefined, async () => {
      if (++posts > 1) throw new Error("The local chat stream is no longer active.");
    }), /no longer active/);
    for (const started = Date.now(); !made.closedEarly && Date.now() - started < 2000;) await new Promise((resolve) => setTimeout(resolve, 10));
    assert.equal(made.closedEarly, true, "the speech server saw its request closed");
    assert.ok(made.written < 20, `the speech server stopped after ${made.written} of 20 blocks`);
  } finally {
    server.close();
  }
});

test("the first loopback suggestion uses the generic local server label", () => {
  assert.equal(SEED_ENDPOINTS[0].label, SEED_ENDPOINTS.find((row) => row.id === "desk8002").label);
});

test("a shared local model server must identify itself before a keyed retry", async () => {
  const base = SEED_ENDPOINTS.find((row) => row.id === "desk8000").baseUrl;
  const identity = { ready: false, model_loaded: false, engine_type: "demo", model_lifecycle: null };
  for (const health of [null, {}, { ...identity, model_loaded: "false" }, { ...identity, model_lifecycle: undefined }, "redirect", identity]) {
    const sent = [];
    const result = await probeLoopbackCatalog(base, async (url, init) => {
      assert.equal(init.redirect, "error");
      const keyed = new Headers(init.headers).has("authorization");
      sent.push(keyed);
      if (url.endsWith("/health")) return health === "redirect" ? new Response(null, { status: 302 }) : Response.json(health);
      if (!keyed) return new Response(null, { status: 401 });
      return Response.json({ data: [] });
    }, "demo-pass");
    assert.deepEqual(sent, health === identity ? [false, false, true] : [false, false]);
    assert.equal(result.status, health === identity ? "empty" : "needs_key");
  }
});

test("a local model server lists only the text models of the announcing owner", () => {
  assert.deepEqual(modelIdsFromPayload({ data: [
    { id: "embed-story", owned_by: "luma", capabilities: ["text"] },
    { id: "paint", owned_by: "luma", capabilities: ["image"] },
    { id: "other", owned_by: "nova", capabilities: ["text"] },
    { id: "silent", owned_by: "luma" },
    { id: "broken", owned_by: "luma", capabilities: "text" },
  ] }), ["embed-story"]);
});

test("the desktop carries only the announced thinking levels and default for each model", () => {
  assert.deepEqual(modelDetailsFromPayload({ data: [
    { id: "luma", reasoning: { efforts: ["low", "high"], default: "high", note: "private" } },
    { id: "plain" },
  ] }), [{ id: "luma", thinking_levels: ["low", "high"], default_thinking_level: "high" }, { id: "plain" }]);
});

// GAP-5a (#9211): downloading the first model onto a fresh Ollama.

test("a pull goes to /api/pull at the server root, on a realistic /v1 base, and nowhere else", async () => {
  const seen = [];
  const fetchImpl = async (url, init) => {
    seen.push(url);
    return new Response('{"status":"success"}', { status: 200, headers: { "content-type": "application/json" } });
  };
  const pull = (http_path = "/api/pull") => ({ action: "local_model", endpoint: "deskdemo", http_method: "POST", http_path, json: '{"model":"demo-chat","stream":false}', timeout_seconds: 60 });
  // Ollama serves /api/pull at the root: http://127.0.0.1:11434/v1/api/pull is a 404.
  const result = await executeLocalModel(pull(), () => "http://127.0.0.1:11434/v1", fetchImpl);
  assert.equal(result.localModel.status, 200);
  assert.equal(result.localModel.body, '{"status":"success"}');
  assert.deepEqual(seen, ["http://127.0.0.1:11434/api/pull"]);
  // localhost too, and only a root /api/pull: the guard still names the exact path.
  await executeLocalModel(pull(), () => "http://localhost:11434/v1", fetchImpl);
  assert.equal(seen[1], "http://localhost:11434/api/pull");
  // A path outside the allowlist never fetches.
  await assert.rejects(() => executeLocalModel(pull("/api/push"), () => "http://127.0.0.1:11434/v1", fetchImpl));
  await assert.rejects(() => executeLocalModel({ ...pull(), endpoint: "not-a-desk" }, () => "http://127.0.0.1:11434/v1", fetchImpl));
  // The other paths still go under the base's /v1.
  await executeLocalModel({ ...pull(), http_path: "/chat/completions" }, () => "http://127.0.0.1:11434/v1", fetchImpl);
  assert.equal(seen.at(-1), "http://127.0.0.1:11434/v1/chat/completions");
  assert.equal(seen.length, 3);
});

test("a fresh Ollama with no models still takes the first pull through the bridge", async () => {
  // One Ollama: /v1/models answers an empty list until a model lands.
  let models = [];
  let pulls = 0;
  const ollama = http.createServer((req, res) => {
    let body = "";
    req.on("data", (chunk) => { body += chunk; });
    req.on("end", () => {
      const send = (value, status = 200) => { res.statusCode = status; res.setHeader("content-type", "application/json"); res.end(JSON.stringify(value)); };
      if (req.url === "/v1/models") return send({ models });
      if (req.url === "/api/pull") {
        pulls++;
        models = [JSON.parse(body).model];
        return send({ status: "success" });
      }
      res.statusCode = 404; send({ error: "not found" });
    });
  });
  await new Promise(resolve => ollama.listen(0, "127.0.0.1", resolve));
  const published = { models: null };
  let queue = null;
  const org = http.createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    const send = (value, status = 200) => { res.statusCode = status; res.setHeader("content-type", "application/json"); res.end(JSON.stringify(value)); };
    if (req.url === "/api/auth/session") return send({ kind: "session", identity: "perspicax" });
    if (req.url === "/api/me/preferences") return send({ preferences: {} });
    if (req.url === "/api/desktop-bridge/connect") return send({ ok: true });
    if (req.url === "/api/me/local-models") return send({ expose: true, share: false, endpoints: [{ id: "deskdemo", label: "Ollama", baseUrl: `http://127.0.0.1:${ollama.address().port}/v1` }] });
    if (req.url.endsWith("/local-models")) { published.models = JSON.parse(body); return send({ ok: true }); }
    if (req.url.endsWith("/poll")) {
      const job = queue?.() ?? null;
      return send({ job });
    }
    if (req.url.endsWith("/result")) return send({ ok: true });
    res.statusCode = 404; send({});
  });
  await new Promise(resolve => org.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${org.address().port}`;
  const bridge = createDesktopBridge({
    environment: () => ({ id: "org", name: "Example", origin }), fetch: globalThis.fetch, cookieHeader: async () => "",
    home: os.tmpdir(), attachmentsDir: path.join(os.tmpdir(), "sagax-bridge-pull"), activityFile: path.join(os.tmpdir(), `sagax-bridge-pull-${process.pid}.jsonl`),
    WebSocketImpl: null, retryMs: 50, localModelFreshMs: 300,
  });
  try {
    bridge.sync();
    // The endpoint answers "empty": it publishes no models but stays addressable.
    for (let tries = 0; tries < 100 && published.models === null; tries++) await new Promise(resolve => setTimeout(resolve, 20));
    assert.deepEqual(published.models, { endpoints: [], probes: [{ id: "deskdemo", status: "empty" }] });
    // The server queues the pull job; the bridge runs it at the root /api/pull.
    queue = (() => {
      let sent = false;
      return () => {
        if (sent) return null;
        sent = true;
        return { id: "11111111-2222-4333-8444-555555555555", operation: { action: "local_model", endpoint: "deskdemo", http_method: "POST", http_path: "/api/pull", json: '{"model":"demo-chat","stream":false}', timeout_seconds: 60 } };
      };
    })();
    for (let tries = 0; tries < 200 && pulls === 0; tries++) await new Promise(resolve => setTimeout(resolve, 20));
    assert.equal(pulls, 1, "the pull reached the root /api/pull");
    // The next probe publishes the model the pull just landed. The 15 s tick
    // can probe with a stale answer still fresh, so a few refreshes span it.
    for (let tries = 0; tries < 200 && published.models.endpoints.length === 0; tries++) {
      await bridge.refreshLocalModels();
      if (published.models.endpoints.length === 0) await new Promise(resolve => setTimeout(resolve, 300));
    }
    assert.deepEqual(published.models.endpoints.map((row) => row.models), [["demo-chat"]]);
  } finally {
    bridge.close();
    org.close();
    ollama.close();
  }
});
