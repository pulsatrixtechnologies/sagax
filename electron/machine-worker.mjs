// The desktop app checks in with each organization server the person is
// signed in to, and runs that person's machine-hosted turns on this
// computer. pi keeps its own directory (PI_CODING_AGENT_DIR, or ~/.pi/agent
// on the local server). Approvals are answered in the organization
// conversation and delivered to the engine here. No key is stored.
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { createAuthBackoff } from "./auth-backoff.mjs";

const DEVICE_ID = /^[\w-]{1,80}$/;

export function publishEngines(instances) {
  if (!Array.isArray(instances)) return [];
  const engines = [];
  for (const instance of instances) {
    if (!instance || typeof instance.instanceId !== "string") continue;
    if (instance.snapshot?.state === "unavailable") continue;
    const options = Array.isArray(instance.models?.options) ? instance.models.options : [];
    const models = [];
    for (const option of options) {
      if (!option || typeof option.id !== "string" || !option.id.trim()) continue;
      models.push({ id: option.id.trim().slice(0, 200), label: String(option.label || option.id).slice(0, 200) });
      if (models.length >= 80) break;
    }
    const fallback = typeof instance.models?.default === "string" ? instance.models.default.trim() : "";
    if (!models.length && fallback) models.push({ id: fallback.slice(0, 200), label: fallback.slice(0, 200) });
    if (!models.length) continue;
    const driverKind = typeof instance.driverKind === "string" ? instance.driverKind.slice(0, 60) : "";
    engines.push({
      instanceId: instance.instanceId.trim().slice(0, 120),
      label: String(instance.displayName || instance.instanceId).slice(0, 120),
      ...(driverKind ? { driverKind } : {}),
      models,
    });
    if (engines.length >= 40) break;
  }
  return engines;
}

export function readMachineIdentity(file, deps = {}) {
  const read = deps.readFileSync ?? fs.readFileSync;
  const write = deps.writeFileSync ?? fs.writeFileSync;
  const mkdir = deps.mkdirSync ?? fs.mkdirSync;
  const hostname = deps.hostname ?? (() => os.hostname());
  const random = deps.random ?? (() => randomBytes(8).toString("hex"));
  let deviceId = "";
  try {
    const parsed = JSON.parse(read(file, "utf8"));
    if (parsed && typeof parsed.deviceId === "string" && DEVICE_ID.test(parsed.deviceId)) deviceId = parsed.deviceId;
  } catch {
    deviceId = "";
  }
  if (!deviceId) {
    deviceId = `computer-${random()}`;
    mkdir(path.dirname(file), { recursive: true });
    write(file, `${JSON.stringify({ deviceId })}\n`);
  }
  const name = String(hostname() || "computer").split(".")[0].replace(/[^\w -]/g, "").trim().slice(0, 80) || "computer";
  return { deviceId, name };
}

function abortedError(signal) {
  const reason = signal?.reason;
  if (reason instanceof Error) return reason;
  return new Error(typeof reason === "string" && reason ? reason : "This operation was aborted");
}

async function readSse(response, onEvent, signal) {
  if (signal?.aborted) throw abortedError(signal);
  const reader = response.body?.getReader?.();
  if (!reader) {
    const text = await response.text();
    if (signal?.aborted) throw abortedError(signal);
    for (const block of text.split("\n\n")) {
      if (signal?.aborted) throw abortedError(signal);
      const line = block.split("\n").find((item) => item.startsWith("data:"));
      if (line) await onEvent(JSON.parse(line.slice(5).trim()));
    }
    return;
  }
  const onAbort = () => { void reader.cancel().catch(() => {}); };
  signal?.addEventListener("abort", onAbort, { once: true });
  try {
    const decoder = new TextDecoder();
    let buffer = "";
    while (true) {
      const { value, done } = await reader.read();
      if (signal?.aborted) throw abortedError(signal);
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let split = buffer.indexOf("\n\n");
      while (split >= 0) {
        const block = buffer.slice(0, split);
        buffer = buffer.slice(split + 2);
        const line = block.split("\n").find((item) => item.startsWith("data:"));
        if (line) await onEvent(JSON.parse(line.slice(5).trim()));
        if (signal?.aborted) throw abortedError(signal);
        split = buffer.indexOf("\n\n");
      }
    }
  } finally {
    signal?.removeEventListener("abort", onAbort);
  }
}

