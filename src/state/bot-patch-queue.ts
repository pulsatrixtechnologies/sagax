import type { ApprovalMode } from "../../shared/approval-mode";
import type { BotAvatarCrop } from "../../shared/bot-avatar";
import type { MascotLook } from "../../shared/mascot-look";
import type { MascotSkinId } from "../../shared/mascot-skins";
import type { ModelSelection } from "../../shared/model-selection";
import type { ProactiveMode } from "../../shared/proactive-mode";
import type { CloudBackend, MausColor } from "../../shared/wire";

/** Where a bot works. The same union as `Bot["computer"]`, named here so this
 * module does not import the store (#1381). */
type BotComputer = "cloud" | "vm" | "local" | "browser" | "off";

/** Fields a desktop bot PATCH may write. Same shapes as `Bot`, without
 * importing it. */
type BotPatchBody = {
  name: string;
  title: string;
  description: string;
  soul: string;
  notifications: boolean;
  cloudBackend: CloudBackend;
  autoStartVps: boolean;
  keepDesktopRunning: boolean;
  color: MausColor;
  mascotExpression: string | null;
  mascotSkin: MascotSkinId | null;
  mascotLook: MascotLook | null;
  avatarUrl: string | null;
  avatarCrop: BotAvatarCrop;
  avatarZoom: number;
  avatarFocusX: number;
  avatarFocusY: number;
  bannerUrl: string | null;
  bannerPreset: import("../../shared/bot-banner").BotBannerPreset | null;
  bannerZoom: number;
  bannerFocusX: number;
  bannerFocusY: number;
  bannerEffects: import("../../shared/bot-banner").BotBannerEffects | null;
  autoApprove: boolean;
  approvalMode: ApprovalMode;
  proactiveMode: ProactiveMode;
  directTriggers: import("../../shared/direct-triggers").DirectTriggers;
  outbound: { policy: "ask" | "allow"; dailyCap: number };
  fallback: Array<{ instanceId: string; model: string }>;
  speakReplies: boolean;
  voice: string;
  voiceNotes: boolean;
  memeReplies: "auto" | "off";
  collaboratorsCreateRoutines: boolean;
  pinned: boolean;
  hidden: boolean;
  section: string;
  pinnedMessageId: string;
  chiefOfStaff: boolean;
  approvePeerComms: boolean;
  browser: boolean;
  browserProfile: string | null;
  memoryUpkeep: boolean;
  skillLearning: boolean;
  skillEditors: "self" | "primary" | "peers";
  maxReplyActions: number | null;
  builtinPlugins: Record<string, boolean>;
  products: Record<string, boolean>;
  teamMemorySharing: "shared" | "private";
  mcpServers: string[] | null;
  mcpAccounts: Record<string, string> | null;
  modelSelection: ModelSelection;
  /** The model that reads a message's pictures and writes that turn's answer, or null for the bot's own. */
  imageModelSelection: { instanceId: string; model: string } | null;
  /** #4329 lot 6: what runs the bot ("Runs with"), a driver kind; the
   * server moves the bot's model to that engine. */
  harness: string;
  /** #4417: the bot's context size, or null for the default. */
  contextWindow: number | null;
  /** When this bot's conversations compact (a share of the window or tokens), or null to follow the server. */
  compactAt: number | null;
  /** Prompt-cache keep-warm override: true/false, or null to follow the workspace. */
  cacheKeepWarm: boolean | null;
};

