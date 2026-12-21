// Local models on this computer (electron/desktop-bridge.mjs).
// Keep the loopback check in step with shared/desktop-local-models.ts.
// The server names an endpoint id. This process resolves that id to a
// loopback base it published and fetches only the allowlisted path.
// The request body is never logged.
import { isUtf8 } from "node:buffer";

export const SEED_ENDPOINTS = [
  { id: "desk8002", label: "Splash", baseUrl: "http://127.0.0.1:8002/v1" },
  { id: "desk9337", label: "llama-server", baseUrl: "http://127.0.0.1:9337/v1" },
  { id: "desk9338", label: "Local server", baseUrl: "http://127.0.0.1:9338/v1" },
  { id: "desk8000", label: "Local server", baseUrl: "http://127.0.0.1:8000/v1" },
  { id: "desk11434", label: "Ollama", baseUrl: "http://127.0.0.1:11434/v1" },
  { id: "desk52415", label: "EXO", baseUrl: "http://127.0.0.1:52415/v1" },
  { id: "desk1234", label: "LM Studio", baseUrl: "http://127.0.0.1:1234/v1" },
  { id: "desk8888", label: "Unsloth", baseUrl: "http://127.0.0.1:8888/v1" },
];

const HOST_ID = /^desk[a-z0-9]{3,24}$/;
// GAP-5a (#9211): /api/pull is the one path that downloads a model onto the
// computer (the server sends it only for an Ollama endpoint, local-model-transfers.ts).
const PATHS = new Set(["/models", "/chat/completions", "/messages", "/api/pull"]);
const METHODS = new Set(["GET", "POST"]);
const MODEL_ID = /^[\w][\w./:+-]*$/;
const RESPONSE_CAP = 1_500_000;
export const LOCAL_MODEL_JSON_BYTES = 1_000_000;
export const LOCAL_CHAT_JSON_BYTES = 32 * 1024 * 1024;

/** Only a chat on the published model carries a conversation and inline photos. */
export function isLocalModelChat(operation) {
  return operation.action === "local_model" && operation.http_method === "POST"
    && (operation.http_path === "/chat/completions" || operation.http_path === "/messages");
}

export function localModelJsonLimit(operation) {
  return isLocalModelChat(operation) ? LOCAL_CHAT_JSON_BYTES : LOCAL_MODEL_JSON_BYTES;
}

// The bearer this process sends to a loopback server. A per-endpoint API key
// the person set on this computer (desktop-side only) when there is one, else
// the anonymous "local" token that Ollama/LM Studio ignore and a key-required
// server refuses with 401. The key stays on this computer: it is only
// ever an Authorization header on a request to 127.0.0.1, never logged, never
// sent to the organization server, never put in a request body.
function bearerToken(apiKey) {
  return typeof apiKey === "string" && apiKey.length > 0 ? apiKey : "local";
}

export function normalizeLoopbackBase(input) {
  if (typeof input !== "string" || input.length === 0 || input.length > 200) return null;
  let url;
  try { url = new URL(input); } catch { return null; }
  if (url.protocol !== "http:") return null;
  const host = url.hostname.toLowerCase();
  if (host !== "127.0.0.1" && host !== "localhost") return null;
  if (url.username || url.password || url.search || url.hash) return null;
  const path = url.pathname.replace(/\/+$/, "") || "/";
  if (path !== "/v1") return null;
  if (!url.port || !/^[0-9]+$/.test(url.port)) return null;
  const port = Number(url.port);
  if (!Number.isInteger(port) || port < 1 || port > 65535) return null;
  return `http://${host}:${port}/v1`;
}

const SHARED_MODEL_PORT = new URL(SEED_ENDPOINTS.find(row => row.id === "desk8000").baseUrl).port;

// Several services can listen on the same discovery port. A challenge
// alone does not identify a local model server.
export function sharedModelPort(base) {
  return URL.parse(base)?.port === SHARED_MODEL_PORT;
}

