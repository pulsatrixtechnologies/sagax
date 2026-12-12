// Fan-in event bus — port of upstream's ProviderService fan-in +
// EventNdjsonLogger tee, minus Effect. Every adapter's event stream merges
// into one bus; each event is stamped with its providerInstanceId, teed to
// a per-thread canonical NDJSON log (the debugging trick both upstream and
// agentcal lean on), and delivered to subscribers (the SSE endpoint and
// the server-side message folder).
//
// Streamed text is merged here, once, for every engine on every kind of
// install: a provider sends a reply as hundreds of small text deltas, and
// each would otherwise be its own log line, listener call and SSE frame. The
// bus publishes the first text of a stream at once, then holds a thread's
// text for at most DELTA_MERGE_MS and publishes it as one delta, sooner when
// anything else happens on that thread, so the order
// of events never changes.
//
// The log redacts each published text on its own, so a secret that arrives
// in two of them would be written in two halves no masking recognizes. Per
// stream, the log's copy of a text stops where a secret may still be
// unfinished (streamedSecretCut). Another event, and another stream, leave
// that tail where it is until the turn ends. A flush writes it with an
// unfinished secret's prefix masked. Listeners get every text whole and at
// once: only the log's lines are cut differently.
import { basename, join } from "node:path";

import { EVENTS_DIR } from "../config.ts";
import { flushNativeLog } from "../drivers/native.ts";
import { appendLog, logAppended, registerSealedLog, sealLogLines } from "../encryption/content-at-rest.ts";
import { threadLogsForgotten } from "../threads/forgotten-threads.ts";
import { toolKeepSteps } from "../tools/tool-keep.ts";
import { maskUncertainSecretPrefix, redactSecrets, streamedSecretCut, unfinishedSecretTail } from "../redact.ts";
import { batchSaves } from "../save-batch.ts";
import { capThreadLog, currentThreadLogCap } from "../threads/thread-log-rotation.ts";
import { newId, type ProviderInstance, type RuntimeEvent, type RuntimeEventListener } from "../contracts.ts";
import { reportBackgroundError } from "../background-error.ts";
import { SpecialTokenFilter } from "./special-token-filter.ts";
import { isHeldRequestId, type HeldRequests } from "./held-requests.ts";
import { claudeAiConnectorCall, connectorCallActs } from "../../shared/connector-call.ts";

/** Marks an adapter whose respondToRequest already answers held ids. */
const HELD_WRAPPED = Symbol("sagax.heldRequestsWrapped");

const INCOMPLETE_LOG_MESSAGE =
  "Canonical event history is incomplete: Sagax could not write one or more events to disk. Live updates will continue.";

/** How long a thread's streamed text waits to be merged with what follows. */
const DELTA_MERGE_MS = 50;

/** One append of adjacent lines. Keeps a single slow write from holding the
 * whole backlog, and keeps the lines that arrived in one turn together. */
const MAX_BATCH_LINES = 64;

/** In-memory ceiling. Past this, live delivery continues and the canonical
 * log records the same incomplete-history marker a failed disk write does. */
const MAX_QUEUED_EVENTS = 4096;
const MAX_QUEUED_BYTES = 32 * 1024 * 1024;

/** Disk append used by the canonical log. Sync throws and async rejections
 * are both write failures. Tests and the persistence bench inject their own. */
export type EventLogAppend = (
  path: string,
  data: string,
  options?: { mode?: number },
) => void | Promise<void>;

// The canonical log holds what the engine said and did: each line is sealed
// under its thread's key (docs/content-encryption.md), its type and time in
// the clear for the readers' filters.
registerSealedLog({
  dir: EVENTS_DIR,
  scope: (_record, file) => ({ thread: basename(file, ".ndjson") }),
  projection: (record) => ({ type: record.type, createdAt: record.createdAt, ...(typeof record.itemType === "string" ? { itemType: record.itemType } : {}) }),
  perFile: true,
});

const defaultAppend: EventLogAppend = (path, data, options) => appendLog(path, data, options);

/** `line` is the event as the log writes it, redacted and serialized once
 * when it is queued, not again at write time (port de l'amont). */
type QueuedLog = { event: RuntimeEvent; line: string; bytes: number };

/** The canonical log is a file people paste into bug reports: credential
 * shaped content is scrubbed as the native tee does, and a widget's whole
 * ConnectWise result never reaches it. */