/** Every field written through the desktop's broad bot PATCH boundary. */
export type BotUpdatePatch = Partial<BotPatchBody> & {
  /** Where the bot's turns run. `fleet`, or a computer this person registered. */
  host?: "fleet" | { kind: "machine"; deviceId: string; model?: { instanceId: string; model: string } };


  /** null is the wire representation for clearing an explicit destination
   * and returning to Auto. Bot state itself keeps Auto as an absent field. */
  computer?: BotComputer | null;
  /** null clears this bot's own order. Absent on the overlay when not sent. */
  computerOrder?: string[] | null;
  /** Rides the PATCH body only: the server's proof that the local-auto
   * warning dialog was shown (see server/index.ts's consent gate). It must
   * reach the wire inside the coalesced body and must never fold into bot
   * state — the queue strips it from every overlay it hands back. */
  acknowledgeLocalAuto?: boolean;
  chooseAntigravityAuto?: boolean;
  /** Renderer-local marker that the elevated-risk Full access dialog was
   * confirmed. StoreProvider consumes it before the private Electron request;
   * it is never sent over HTTP or folded into bot state. */
  confirmFullAccess?: boolean;
  /** With approvalMode: every existing thread takes that level too. Full and
   * Custom go through the desktop's private grant scope; any other level
   * rides the PATCH body (the team dialog). Never a bot field. */
  applyToAllThreads?: boolean;
  /** Organization server: Full is granted over HTTP (the server checks the
   * policy, the owner and the one-time confirmation). Never a bot field. */
  organizationFullAccess?: boolean;
  /** With modelSelection, from a bulk change: a thread with a model of its
   * own keeps it, the selected one included; only followers move. Rides the
   * PATCH body, never a bot field. */
  keepThreadModels?: boolean;
  /** With modelSelection: the thread this client shows. Body only: Bot.threadId is the server's selection. */
  threadId?: string;
  /** I2, body only: the change comes from the team settings, so the bot keeps following its team. */
  teamApply?: boolean;
  /** I2, body only: the bot drops its own model or computer and follows its team again. */
  teamInherit?: Array<"model" | "computer">;
  /** #5019, body only, with soul: the person is typing in the soul editor;
   * the server files what is not persona when the editor is left. */
  soulDraft?: boolean;
};

/** A wire patch after clear-only values have been normalized for Bot state. */
export type BotStatePatch = Omit<
  BotUpdatePatch,
  "computer" | "computerOrder" | "host" | "chooseAntigravityAuto" | "acknowledgeLocalAuto" | "confirmFullAccess" | "applyToAllThreads" | "organizationFullAccess" | "keepThreadModels" | "threadId" | "teamApply" | "teamInherit" | "soulDraft"

> & {
  computer?: BotComputer;
  computerOrder?: string[];
};

interface BotPatchQueueEntry<B> {
  botId: string;
  fallback: B;
  pending: BotUpdatePatch;
  inFlight: BotUpdatePatch;
  timer: ReturnType<typeof setTimeout> | null;
  running: boolean;
  controller: AbortController | null;
  cancelled: boolean;
  idleWaiters: Array<(bot: B | null) => void>;
  /** The bot as each live-stream frame said it while the request was in flight. */
  streamed: B[];
}

export interface BotPatchQueueOptions<B> {
  delayMs?: number;
  send: (
    botId: string,
    patch: BotUpdatePatch,
    signal: AbortSignal,
    current: B,
  ) => Promise<B>;
  reconcile: (botId: string, signal: AbortSignal) => Promise<B | null>;
  onAuthoritative: (bot: B, optimisticOverlay: BotStatePatch) => void;
  onError: (error: Error) => void;
}

export interface BotPatchQueue<B> {
  enqueue: (botId: string, patch: BotUpdatePatch, fallback: B) => void;
  /** Wait for the lane to settle and return the server-authoritative bot.
   * null means there was no queued write (or the lane was cancelled). */
  flush: (botId: string) => Promise<B | null>;
  overlayFor: (botId: string) => BotStatePatch;
  /** A bot frame from the live stream, before any overlay. While a request is
   * in flight the lane keeps it, so the request's answer never replaces a
   * newer frame (see newerFrame). */
  observe: (botId: string, bot: B) => void;
  cancel: (botId: string) => void;
  /** Undo a dispose. Exists for React StrictMode, whose dev-mode mount probe
   * runs the effect cleanup once against the SAME memoized queue — without
   * this, dispose() would permanently disable saving in development. */
  revive: () => void;
  dispose: () => void;
}

const hasFields = (patch: BotUpdatePatch): boolean => Object.keys(patch).length > 0;
const hasOwn = (value: object, key: PropertyKey): boolean =>
  Object.prototype.hasOwnProperty.call(value, key);

/** The newest stream frame when it is newer than a request's answer, else
 * undefined. The server announces a write on the stream before it answers
 * (store change, then the HTTP reply), and the stream keeps its order: the
 * first frame showing the answer's values for the written fields is at or
 * before the write, so any frame after it is newer than the answer. Without
 * that frame (not arrived yet, or written fields the stream does not show)
 * the answer stands: the frames still to come fold after it. Fixes the
 * renderer smoke failure where a team renamed during a save kept its old
 * box checked: the late answer put the revoked team back (#7967). */