export async function discoverModelCatalog(base, send, init) {
  const anonymous = { method: "GET", signal: init.signal, redirect: "error" };
  const response = await send(base + "/models", anonymous);
  const catalog = { response, authenticated: false };
  const headers = new Headers(init.headers);
  if (response.status !== 401 || !(headers.has("authorization") || headers.has("x-api-key"))) return catalog;
  const health = await send(base.replace(/\/v1$/, "") + "/health", anonymous);
  if (!health.ok) return catalog;
  const identity = await health.json().catch(() => null);
  if (typeof identity?.ready !== "boolean" || typeof identity.model_loaded !== "boolean" ||
      typeof identity.engine_type !== "string" || !identity.engine_type.trim() ||
      !Object.hasOwn(identity, "model_lifecycle")) return catalog;
  return { response: await send(base + "/models", { ...init, redirect: "error" }), authenticated: true };
}

// A capability catalog identifies its text provider on the records.
// Other formats keep their usual chat and media classification.
export function textCatalogOwner(records) {
  return records.find(row => typeof row?.owned_by === "string" && row.owned_by.trim() &&
    Array.isArray(row.capabilities) && row.capabilities.some(use =>
      use === "text" || use === "embedding" || use === "rerank" || use === "vision"))?.owned_by;
}

export function modelIdsFromPayload(payload) {
  const records = Array.isArray(payload)
    ? payload
    : payload && typeof payload === "object" && Array.isArray(payload.data)
      ? payload.data
      : payload && typeof payload === "object" && Array.isArray(payload.models)
        ? payload.models
        : [];
  const owner = textCatalogOwner(records);
  const ids = [];
  for (const record of records) {
    const id = typeof record === "string" ? record : record && typeof record === "object" ? (record.id ?? record.name) : null;
    if (typeof id !== "string" || !MODEL_ID.test(id)) continue;
    if (owner) {
      if (record.owned_by === owner && Array.isArray(record.capabilities) && record.capabilities.includes("text")) ids.push(id);
      continue;
    }
    const low = id.toLowerCase();
    if (low.includes("embed") || low.includes("bge-") || low.includes("nomic")) continue;
    ids.push(id);
  }
  return ids;
}

// Capability strings a local server announces per model. Copy of
// LOCAL_MODEL_CAPABILITIES in shared/local-model-engines.ts (the desktop does
// not read TypeScript); a server test holds the two equal.
export const LOCAL_MODEL_CAPABILITIES = [
  "chat.completions",
  "messages",
  "completions",
  "responses",
  "images.generations",
  "audio.speech",
  "audio.transcriptions",
  "systemone",
];

/**
 * Display facts a server may add to /v1/models (OpenRouter-style
 * rows): `name`, `context_length`, `capabilities` and `ready`. Only ids that modelIdsFromPayload keeps
 * get a row, so an embedding model never comes back through here.
 */
export function modelDetailsFromPayload(payload) {
  const records = Array.isArray(payload)
    ? payload
    : payload && typeof payload === "object" && Array.isArray(payload.data)
      ? payload.data
      : payload && typeof payload === "object" && Array.isArray(payload.models)
        ? payload.models
        : [];
  const keep = new Set(modelIdsFromPayload(payload));
  const details = [];
  for (const record of records) {
    if (!record || typeof record !== "object") continue;
    const id = record.id ?? record.name;
    if (typeof id !== "string" || !keep.has(id)) continue;
    // oxlint-disable-next-line no-control-regex -- strip control characters from a model name
    const name = typeof record.name === "string" ? record.name.replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, 80) : "";
    const raw = record.context_length ?? record.top_provider?.context_length;
    const contextLength = Number.isSafeInteger(raw) && raw > 0 && raw <= 100_000_000 ? raw : undefined;
    const capabilities = Array.isArray(record.capabilities) && record.capabilities.includes("text") && record.owned_by
      ? ["chat.completions"]
      : Array.isArray(record.capabilities)
      ? [...new Set(record.capabilities.filter((item) => typeof item === "string" && LOCAL_MODEL_CAPABILITIES.includes(item)))].slice(0, 8)
      : [];
    // Send only level names and the default, never the raw server record.
    const choices = record.reasoning?.efforts ?? record.thinking_levels ?? record.thinkingLevels;
    const preferred = record.reasoning?.default ?? record.default_thinking_level ?? record.defaultThinkingLevel;
    const levels = Array.isArray(choices) ? choices.filter(value => typeof value === "string") : [];
    details.push({
      ...(record.reasoning === false ? { reasoning: false } : levels.length ? {
        thinking_levels: levels,
        ...(typeof preferred === "string" ? { default_thinking_level: preferred } : {}),
      } : {}),
      id,
      ...(name && name !== id ? { name } : {}),
      ...(contextLength ? { contextLength } : {}),
      ...(capabilities.length ? { capabilities } : {}),
      ...(typeof record.ready === "boolean" ? { ready: record.ready } : {}),
    });
  }
  return details;
}