function logLine(event: RuntimeEvent): string {
  // content.delta is the hot path under a streaming turn: only the delta
  // text can carry a secret shape, so skip the deep object walk.
  if (event.type === "content.delta") {
    return JSON.stringify({ ...event, delta: typeof event.delta === "string" ? redactSecrets(event.delta) : event.delta });
  }
  return JSON.stringify(redactSecrets(withoutPrivateFields(event)));
}

type TextDelta = Extract<RuntimeEvent, { type: "content.delta" }>;

/** A ConnectWise call's whole result is read once for its widget and is
 * never logged: the widget the message keeps is its record. */
export function withoutPrivateFields(event: RuntimeEvent): RuntimeEvent {
  if (event.type !== "item.completed" || event.itemType !== "tool" || event.resultText === undefined) return event;
  const { resultText: _resultText, ...rest } = event;
  return rest;
}

/** Two deltas are one stream when only their text, id and time differ. */
function sameStream(a: TextDelta, b: TextDelta): boolean {
  return a.provider === b.provider && a.providerInstanceId === b.providerInstanceId && a.turnId === b.turnId &&
    a.itemId === b.itemId && a.streamKind === b.streamKind && a.synthetic === b.synthetic;
}

/** A turn ending, a session ending, or a terminal runtime error. The queued
 * lines up to and including this event are flushed rather than left batched. */
function isTerminalEvent(event: RuntimeEvent): boolean {
  if (event.type === "turn.completed" || event.type === "cap.exhausted" || event.type === "session.exited") {
    return true;
  }
  return event.type === "runtime.error" && event.terminal === true;
}

/** Returns a promise of the event to publish (the same one, or a copy with
 * a server-read field) to hold it, or null to publish it now. A rejection
 * publishes the event as it was. A hold settles within GATE_MAX_MS unless
 * it names a longer `maxMs` (a sign-in probe, whose own timeout is longer
 * than a screen-app read). */
export const GATE_MAX_MS = 3_000;
export type PublishHold = Promise<RuntimeEvent> & { maxMs?: number };
export type PublishGate = (event: RuntimeEvent) => PublishHold | null;

export class EventBus {
  private listeners = new Set<RuntimeEventListener>();
  private unsubscribes = new Map<string, () => void>();
  private pendingLogWarnings = new Map<string, RuntimeEvent>();
  /** Per thread: the streamed text not yet published, and when it goes. */
  private pendingText = new Map<string, { event: TextDelta; timer: ReturnType<typeof setTimeout> }>();
  /** Per thread: the stream whose text last went out (identity only, no
   * words), so the first delta of a new stream is published at once.
   * Forgotten on the thread's next non-text event. */
  private lastStreamed = new Map<string, TextDelta>();
  /** Per stream: the end of its text the log has not written yet. Keyed so one stream's tail waits through another
   * stream and through any event that is not the end of its turn. */
  private unlogged = new Map<string, TextDelta>();
  /** A stream whose open secret was already written masked. The raw tail stays so the rest of the value can arrive;
   * writing that same tail again would put the partial value back. */
  private openFlushed = new Set<string>();
  private readonly appendLog: EventLogAppend;
  /** Accepted events not yet handed to the append, in publish order. */
  private queued: QueuedLog[] = [];
  private queuedBytes = 0;
  private pumping = false;
  private kickScheduled = false;
  private readonly drainWaiters: Array<() => void> = [];
  /** Coalesce consecutive drops, but put their marker in the ordinary FIFO. */
  private readonly queuedLogWarnings = new Map<string, RuntimeEvent>();

  constructor(appendLog: EventLogAppend = defaultAppend, followUps?: (threadId: string) => boolean) {
    this.specialTokens = new SpecialTokenFilter(followUps);
    this.appendLog = appendLog;
  }

  /** #3346: requests the server holds outside any engine. */
  private heldRequests: HeldRequests | null = null;

  setHeldRequests(held: HeldRequests | null): void {
    this.heldRequests = held;
  }

  /** #3349 (L6): whether the turn on a thread mounted the speaker's own
   * claude.ai connectors (its connector plan, connectors/turn-plan.ts). */
  private claudeAiOwn: ((threadId: string) => boolean) | null = null;

  setConnectorPlanLookup(lookup: ((threadId: string) => boolean) | null): void {
    this.claudeAiOwn = lookup;
  }