/** Bound on silence from a local engine run while the computer stays online.
 * Each notice from the engine (progress, tool activity, text) restarts the
 * timer; only a run that says nothing for this long is ended. Heartbeats keep
 * the computer registered; without this bound a hung engine never ends. */
export const MACHINE_RUN_TIMEOUT_MS = 15 * 60_000;

/** How many reads in a row this computer's own server may fail to answer
 * before the model list kept from the last good read is dropped. Until then
 * an unreadable list stays unknown, not empty, and a computer restarting its
 * local server keeps the models the organization already shows. Past this
 * many, the kept list is too old to claim: the computer publishes none until
 * a read answers again, so it never advertises a model it no longer serves
 * (#5994). */
export const MODEL_LIST_STALE_READS = 3;

export function createMachineWorker({
  origins,
  localOrigin,
  identity,
  fetchOrg,
  fetchLocal,
  log = () => {},
  waitMs = 20_000,
  requestTimeoutMs = 30_000,
  runTimeoutMs = MACHINE_RUN_TIMEOUT_MS,
  engines,
  now = Date.now,
  random = Math.random,
}) {
  let stopped = false;
  let chain = null;
  let stopping = new AbortController();
  let generation = 0;
  const retries = new Map();
  const sleep = (ms) => delay(ms, undefined, { signal: stopping.signal }).catch(() => {});

  // A request to a server that accepted the connection and never answers
  // (frozen, or a network that changed under it) ends here, so the next
  // attempt can register again. Stopping the worker still cancels it at once.
  const bounded = (ms = requestTimeoutMs) => AbortSignal.any([stopping.signal, AbortSignal.timeout(ms)]);

  // The last list this computer's own server answered. A list that could not
  // be read is unknown, never empty: publishing [] would erase the models
  // the organization already shows for this computer. The keep is bounded by
  // MODEL_LIST_STALE_READS reads in a row, so a computer whose local server
  // went away stops claiming the models it last confirmed (#5994).
  let knownEngines = null;
  let unreadReads = 0;
  let enginesNote = "";
  // One line per reason, not one per cycle: a person reporting a computer
  // that published no model reads why it published none (#5994). A list the
  // app hands in has no reason of its own to report.
  const noteEngines = (note) => {
    if (engines) return;
    if (note !== enginesNote && note) log(`machine worker: ${note}`);
    enginesNote = note;
  };
  /** What this computer's server answers now; throws when it answers nothing. */
  const readEngines = async () => {
    if (engines) {
      const provided = await engines();
      if (!Array.isArray(provided)) throw new Error("this computer gave no model list");
      return provided;
    }
    const response = await fetchLocal(`${localOrigin()}/api/instances`, { cache: "no-store", signal: bounded() });
    if (!response.ok) throw new Error(`status ${response.status}`);
    const body = await response.json();
    return publishEngines(body.instances);
  };
  const loadEngines = async () => {
    try {
      knownEngines = await readEngines();
      unreadReads = 0;
      noteEngines(knownEngines.length ? "" : "no model is ready on this computer, so it publishes none");
    } catch (error) {
      if (!stopped) noteEngines(`this computer's models could not be listed (${error instanceof Error ? error.message : String(error)})`);
      if (!knownEngines) return null;
      unreadReads += 1;
      if (unreadReads < MODEL_LIST_STALE_READS) return knownEngines;
      // The kept list has aged out: publish none, and a read that answers
      // brings the models back on the next cycle.
      knownEngines = null;
      noteEngines("the model list kept from this computer is too old to publish, so it publishes none");
      return [];
    }
    return knownEngines;
  };
  /** `engines` is left out while the list is unknown: the server keeps what it has. */
  const registration = (device, published) => ({
    deviceId: device.deviceId,
    name: device.name,
    ...(published ? { engines: published } : {}),
  });

  const postJson = (fetchImpl, url, body, signal = stopping.signal) => fetchImpl(url, {
    method: "POST",
    credentials: "include",
    redirect: "error",
    cache: "no-store",
    signal,
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });

  /** Why a request failed, in the words the server or this computer's own
   * server gave: a person reading the conversation gets a reason and not a
   * shrug (#6019). */
  const refusal = async (response, fallback) => {
    try {
      const body = await response.json();
      const error = body && typeof body.error === "string" ? body.error.trim() : "";
      return error || fallback;
    } catch {
      return fallback;
    }
  };

  const runTurn = async (origin, device, turn, published) => {
    const messageId = turn.messageId;
    if (!messageId) return;
    // One line per step of this turn, on this computer: taken, started,
    // answered or failed. The turn's id only: never a name, never the words
    // of the message (#6019).
    log(`machine worker: turn taken (${messageId})`);
    const query = turn.botId ? `?botId=${encodeURIComponent(turn.botId)}` : "";
    const resultUrl = `${origin}/api/workers/${device.deviceId}/turns/${encodeURIComponent(messageId)}`;
    let beat;
    let terminalDelivered = false;
    try {
      const loaded = await fetchOrg(`${resultUrl}${query}`, {
        credentials: "include", redirect: "error", cache: "no-store", signal: stopping.signal,
      });
      if (!loaded.ok) throw new Error(await refusal(loaded, "This computer could not retrieve the turn."));
      const job = await loaded.json();
      beat = setInterval(() => {
        void postJson(fetchOrg, `${origin}/api/workers`, registration(device, published), bounded()).catch(() => undefined);
      }, 15_000);
      const local = await postJson(fetchLocal, `${localOrigin()}/api/machine-runs`, {
        instanceId: job.model?.instanceId,
        model: job.model?.model,
        ...(job.model?.effort ? { effort: job.model.effort } : {}),
        prompt: job.prompt,
        ...(job.bot?.soul ? { system: job.bot.soul } : {}),
        botId: job.botId,
        history: job.history ?? [],
      });
      if (!local.ok) throw new Error(`This computer could not start the turn: ${await refusal(local, "no reason given")}`);
      log(`machine worker: turn started (${messageId})`);
      let runId = "";
      // Silence bound: each engine notice restarts the timer. A long honest
      // run that keeps reporting is not cut; only a quiet one is.
      const silence = new AbortController();
      let silenceTimer = null;
      const armSilence = () => {
        clearTimeout(silenceTimer);
        if (silence.signal.aborted || stopping.signal.aborted) return;
        silenceTimer = setTimeout(() => {
          try { silence.abort(new Error("This computer's model stopped answering.")); } catch { /* already */ }
        }, runTimeoutMs);
      };
      armSilence();
      const runDeadline = AbortSignal.any([stopping.signal, silence.signal]);
      try {
        await readSse(local, async (notice) => {
          armSilence();
          if (typeof notice.runId === "string") runId = notice.runId;
          if (notice.kind === "progress" || notice.kind === "reply" || notice.kind === "failed") {
            const delivered = await postJson(fetchOrg, resultUrl, notice, bounded());
            if (!delivered.ok) throw new Error(await refusal(delivered, "The server could not receive the turn's result."));
            if (notice.kind === "reply" || notice.kind === "failed") {
              terminalDelivered = true;
              log(`machine worker: turn ${notice.kind === "reply" ? "answered" : "failed"} (${messageId})`);
            }
            return;
          }
          if (notice.kind !== "approval") return;
          // The engine is waiting on the person: silence is not engine quiet.
          clearTimeout(silenceTimer);
          await postJson(fetchOrg, `${origin}/api/workers/${device.deviceId}/turns/${encodeURIComponent(messageId)}`, {
            kind: "approval",
            requestId: notice.requestId,
            tool: notice.tool,
            summary: notice.summary ?? "",
          }, bounded());
          const deadline = Date.now() + 10 * 60_000;
          let decision = null;
          while (!stopped && Date.now() < deadline && !decision) {
            await sleep(1_000);
            const again = await fetchOrg(`${origin}/api/workers/${device.deviceId}/turns/${encodeURIComponent(messageId)}${query}`, {
              credentials: "include",
              redirect: "error",
              cache: "no-store",
              signal: stopping.signal,
            });
            if (!again.ok) continue;
            const body = await again.json();
            decision = (body.approvals ?? []).find((row) => row.requestId === notice.requestId && row.behavior) ?? null;
          }
          await postJson(fetchLocal, `${localOrigin()}/api/machine-runs/${runId}/answer`, {
            requestId: notice.requestId,
            behavior: decision?.behavior ?? "deny",
            ...(decision?.message ? { message: decision.message } : {}),
          }, bounded());
          armSilence();
        }, runDeadline);
      } catch (error) {
        if (silence.signal.aborted && !stopping.signal.aborted) {
          throw new Error("This computer's model stopped answering.");
        }
        throw error;
      } finally {
        clearTimeout(silenceTimer);
      }
      if (!terminalDelivered) throw new Error("This computer stopped before replying.");
      await postJson(fetchOrg, resultUrl, { kind: "done" }, bounded());
    } catch (error) {
      // Even an unavailable local server, a broken stream or a deliberate
      // worker stop must settle the claimed turn on its organization.
      const reason = error instanceof Error && typeof error.message === "string" ? error.message.trim().slice(0, 300) : "";
      if (!terminalDelivered) {
        log(`machine worker: turn failed (${messageId}): ${stopped ? "this computer stopped" : reason || "no reason given"}`);
        try {
          const timedOut = /stopped answering/i.test(reason);
          const base = stopped
            ? "This computer stopped before finishing the turn."
            : timedOut
              ? "This computer's model stopped answering. Ask again, or run this bot on the organization server."
              : "This computer could not finish the turn.";
          const delivered = await postJson(fetchOrg, resultUrl, {
            kind: "failed",
            // the reason this computer or its server gave, next to the sentence
            // the person already knows (#6019): a failure never says nothing
            text: timedOut ? base : (reason ? `${base} (${reason})` : base),
          }, AbortSignal.timeout(10_000));
          if (!delivered.ok) throw new Error("result refused");
        } catch { log("machine worker: could not deliver the interrupted turn's failure"); }
      }
    } finally {
      clearInterval(beat);
    }
  };

  const cycle = async () => {
    const list = origins().filter((origin) => typeof origin === "string" && origin);
    for (const origin of retries.keys()) if (!list.includes(origin)) retries.delete(origin);
    if (!list.length) return;
    const published = await loadEngines();
    const device = identity();
    for (const origin of list) {
      if (stopped) return;
      let retry = retries.get(origin);
      if (!retry) {
        retry = { backoff: createAuthBackoff({ random }), at: 0 };
        retries.set(origin, retry);
      }
      if (retry.at > now()) continue;
      try {
        const registered = await postJson(fetchOrg, `${origin}/api/workers`, registration(device, published), bounded());
        if (!registered.ok) throw Object.assign(new Error(`Registration refused (${registered.status})`), { status: registered.status });
        const pull = await postJson(fetchOrg, `${origin}/api/workers/${device.deviceId}/pull`, { waitMs }, bounded(waitMs + requestTimeoutMs));
        if (!pull.ok) throw Object.assign(new Error(`Turn polling refused (${pull.status})`), { status: pull.status });
        const body = await pull.json();
        const turns = Array.isArray(body.turns) && body.turns.length
          ? body.turns
          : (body.ids ?? []).map((messageId) => ({ messageId }));
        for (const turn of turns) await runTurn(origin, device, turn, published);
        retry.backoff.reset();
        retry.at = 0;
      } catch (error) {
        // An older server with no worker route needs the same long pause
        // as a refused session, rather than a request every 250 ms.
        const pause = retry.backoff.next(error?.status === 404 ? { status: 401 } : error);
        retry.at = now() + ([401, 403, 404].includes(error?.status) ? Math.max(60_000, pause) : pause);
        log(`machine worker: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
  };

  const loop = async () => {
    while (!stopped) {
      let failed = false;
      try {
        await cycle();
      } catch (error) {
        // Nothing ends this loop but stop(): a cycle that throws outside a
        // server's own retry (this computer's identity file, the list of
        // servers) is tried again, never the end of the worker until the
        // app restarts.
        failed = true;
        if (!stopped) log(`machine worker: ${error instanceof Error ? error.message : String(error)}`);
      }
      if (stopped) return;
      let idle = failed;
      try { idle ||= !origins().length; } catch { idle = true; }
      await sleep(idle ? 5_000 : 250);
    }
  };

  const worker = {
    cycle,
    start() {
      if (chain && !stopped) return chain;
      const requested = ++generation;
      if (chain) return chain.catch(() => {}).then(() => requested === generation ? worker.start() : undefined);
      stopped = false;
      stopping = new AbortController();
      chain = loop().finally(() => { chain = null; });
      return chain;
    },
    stop() {
      generation++;
      stopped = true;
      stopping.abort();
      return chain ?? Promise.resolve();
    },
  };
  return worker;
}