/** Probe one loopback base. Returns model ids, or null when it did not answer
 * /v1/models with a readable body (down, timed out, or refused for a key). */
export async function probeLoopbackModels(base, fetchImpl = globalThis.fetch, apiKey) {
  const probed = await probeLoopbackCatalog(base, fetchImpl, apiKey);
  return probed && (probed.status === "answered" || probed.status === "empty") ? probed.models : null;
}

// A definite "no" holds for a minute (it was 5 s: with the 15 s tick that
// was one POST every tick against a server that does not speak it).
const ANTHROPIC_FRESH_MS = 60_000;
// A "yes" stays fresh for 10 minutes, so the 15 s catalog tick does not
// repeat the check. The body is empty: this is not a generation queued
// behind a real turn.
const ANTHROPIC_YES_FRESH_MS = 10 * 60_000;
const ANTHROPIC_PROBE_TIMEOUT_MS = 8000;
const anthropicCache = new Map();

// No model, no max_tokens, no messages. Naming the first catalog id and
// setting max_tokens to 1 loads that model on Ollama and LM Studio, and
// Some servers generate one token for an empty messages array. GET /v1/models
// already says the server is up. An empty object is refused before inference
// when /v1/messages exists, and a 404 means the route does not.
const ANTHROPIC_PROBE_BODY = "{}";

/**
 * Does this loopback server answer the Anthropic protocol at /v1/messages?
 * The catalog GET /v1/models is the list. This check does not generate and
 * does not name a model. It posts an empty object. A server that has the
 * route refuses it (400, or any status other than 404, 405 and 501) before
 * it loads or runs anything. A 404, 405 or 501 is the route missing, and
 * that refusal is enough: the body is not read to turn a 404 into a yes.
 * A "no" is cached for a minute and a "yes" for 10 minutes. A probe that
 * gets no answer (timeout, the server busy with a long generation) or a 5xx
 * is not an answer: it keeps the last definite one, so a busy server is not
 * reported as one that does not speak the protocol (2026-10-18).
 */
export async function probeAnthropicMessages(base, fetchImpl = globalThis.fetch, now = Date.now, apiKey, normalize = normalizeLoopbackBase) {
  const normalized = normalize(base);
  if (!normalized) return false;
  const hit = anthropicCache.get(normalized);
  if (hit && now() - hit.at < (hit.ok ? ANTHROPIC_YES_FRESH_MS : ANTHROPIC_FRESH_MS)) return hit.ok;
  const token = bearerToken(apiKey);
  try {
    const response = await fetchImpl(`${normalized}/messages`, {
      method: "POST",
      redirect: "error",
      headers: {
        ...(!sharedModelPort(normalized) || apiKey ? { Authorization: `Bearer ${token}`, "x-api-key": token } : {}),
        "anthropic-version": "2023-06-01", "content-type": "application/json",
      },
      body: ANTHROPIC_PROBE_BODY,
      signal: AbortSignal.timeout(ANTHROPIC_PROBE_TIMEOUT_MS),
    });
    await response.body?.cancel?.().catch(() => {});
    if (response.status >= 500 && response.status !== 501) return keepLast(normalized, hit, now);
    const ok = response.status !== 404 && response.status !== 405 && response.status !== 501;
    anthropicCache.set(normalized, { ok, at: now() });
    return ok;
  } catch {
    return keepLast(normalized, hit, now);
  }
}

/** No answer: the last definite one holds for another fresh window, so a
 * server busy for minutes gets one probe per window, not one per 15 s tick
 * piling up behind its generation. Never answered: no, not cached. */
function keepLast(base, hit, now) {
  if (!hit) return false;
  anthropicCache.set(base, { ok: hit.ok, at: now() });
  return hit.ok;
}

/** The server stopped answering /models: what it said about /messages no longer holds. */
function forgetAnthropic(base) {
  anthropicCache.delete(base);
}

/** Test hook. */
export function resetAnthropicProbeCache() {
  anthropicCache.clear();
}