  /** #3349 (L6): a native ask of the speaker's own claude.ai connector
   * carries the facts a hub call of it carries (held-requests.ts): the
   * provider's own id of the call as its rule key, a connector of the
   * person's own account, and outbound when it does more than read. So the
   * person's approval settings decide it as they decide the same call
   * through call_connector, from any engine. Only on a turn whose plan
   * mounted that person's own connectors; any other ask is left as is. */
  private withConnectorFacts(event: RuntimeEvent): RuntimeEvent {
    if (event.type !== "request.opened" || event.requestType !== "permission" || event.questions?.length) return event;
    const call = claudeAiConnectorCall(event.mcpTool ?? event.tool);
    if (!call || !this.claudeAiOwn?.(event.threadId)) return event;
    const acts = event.outbound === true || connectorCallActs(call.id);
    return { ...event, mcpTool: call.id, engineConnector: true, accountConnector: true, ...(acts ? { outbound: true } : {}) };
  }

  attach(instances: ProviderInstance[]) {
    for (const instance of instances) {
      this.detach(instance.instanceId);
      this.wrapRespond(instance);
      const unsub = instance.adapter.onEvent((event) => {
        // hard invariant borrowed from correlateRuntimeEventWithInstance:
        // an adapter may only emit events for its own driver kind
        if (event.provider !== instance.driverKind) {
          console.error(`bus: dropped cross-driver event from ${instance.instanceId}`);
          return;
        }
        // #3346: only the server sets connectorHub (a request it holds
        // itself): whatever an adapter wrote there is dropped, like screenApp
        if (event.type === "request.opened" && "connectorHub" in event) {
          const { connectorHub: _dropped, ...clean } = event;
          event = clean as RuntimeEvent;
        }
        event = this.withConnectorFacts(event);
        this.publish({ ...event, providerInstanceId: instance.instanceId });
      });
      this.unsubscribes.set(instance.instanceId, unsub);
    }
  }

  /** #3346: every answer to a request goes through the engine instance's
   * respondToRequest (a person's card, auto mode, an org or owner rule, the
   * approval expiry). A held id is the server's own request: it is answered
   * here and never reaches the engine; a held id nobody holds (an answer
   * after a restart) is "unavailable". Wrapped once per adapter, in place,
   * so every caller that already holds the adapter goes through it. */
  private wrapRespond(instance: ProviderInstance) {
    const adapter = instance.adapter as ProviderInstance["adapter"] & { [HELD_WRAPPED]?: true };
    if (adapter[HELD_WRAPPED]) return;
    const original = adapter.respondToRequest.bind(adapter);
    adapter.respondToRequest = async (threadId, requestId, decision) => {
      if (!isHeldRequestId(requestId)) return original(threadId, requestId, decision);
      return this.heldRequests?.respond(threadId, requestId, decision) ?? "unavailable";
    };
    adapter[HELD_WRAPPED] = true;
  }

  /** 2026-10-21 (parité R10, ligne 80): a gate that may hold one event while
   * it reads something asynchronously (the app of a screen action), so no
   * subscriber ever blocks on it. While an event of a thread is held, later
   * events of that thread wait behind it, in order. */
  private gate: PublishGate | null = null;
  private held = new Map<string, RuntimeEvent[]>();

  setPublishGate(gate: PublishGate | null): void {
    this.gate = gate;
  }

  /** Control tokens a model wrote as text never reach a listener. */
  private readonly specialTokens: SpecialTokenFilter;

  publish(event: RuntimeEvent) {
    for (const clean of this.specialTokens.filter(event)) this.publishClean(clean);
  }

  private publishClean(event: RuntimeEvent) {
    // only the gate sets screenApp: whatever an adapter wrote there is dropped
    if (event.type === "request.opened" && "screenApp" in event) {
      const { screenApp: _dropped, ...clean } = event;
      event = clean as RuntimeEvent;
    }
    const waiting = this.held.get(event.threadId);
    if (waiting) {
      waiting.push(event);
      return;
    }
    // a gate that throws publishes the event as it was (review of #954):
    // without the server's reading, the card simply asks
    let hold: PublishHold | null = null;
    try {
      hold = this.gate?.(event) ?? null;
    } catch {
      hold = null;
    }
    if (hold) {
      const queue: RuntimeEvent[] = [];
      this.held.set(event.threadId, queue);
      const release = (resolved: RuntimeEvent) => {
        if (this.held.get(event.threadId) !== queue) return;
        this.held.delete(event.threadId);
        this.publishNow(resolved);
        for (const next of queue) this.publishClean(next);
      };
      // Screen-app reads stop at GATE_MAX_MS. A hold that names a longer
      // maxMs (a sign-in probe) may wait that long. Past it, the event goes
      // as it was.
      const cap = typeof hold.maxMs === "number" && hold.maxMs > GATE_MAX_MS ? hold.maxMs : GATE_MAX_MS;
      const timer = setTimeout(() => release(event), cap);
      timer.unref?.();
      hold.then((resolved) => { clearTimeout(timer); release(resolved); }, () => { clearTimeout(timer); release(event); });
      return;
    }
    this.publishNow(event);
  }