const newerFrame = <B>(frames: B[], answer: B, written: string[]): B | undefined => {
  if (!written.length) return undefined;
  const field = (value: B, key: string) => JSON.stringify((value as Record<string, unknown>)[key]);
  const sameAsAnswer = (frame: B) => written.every((key) => field(frame, key) === field(answer, key));
  const first = frames.findIndex(sameAsAnswer);
  // The newest frame whole: a field it leaves out (a bot moved out of every
  // section, a computer unset) was removed after the answer, so the answer
  // must not bring it back.
  return first !== -1 && first < frames.length - 1 ? frames.at(-1)! : undefined;
};

const isAbortError = (error: unknown): boolean =>
  Boolean(error && typeof error === "object" && (error as { name?: unknown }).name === "AbortError");

/** What may fold back into renderer bot state: everything except the
 * wire-only flags. One strip point covers both overlay paths. */
const stateOverlay = (patch: BotUpdatePatch): BotStatePatch => {
  const {
    chooseAntigravityAuto: _nativeChoice,
    acknowledgeLocalAuto: _localAck,
    confirmFullAccess: _fullConfirmation,
    applyToAllThreads: _allThreads,
    organizationFullAccess: _orgFull,
    keepThreadModels: _keepThreadModels,
    threadId: _threadId,
    teamApply: _teamApply,
    teamInherit: _teamInherit,
    soulDraft: _soulDraft,
    host: _host,
    computer,
    computerOrder,
    ...fields
  } = patch;
  const normalized: BotStatePatch = { ...fields };
  if (computer === null) normalized.computer = undefined;
  else if (computer !== undefined) normalized.computer = computer;
  if (computerOrder === null) normalized.computerOrder = undefined;
  else if (computerOrder !== undefined) normalized.computerOrder = computerOrder;
  return normalized;
};

/**
 * A per-bot mutation lane: edits debounce together, requests never overtake
 * one another, and every response/error is folded back from an authoritative
 * server bot while preserving only edits that were made later.
 */
