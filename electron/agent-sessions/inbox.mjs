import { createHash, randomUUID } from "node:crypto";
import { isSessionId, isSessionText, validAgentSessionOperation } from "./operation-rules.mjs";

const SESSION_IDLE_MS = 24 * 60 * 60 * 1000;
const MESSAGE_MAX_AGE_MS = 7 * SESSION_IDLE_MS;
const MAX_SESSIONS = 100;
const MAX_MESSAGES = 500;
const ENGINES = new Set(["claude", "codex", "gemini", "qwen", "kimi", "pi", "opencode", "cursor"]);
const idFor = (engine, native) => createHash("sha256").update(JSON.stringify([engine, native])).digest("hex").slice(0, 32);
const newId = () => randomUUID().replaceAll("-", "");
const label = (value) => value.replace(/\p{Cc}/gu, "").trim().slice(0, 100);
const shortFolder = (cwd) => label(cwd.split(/[\\/]/).filter(Boolean).at(-1) ?? "");

/** `known` holds the IDs of sessions whose hooks spoke on this computer (kept
 * by the desktop across restarts, #6550): a running session the engine
 * reports again is listed again, never one that never connected. */
export function createSessionInbox(now = Date.now, known = { has: () => false, add: () => {} }) {
  const sessions = new Map();
  const messages = new Map();

  function prune() {
    const time = now();
    for (const [id, session] of sessions) if (Math.max(session.lastActivity, session.running ?? 0) + SESSION_IDLE_MS <= time) sessions.delete(id);
    for (const [id, message] of messages) if (message.created + MESSAGE_MAX_AGE_MS <= time) messages.delete(id);
  }

  function hook(event) {
    const { engine, native, phase, cwd, name, replies, deliver } = event ?? {};
    if (!ENGINES.has(engine) || typeof native !== "string" || !native || native.length > 200) return {};
    if (!["start", "prompt", "stop", "end", "reply"].includes(phase)) return {};
    prune();
    const session = idFor(engine, native);
    if (phase === "end") {
      sessions.delete(session);
      return {};
    }
    const folder = typeof cwd === "string" ? shortFolder(cwd) : "";
    const entry = sessions.get(session);
    if (!entry && (!folder || sessions.size >= MAX_SESSIONS)) return {};
    sessions.set(session, { id: session, engine, folder: folder || entry?.folder,
      name: (typeof name === "string" && label(name)) || entry?.name || folder, lastActivity: now(),
      ...(entry?.running ? { running: entry.running } : {}) });
    known.add(session);
    if (Array.isArray(replies) && (phase === "stop" || phase === "reply")) {
      for (const reply of replies.slice(0, 10)) recordReply(session, reply);
    }
    // a prompt takes queued messages; so does a turn end whose engine continues there
    if (phase !== "prompt" && !(phase === "stop" && deliver === true)) return {};
    const pending = [];
    for (const message of messages.values()) {
      if (message.session !== session || message.status !== "queued") continue;
      message.status = "delivered";
      pending.push({ id: message.id, text: message.text });
      if (pending.length === 3) break;
    }
    return { pending };
  }

  function recordReply(session, reply) {
    if (!isSessionId(reply?.id) || !isSessionText(reply?.text)) return;
    const message = messages.get(reply.id);
    if (message?.session !== session || message.status !== "delivered") return;
    message.reply = reply.text;
    message.status = "replied";
  }

  /** The sessions an engine reports running now (Claude Code's own list): a
   * connected one is listed again after the desktop restarts and stays
   * listed while it runs, idle or not. */
  function adopt(rows) {
    if (!Array.isArray(rows)) return;
    const time = now();
    for (const row of rows.slice(0, MAX_SESSIONS)) {
      const engine = row?.engine;
      if (!ENGINES.has(engine) || typeof row.native !== "string" || !row.native || row.native.length > 200 || typeof row.cwd !== "string") continue;
      const session = idFor(engine, row.native);
      const entry = sessions.get(session);
      if (entry) {
        entry.running = time;
        continue;
      }
      const folder = shortFolder(row.cwd);
      if (!folder || !known.has(session) || sessions.size >= MAX_SESSIONS) continue;
      const started = Number.isFinite(row.startedAt) && row.startedAt <= time ? row.startedAt : time;
      sessions.set(session, { id: session, engine, folder, name: (typeof row.name === "string" && label(row.name)) || folder, lastActivity: started, running: time });
    }
  }

  function operate(args, scope) {
    if (!validAgentSessionOperation(args)) throw new Error("Invalid coding session request.");
    prune();
    if (args.kind === "list") {
      return { sessions: [...sessions.values()].sort((a, b) => b.lastActivity - a.lastActivity)
        .map(({ id, engine, folder, name, lastActivity }) => ({ id, engine, folder, name, lastActivity })) };
    }
    const owner = JSON.stringify([scope, args.actor]);
    if (args.kind === "read") {
      const message = messages.get(args.messageId);
      if (message?.owner !== owner) throw new Error("This bot has no message with that ID on this computer.");
      return { status: message.status, ...(message.status === "replied" ? { reply: message.reply } : {}) };
    }
    if (!sessions.has(args.session)) throw new Error("The coding session is no longer available.");
    if (messages.size >= MAX_MESSAGES) throw new Error("The coding session inbox is full.");
    const id = newId();
    messages.set(id, { id, owner, session: args.session, text: args.message, status: "queued", created: now() });
    return { messageId: id, status: "queued" };
  }

  return { hook, adopt, operate };
}