  private publishNow(event: RuntimeEvent) {
    const pending = this.pendingText.get(event.threadId);
    if (event.type === "content.delta") {
      if (pending && sameStream(pending.event, event)) {
        pending.event = { ...pending.event, delta: pending.event.delta + event.delta };
        return;
      }
      if (pending) this.flushThread(event.threadId);
      // The first text of a stream (a reply's first word, or the words that
      // resume after a tool line) goes out at once: the person sees the
      // reply start the moment the engine does, instead of DELTA_MERGE_MS
      // later (#1952). What follows is merged as before.
      const last = this.lastStreamed.get(event.threadId);
      if (!last || !sameStream(last, event)) {
        this.lastStreamed.set(event.threadId, { ...event, delta: "" });
        this.write(event);
        return;
      }
      const timer = setTimeout(() => this.flushThread(event.threadId), DELTA_MERGE_MS);
      timer.unref?.();
      this.pendingText.set(event.threadId, { event, timer });
      return;
    }
    if (pending) this.flushThread(event.threadId);
    this.lastStreamed.delete(event.threadId);
    this.write(event);
  }

  /** Publish every thread's waiting merged text now (sync). Used before SSE
   * resume so a reconnecting client does not miss deltas still in the merge
   * window (#1971). Does not wait for disk. */
  flushPendingText(): void {
    for (const threadId of Array.from(this.pendingText.keys())) this.flushThread(threadId);
  }

  /** Publish every thread's waiting text now, and wait until the canonical
   * log has accepted every event already queued. Detach and shutdown call
   * this; a terminal event flushes the same queue. */
  flush(instanceId?: string): Promise<void> {
    this.flushPendingText();
    // Nothing follows a shutdown, or a detached instance's streams. The tail is not a finished line: an unfinished
    // secret's prefix is masked. Another instance's stream goes on, so its text keeps waiting.
    this.releaseUnlogged((rest) => instanceId === undefined || rest.providerInstanceId === instanceId, true);
    return this.flushDisk();
  }