/**
 * Probe one loopback base. Returns null only for a base that is not a valid
 * loopback /v1 URL. Otherwise it always returns `{ models, details, anthropic,
 * status }` so the caller can tell the outcomes apart for the Settings panel:
 * - "answered": 200 with at least one usable model (the only case that becomes
 *   a picker row);
 * - "empty": 200 but no usable model;
 * - "needs_key": reachable but refused without credentials (401/403) — the
 *   server is up and speaks /v1, it just wants an API key;
 * - "offline": not reachable, timed out, or any other non-2xx (down/5xx).
 * `apiKey` is the per-endpoint key the person set on this computer, if any.
 * With no key the probe sends the anonymous "local" bearer, so a server that
 * requires a key reads as "needs_key" rather than being silently dropped as
 * "not responding"; with the right key that same server answers "answered".
 */
export async function probeLoopbackCatalog(base, fetchImpl = globalThis.fetch, apiKey, normalize = normalizeLoopbackBase) {
  const normalized = normalize(base);
  if (!normalized) return null;
  try {
    const shared = sharedModelPort(normalized);
    const init = {
      method: "GET",
      redirect: "error",
      headers: shared && !apiKey ? {} : { Authorization: `Bearer ${bearerToken(apiKey)}` },
      signal: AbortSignal.timeout(1200),
    };
    const { response, authenticated } = shared
      ? await discoverModelCatalog(normalized, fetchImpl, init)
      : { response: await fetchImpl(`${normalized}/models`, init), authenticated: true };
    if (!response.ok) {
      forgetAnthropic(normalized);
      const status = response.status === 401 || response.status === 403 ? "needs_key" : "offline";
      return { models: [], details: [], anthropic: false, status };
    }
    const payload = await response.json();
    const models = modelIdsFromPayload(payload);
    // A public list did not authenticate this listener. Do not send the
    // saved key in a secondary protocol probe.
    const probeKey = authenticated ? apiKey : undefined;
    return {
      models,
      details: modelDetailsFromPayload(payload),
      anthropic: models.length ? await probeAnthropicMessages(normalized, fetchImpl, undefined, probeKey, normalize) : false,
      status: models.length ? "answered" : "empty",
    };
  } catch {
    forgetAnthropic(normalized);
    return { models: [], details: [], anthropic: false, status: "offline" };
  }
}

/**
 * The media paths of the person's own local servers (D-20261129-059: their
 * images and their voice by their computer), carried exactly like the chat
 * paths above: to a published loopback base only, with the same key. Each
 * takes one method and one kind of body, and reads back at most its cap. A
 * transcription goes as the multipart body it is (`body_base64` with its
 * `content_type`); an image or a spoken answer that comes back as bytes
 * goes to the server in base64 (`bodyBase64`). Nothing else is opened. Keep
 * in step with `http_path` in server/desktop/desktop-bridge.ts
 * (electron/local-models.node-test.mjs checks both lists).
 */