export function createBotPatchQueue<B>(options: BotPatchQueueOptions<B>): BotPatchQueue<B> {
  const entries = new Map<string, BotPatchQueueEntry<B>>();
  const delayMs = options.delayMs ?? 400;
  let disposed = false;

  const settleIfIdle = (entry: BotPatchQueueEntry<B>) => {
    if (entry.running || entry.timer !== null || hasFields(entry.pending)) return;
    entries.delete(entry.botId);
    for (const resolve of entry.idleWaiters.splice(0)) resolve(entry.fallback);
  };

  const drain = async (entry: BotPatchQueueEntry<B>): Promise<void> => {
    if (disposed || entry.running || entry.timer !== null || !hasFields(entry.pending)) return;
    entry.running = true;
    const patch = entry.pending;
    entry.pending = {};
    entry.inFlight = patch;
    entry.streamed = [];
    const controller = new AbortController();
    entry.controller = controller;

    try {
      const answer = await options.send(entry.botId, patch, controller.signal, entry.fallback);
      if (disposed || entry.cancelled) return;
      const bot = newerFrame(entry.streamed, answer, Object.keys(stateOverlay(patch))) ?? answer;
      entry.fallback = bot;
      options.onAuthoritative(bot, stateOverlay(entry.pending));
    } catch (caught) {
      if (!disposed && !entry.cancelled) {
        const supersededApproval = controller.signal.aborted &&
          hasOwn(entry.pending, "approvalMode") &&
          isAbortError(caught);
        if (supersededApproval) return;
        // A rejected patch is no longer optimistic. Re-read before rolling back
        // because a lost HTTP response may still have committed and broadcast.
        entry.inFlight = {};
        let bot: B | null = entry.fallback;
        try {
          bot = await options.reconcile(entry.botId, controller.signal);
          if (bot) entry.fallback = bot;
        } catch {
          // The captured pre-edit bot is safer than leaving rejected input in
          // state when the reconciliation request is unavailable too.
        }
        // Deletion may cancel this lane while the re-read is in flight. Folding
        // that result back into state would resurrect the deleted bot.
        if (disposed || entry.cancelled) return;
        if (bot) options.onAuthoritative(bot, stateOverlay(entry.pending));
        options.onError(caught instanceof Error ? caught : new Error(String(caught)));
      }
    } finally {
      entry.controller = null;
      entry.inFlight = {};
      entry.streamed = [];
      entry.running = false;
      if (!disposed && !entry.cancelled) {
        if (hasFields(entry.pending) && entry.timer === null) void drain(entry);
        settleIfIdle(entry);
      }
    }
  };

  const schedule = (entry: BotPatchQueueEntry<B>) => {
    if (entry.timer !== null) clearTimeout(entry.timer);
    entry.timer = setTimeout(() => {
      entry.timer = null;
      void drain(entry);
    }, delayMs);
  };

  return {
    enqueue(botId, patch, fallback) {
      if (disposed || !hasFields(patch)) return;
      const entry = entries.get(botId) ?? {
        botId,
        fallback,
        pending: {},
        inFlight: {},
        timer: null,
        running: false,
        controller: null,
        cancelled: false,
        idleWaiters: [],
        streamed: [],
      };
      entries.set(botId, entry);
      entry.pending = { ...entry.pending, ...patch };
      // An all-threads scope belongs to the level it came with: a newer level
      // without one (a quick switch from Full back to Ask) is the default only.
      if (hasOwn(patch, "approvalMode") && !patch.chooseAntigravityAuto) delete entry.pending.chooseAntigravityAuto;
      if (hasOwn(patch, "approvalMode") && !hasOwn(patch, "applyToAllThreads")) delete entry.pending.applyToAllThreads;
      // #5019: a soul sent without the editor's draft flag is a whole write, sorted at once
      if (hasOwn(patch, "soul") && !hasOwn(patch, "soulDraft")) delete entry.pending.soulDraft;
      // I2: the team flags belong to the edit they came with; a later own
      // model or computer edit is the bot's own.
      if ((hasOwn(patch, "modelSelection") || hasOwn(patch, "computer")) && !hasOwn(patch, "teamApply")) delete entry.pending.teamApply;
      // A private Full/Custom grant cannot be cancelled after it crosses the
      // Electron bridge. Signal the sender as soon as a newer level exists so
      // it can compensate a late grant back to Ask before this lane advances.
      const inFlightMode = entry.inFlight.approvalMode;
      if (
        entry.running &&
        (inFlightMode === "full" || inFlightMode === "custom") &&
        hasOwn(patch, "approvalMode") &&
        patch.approvalMode !== inFlightMode
      ) {
        entry.controller?.abort();
      }
      // Execution-boundary edits must start immediately. They still share the
      // same serialized lane, but never sit behind the cosmetic 400 ms
      // debounce where a message/routine could begin under stale permissions.
      const immediate = Object.prototype.hasOwnProperty.call(patch, "approvalMode") ||
        Object.prototype.hasOwnProperty.call(patch, "modelSelection") ||
        Object.prototype.hasOwnProperty.call(patch, "host");
      if (immediate) {
        if (entry.timer !== null) clearTimeout(entry.timer);
        entry.timer = null;
        void drain(entry);
      } else {
        schedule(entry);
      }
    },

    flush(botId) {
      const entry = entries.get(botId);
      if (!entry) return Promise.resolve(null);
      if (entry.timer !== null) {
        clearTimeout(entry.timer);
        entry.timer = null;
      }
      const idle = new Promise<B | null>((resolve) => entry.idleWaiters.push(resolve));
      void drain(entry);
      settleIfIdle(entry);
      return idle;
    },

    overlayFor(botId) {
      const entry = entries.get(botId);
      return entry ? stateOverlay({ ...entry.inFlight, ...entry.pending }) : {};
    },

    observe(botId, bot) {
      const entry = entries.get(botId);
      if (entry?.running) entry.streamed.push(bot);
    },

    cancel(botId) {
      const entry = entries.get(botId);
      if (!entry) return;
      entry.cancelled = true;
      if (entry.timer !== null) clearTimeout(entry.timer);
      entry.controller?.abort();
      entries.delete(botId);
      for (const resolve of entry.idleWaiters.splice(0)) resolve(null);
    },

    revive() {
      disposed = false;
    },

    dispose() {
      disposed = true;
      for (const entry of entries.values()) {
        entry.cancelled = true;
        if (entry.timer !== null) clearTimeout(entry.timer);
        entry.controller?.abort();
        for (const resolve of entry.idleWaiters.splice(0)) resolve(null);
      }
      entries.clear();
    },
  };
}