  /** flush(), bounded for shutdown. Resolves false when the log has not
   * accepted every queued line within `ms`: the caller exits anyway and
   * says the history may be incomplete. */
  async flushWithin(ms: number): Promise<boolean> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<false>((resolve) => {
      // Not unref'd: the caller is waiting on this answer before it exits.
      timer = setTimeout(() => resolve(false), ms);
    });
    try {
      return await Promise.race([this.flush().then(() => this.pendingLogWarnings.size === 0), timeout]);
    } finally {
      clearTimeout(timer);
    }
  }

  private flushThread(threadId: string) {
    const pending = this.pendingText.get(threadId);
    if (!pending) return;
    // gone from the map before delivery: a listener may publish on this thread
    this.pendingText.delete(threadId);
    clearTimeout(pending.timer);
    this.write(pending.event);
  }

  private write(event: RuntimeEvent) {
    // Queue the canonical line first, then deliver. Queueing is synchronous
    // and the append runs later, so a slow disk never stalls the turn, and a
    // listener that publishes from inside delivery queues its event after
    // this one: the log keeps publication order.
    this.enqueue(event);
    this.deliver(event);
    if (!isTerminalEvent(event)) return;
    flushNativeLog(event.threadId);
    void this.flushDisk().catch(reportBackgroundError);
  }

  /** One stream's identity. Two deltas share a tail only when sameStream says they are one reply. */
  private streamKey(event: TextDelta): string {
    return [event.threadId, event.provider, event.providerInstanceId ?? "", event.turnId ?? "", event.itemId ?? "", event.streamKind, event.synthetic ? "1" : ""].join("\0");
  }

  /** Write the tails `match` selects. `maskPrefix` is a flush: the reply may continue nowhere, so an unfinished
   * secret's prefix is masked. The keyword of an open value stays with that stream, so characters that arrive after
   * the flush are masked with it. A turn's end writes a tail that has grown since that flush; the ordinary redaction
   * then masks the whole value. A tail the flush already masked, with nothing added, is not written again. */
  private releaseUnlogged(match: (rest: TextDelta) => boolean, maskPrefix: boolean) {
    for (const [key, rest] of this.unlogged) {
      if (!match(rest)) continue;
      const keep = maskPrefix ? unfinishedSecretTail(rest.delta) : "";
      if (maskPrefix && keep && this.openFlushed.has(key) && keep === rest.delta) continue;
      if (!maskPrefix && this.openFlushed.has(key)) {
        this.unlogged.delete(key);
        this.openFlushed.delete(key);
        continue;
      }
      this.unlogged.delete(key);
      this.queueLine(maskPrefix ? { ...rest, delta: maskUncertainSecretPrefix(rest.delta) } : rest);
      if (keep) {
        this.unlogged.set(key, { ...rest, eventId: newId(), delta: keep });
        this.openFlushed.add(key);
      } else this.openFlushed.delete(key);
    }
  }

  /** Queue the event's line, a stream's text cut where no secret is left unfinished (streamedSecretCut). */
  private enqueue(event: RuntimeEvent) {
    if (event.type === "content.delta" && typeof event.delta === "string") {
      const key = this.streamKey(event);
      const rest = this.unlogged.get(key);
      if (rest) this.openFlushed.delete(key);
      const text = (rest ? rest.delta : "") + event.delta;
      const cut = streamedSecretCut(text);
      // The rest waits as the line that will carry it: this event's own line when nothing of its text is written now,
      // a line with an id of its own otherwise. A text that waits whole writes no line yet.
      if (cut < text.length) this.unlogged.set(key, { ...event, ...(cut > 0 ? { eventId: newId() } : {}), delta: text.slice(cut) });
      else this.unlogged.delete(key);
      if (cut > 0) this.queueLine({ ...event, delta: text.slice(0, cut) });
      return;
    }
    // A turn's end closes its streams. A usage line, a tool or another stream does not: the tail stays with its stream.
    if (isTerminalEvent(event)) {
      this.releaseUnlogged((rest) => rest.threadId === event.threadId && (event.type === "session.exited" || event.turnId === undefined || rest.turnId === event.turnId), false);
    }
    this.queueLine(event);
  }

  private queueLine(event: RuntimeEvent) {
    const line = logLine(event);
    const bytes = Buffer.byteLength(line);
    const overCount = this.queued.length >= MAX_QUEUED_EVENTS;
    const overBytes = this.queued.length > 0 && this.queuedBytes + bytes > MAX_QUEUED_BYTES;
    if ((overCount || overBytes) && !isTerminalEvent(event)) {
      if (!this.queuedLogWarnings.has(event.threadId)) {
        const warning = this.logWarning(event);
        this.queuedLogWarnings.set(event.threadId, warning);
        // Reserve the exact gap position, including behind an active batch.
        // Queue before delivery because listeners may synchronously publish.
        this.push(warning);
        console.error("bus: canonical event log queue is full");
        this.deliver(warning);
      }
      return;
    }
    // A turn's end is never dropped. Any accepted event ends a run of drops;
    // a later overflow needs its own marker after this newly accepted line.
    this.queuedLogWarnings.delete(event.threadId);
    this.push(event, line, bytes);
  }

  private push(event: RuntimeEvent, line = logLine(event), bytes = Buffer.byteLength(line)) {
    this.queued.push({ event, line, bytes });
    this.queuedBytes += bytes;
    this.kick();
  }

  /** Start a drain on a microtask so a synchronous burst becomes one batch. */
  private kick() {
    if (this.pumping || this.kickScheduled) return;
    this.kickScheduled = true;
    queueMicrotask(() => {
      this.kickScheduled = false;
      if (this.queued.length === 0 || this.pumping) {
        this.settleDrain();
        return;
      }
      this.pumping = true;
      void this.drain().catch((error: unknown) => {
        console.error("bus: canonical event log drain failed", error);
      }).finally(() => {
        this.pumping = false;
        if (this.queued.length > 0) this.kick();
        else this.settleDrain();
      }).catch(reportBackgroundError);
    });
  }

  private flushDisk(): Promise<void> {
    if (this.queued.length === 0 && !this.pumping && !this.kickScheduled) return Promise.resolve();
    return new Promise((resolve) => {
      this.drainWaiters.push(resolve);
      this.kick();
    });
  }

  private settleDrain() {
    if (this.queued.length > 0 || this.pumping || this.kickScheduled) return;
    const waiters = this.drainWaiters.splice(0);
    for (const resolve of waiters) resolve();
  }

  private async drain(): Promise<void> {
    if (this.queued.length === 0) return;
    const batch = this.queued.splice(0, MAX_BATCH_LINES);
    let bytes = 0;
    for (const item of batch) bytes += item.bytes;
    this.queuedBytes -= bytes;
    const groups: { threadId: string; items: QueuedLog[] }[] = [];
    for (const item of batch) {
      const last = groups.at(-1);
      if (last && last.threadId === item.event.threadId) last.items.push(item);
      else groups.push({ threadId: item.event.threadId, items: [item] });
    }
    for (const group of groups) await this.appendGroup(group.threadId, group.items);
    if (this.queued.length > 0) await this.drain();
  }

  private async appendGroup(threadId: string, items: QueuedLog[]): Promise<void> {
    // a deleted confidential thread's log is never written again
    if (threadLogsForgotten(threadId)) { this.pendingLogWarnings.delete(threadId); return; }
    const warning = this.pendingLogWarnings.get(threadId);
    const events = items.map((item) => item.event);
    const file = join(EVENTS_DIR, `${threadId}.ndjson`);
    const plain = items.map((item) => item.line);
    const records = items.map((item) => item.event as unknown as Record<string, unknown>);
    if (warning) { plain.unshift(JSON.stringify(warning)); records.unshift(warning as unknown as Record<string, unknown>); }
    // sealed at rest under the thread's key (server/encryption/content-at-rest.ts): the
    // batch is one block, on disk when the append returns, as before
    const lines = sealLogLines(file, records, plain);
    try {
      const data = lines.join("\n") + "\n";
      await this.appendLog(file, data, { mode: 0o600 });
      // a view of this log reads what was just written from memory (server/encryption/content-at-rest.ts)
      logAppended(file, plain, data);
      if (warning) this.pendingLogWarnings.delete(threadId);
      // Best-effort size cap (#1280): an open thread's canonical log
      // otherwise grows without bound for as long as the thread stays open.
      capThreadLog(file, currentThreadLogCap());
      // each tool call reaches the tool keep of the turn's bot and person (server/tools/tool-keep.ts)
      toolKeepSteps(threadId, records);
    } catch (error) {
      this.noteDiskFailure(events[0], error);
    } finally {
      const queuedWarning = this.queuedLogWarnings.get(threadId);
      if (queuedWarning && events.includes(queuedWarning)) this.queuedLogWarnings.delete(threadId);
    }
  }

  private logWarning(event: RuntimeEvent): RuntimeEvent {
    return {
      eventId: newId(),
      provider: event.provider,
      providerInstanceId: event.providerInstanceId,
      threadId: event.threadId,
      createdAt: new Date().toISOString(),
      turnId: event.turnId,
      type: "runtime.error",
      message: INCOMPLETE_LOG_MESSAGE,
    };
  }

  /** Once per outage. Never goes back through publish(): that would retry
   * the same failed write and recurse. The marker is written with the next
   * batch that reaches disk. */
  private noteDiskFailure(event: RuntimeEvent, error: unknown) {
    if (this.pendingLogWarnings.has(event.threadId)) return;
    const warning = this.logWarning(event);
    this.pendingLogWarnings.set(event.threadId, warning);
    console.error("bus: canonical event log write failed", error);
    this.deliver(warning);
  }

  private deliver(event: RuntimeEvent) {
    batchSaves(() => {
      for (const listener of Array.from(this.listeners)) {
        try {
          listener(event);
        } catch (e) {
          console.error("bus: listener threw", e);
        }
      }
    });
  }

  subscribe(listener: RuntimeEventListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  detachAll() {
    for (const id of this.unsubscribes.keys()) this.detach(id);
  }

  detach(instanceId: string) {
    this.unsubscribes.get(instanceId)?.();
    this.unsubscribes.delete(instanceId);
    void this.flush(instanceId).catch(reportBackgroundError);
  }
}