export const LOCAL_MEDIA_PATHS = Object.freeze({
  "/images/generations": Object.freeze({ method: "POST", body: "json", responseCap: 12_000_000 }),
  "/audio/speech": Object.freeze({ method: "POST", body: "json", responseCap: 8_000_000 }),
  "/audio/transcriptions": Object.freeze({ method: "POST", body: "multipart", responseCap: 1_000_000 }),
  "/voices": Object.freeze({ method: "GET", body: null, responseCap: 1_000_000 }),
  "/audio/voices": Object.freeze({ method: "GET", body: null, responseCap: 1_000_000 }),
  // #8129: a decision model's questions and its answer, both small JSON
  "/systemone": Object.freeze({ method: "POST", body: "json", responseCap: 1_000_000 }),
});
/** Every path the bridge carries: the chat paths, then the media paths. */
export const LOCAL_MODEL_PATHS = Object.freeze([...PATHS, ...Object.keys(LOCAL_MEDIA_PATHS)]);
/** A transcription's audio, sent whole (a dictation clip is cut at 2 MB). */
const MULTIPART_CAP = 3_000_000;
/** That audio in base64: 4 characters for every 3 bytes. */
export const LOCAL_MEDIA_BODY_BASE64_MAX = 4_000_000;
const BASE64 = /^[A-Za-z0-9+/]*={0,2}$/;
// RFC 2046 boundary characters, quoted or not; never a line break.
const MULTIPART_TYPE = /^multipart\/form-data;[ \t]*boundary=(?:"[0-9A-Za-z'()+_,\-./:=? ]{1,70}"|[0-9A-Za-z'()+_,\-./:=?]{1,70})$/i;
/** The media answers sent back as bytes, never decoded as text. */
const BINARY_TYPE = /^(?:audio\/|image\/|application\/octet-stream(?:$|[;\s]))/i;
const SPEECH_STREAM_TYPE = /^(?:audio\/[\w.+-]+|application\/octet-stream)(?:[ \t]*;[\x20-\x7e]*)?$/i;
/** A spoken answer relayed as it comes: its audio type (raw PCM, WAV, ...)
 * on one printable header line, or null. The organization server checks
 * each block by the same rule (server/desktop/desktop-chat-stream.ts). */
export function speechStreamType(value) {
  return typeof value === "string" && value.length <= 100 && SPEECH_STREAM_TYPE.test(value) ? value : null;
}

const refused = () => new Error("This local model request was refused.");

/** The request body a path takes, checked before any fetch. */
function requestBody(operation, media) {
  if (operation.http_method !== "POST") return null;
  if (media?.body === "multipart") {
    const encoded = operation.body_base64;
    if (typeof encoded !== "string" || encoded.length > LOCAL_MEDIA_BODY_BASE64_MAX || encoded.length % 4 !== 0 || !BASE64.test(encoded)) throw refused();
    const type = operation.content_type;
    if (typeof type !== "string" || type.length > 200 || !MULTIPART_TYPE.test(type)) throw refused();
    const bytes = Buffer.from(encoded, "base64");
    if (bytes.length > MULTIPART_CAP) throw refused();
    return { body: bytes, contentType: type };
  }
  const json = typeof operation.json === "string" ? operation.json : "{}";
  if (Buffer.byteLength(json) > localModelJsonLimit(operation)) throw refused();
  return { body: json, contentType: "application/json" };
}

/**
 * Fetch one allowlisted path on a published loopback base.
 * A chat the server asked to stream (`arguments.streamResponse`, #5922) that
 * answers `text/event-stream` is relayed as it comes: blocks of at most
 * 32 KB through `postChunk` (the bridge's progress route), each acknowledged
 * before the next leaves, and the result names the bytes sent. A spoken
 * answer the server asked to stream (a call's voice, M-20261207-025) goes
 * the same way when it answers an audio type, each block naming that type:
 * the call hears its first words while the rest is still being made.
 * Anything else (an image, a buffered answer, an older server) is buffered
 * up to the cap and returned as one result.
 */
export async function executeLocalModel(operation, resolveBase, fetchImpl = globalThis.fetch, signal, allowMessages, resolveKey, postChunk) {
  if (!operation || typeof operation !== "object") throw refused();
  if (operation.url !== undefined) throw refused();
  const media = typeof operation.http_path === "string" && Object.hasOwn(LOCAL_MEDIA_PATHS, operation.http_path) ? LOCAL_MEDIA_PATHS[operation.http_path] : null;
  if (!METHODS.has(operation.http_method) || !(PATHS.has(operation.http_path) || media)) throw refused();
  // A media path takes its one method, and a body only of its own kind.
  if (media && operation.http_method !== media.method) throw refused();
  if ((operation.body_base64 !== undefined || operation.content_type !== undefined) && media?.body !== "multipart") throw refused();
  if (operation.json !== undefined && media && media.body !== "json") throw refused();
  // /messages (Claude Code) is a POST to a base the desktop probed as speaking it.
  if (operation.http_path === "/messages" && (operation.http_method !== "POST" || !(typeof allowMessages === "function" && allowMessages(operation.endpoint)))) throw refused();
  if (typeof operation.endpoint !== "string" || !HOST_ID.test(operation.endpoint)) throw refused();
  const base = normalizeLoopbackBase(typeof resolveBase === "function" ? resolveBase(operation.endpoint) : null);
  if (!base) throw refused();
  // Ollama serves /api/pull at the root of the server, not under the base's
  // /v1; every other path is appended to the base.
  const root = operation.http_path === "/api/pull" ? new URL(base).origin : base;
  const target = new URL(`${root}${operation.http_path}`);
  if (target.protocol !== "http:" || (target.hostname !== "127.0.0.1" && target.hostname !== "localhost")) {
    throw refused();
  }
  if (target.pathname !== `${new URL(base).pathname}${operation.http_path}` && target.pathname !== `${operation.http_path}`) {
    throw refused();
  }
  const request = requestBody(operation, media);
  const cap = media ? media.responseCap : RESPONSE_CAP;
  const seconds = Math.min(600, Math.max(1, Number(operation.timeout_seconds) || 120));
  const timeout = AbortSignal.timeout(seconds * 1000);
  // The per-endpoint key the person set on this computer, if any. It only
  // ever rides this Authorization header to 127.0.0.1; it is never logged or
  // returned to the organization server.
  const token = bearerToken(typeof resolveKey === "function" ? await resolveKey(operation.endpoint) : null);
  const response = await fetchImpl(target.href, {
    method: operation.http_method,
    redirect: "error",
    headers: {
      Authorization: `Bearer ${token}`,
      ...(operation.http_path === "/messages" ? { "x-api-key": token, "anthropic-version": "2023-06-01" } : {}),
      ...(request ? { "content-type": request.contentType } : {}),
    },
    ...(request ? { body: request.body } : {}),
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
  });
  const declared = response.headers.get("content-type");
  const contentType = declared ?? "application/json";
  const relayed = response.body && postChunk && operation.arguments?.streamResponse === true && response.ok && operation.http_method === "POST";
  if (relayed && ["/messages", "/chat/completions"].includes(operation.http_path) && /^text\/event-stream(?:\s*;|$)/i.test(contentType)) {
    return relayBody(response, cap, postChunk);
  }
  if (relayed && operation.http_path === "/audio/speech" && speechStreamType(contentType)) {
    return relayBody(response, cap, postChunk, contentType);
  }
  const reader = response.body?.getReader?.();
  const chunks = [];
  let bytes = 0;
  if (reader) {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength ?? value.length;
      if (bytes > cap) {
        await reader.cancel().catch(() => {});
        throw new Error("The local model response is too large.");
      }
      chunks.push(Buffer.from(value));
    }
  } else {
    const raw = typeof response.arrayBuffer === "function" ? Buffer.from(await response.arrayBuffer()) : Buffer.from(await response.text());
    if (raw.length > cap) throw new Error("The local model response is too large.");
    chunks.push(raw);
  }
  const raw = Buffer.concat(chunks);
  // A media answer that names no type is read from its bytes: an image or a
  // spoken answer is not text, and goes back as the bytes it is.
  const binary = Boolean(media) && (declared ? BINARY_TYPE.test(declared) : !isUtf8(raw));
  return {
    localModel: {
      status: response.status,
      contentType: binary && !declared ? "application/octet-stream" : contentType,
      ...(binary ? { bodyBase64: raw.toString("base64") } : { body: raw.toString("utf8") }),
    },
  };
}

/** Post the first bytes immediately, then combine bytes arriving during each
 * round trip. At most one packet is in flight and one is being filled. A
 * spoken answer's packets carry its audio type (`contentType`). */
async function relayBody(response, cap, postChunk, contentType) {
  const reader = response.body.getReader();
  const pending = Buffer.allocUnsafe(32_768);
  let used = 0, offset = 0;
  let flight, failure;
  function flush() {
    if (!used || flight || failure) return;
    const chunk = { offset, status: response.status, ...(contentType ? { contentType } : {}), data: pending.subarray(0, used).toString("base64") };
    offset += used;
    used = 0;
    flight = Promise.resolve().then(() => postChunk(chunk)).then(() => {
      flight = undefined;
      flush();
    }, (error) => {
      failure = error;
      flight = undefined;
      void reader.cancel().catch(() => {});
    });
  }
  try {
    while (!failure) {
      const { done, value } = await reader.read();
      if (done) break;
      if (offset + used + value.byteLength > cap) throw new Error("The local model response is too large.");
      for (let from = 0; from < value.byteLength;) {
        if (used === pending.length) await flight;
        if (failure) throw failure;
        const size = Math.min(pending.length - used, value.byteLength - from);
        pending.set(value.subarray(from, from + size), used);
        from += size;
        used += size;
        flush();
      }
    }
    while (flight) await flight;
    if (failure) throw failure;
    if (offset) return { localModel: { streamBytes: offset } };
    return { localModel: contentType ? { status: response.status, contentType, bodyBase64: "" } : { status: response.status, contentType: "text/event-stream", body: "" } };
  } catch (error) {
    failure = error;
    await reader.cancel().catch(() => {});
    throw error;
  } finally {
    reader.releaseLock();
  }
}
