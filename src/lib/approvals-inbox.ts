// The Inbox tray's data on the client (shared/approvals-inbox.ts for
// the shape, server/routes/approvals-inbox.ts for the routes): the list,
// kept fresh while the screen is open, the bulk answer, the arrival chime,
// and the plain words a row reads as. Never an id on screen.
import { useCallback, useEffect, useRef, useState } from "react";

import { inboxKey, type InboxApproval, type InboxHeldSignal, type InboxLostAccess, type InboxPayload } from "../../shared/approvals-inbox";
import type { PersonAttentionCard, PersonAttentionItem } from "../../shared/person-attention";
import { approvalAction } from "@/lib/approval-describe";
import { t } from "@/lib/i18n";
import { plainPreviewText } from "@/lib/plain-preview";
import { questionCardTitle } from "@/lib/question-card-title";
import { approvalChime } from "@/lib/notification-preferences";
import { api, type Message } from "@/state/store";
import { publishLostEngineAccess } from "./lost-engine-access";
import { readableError } from "./plain-error";
import { webAudioAllowed } from "./audio-gate";
import { useOrgApprovalsVersion } from "./org-approvals";
import { secretCardWords } from "@/lib/secret-card-words";

/** Where a card was raised, in words: its room, else its routine (a
 * routine run's hidden task, 2026-11-04), else its conversation's title. */
export function inboxWhere(entry: Pick<InboxApproval, "roomName" | "routineName" | "threadTitle">): string {
  if (entry.roomName) return entry.roomName;
  if (entry.routineName) return t("routines.post.routine", { name: entry.routineName });
  return entry.threadTitle ?? "";
}

/** #4438: `opened`, the screen's first read: the bots re-check their cards
 * whose facts are old (never on a poll). */
export async function loadInbox(history: boolean, opened = false, ignored = false): Promise<InboxPayload> {
  const query = [history ? "history=1" : "", opened ? "opened=1" : "", ignored ? "ignored=1" : ""].filter(Boolean).join("&");
  return api<InboxPayload>(`/api/approvals${query ? `?${query}` : ""}`);
}

const INBOX_CHANGED = "sagax:inbox-changed";
/** A request was answered or set aside here: the bell reads its count again. */
export function noteInboxChanged(): void {
  window.dispatchEvent(new Event(INBOX_CHANGED));
}

export async function setInboxIgnored(entry: Pick<InboxApproval, "threadId" | "requestId">, ignored: boolean): Promise<void> {
  await api("/api/approvals/ignored", {
    method: "POST",
    body: JSON.stringify({ threadId: entry.threadId, requestId: entry.requestId, ignored }),
  });
  noteInboxChanged();
}

export interface BulkAnswer {
  decision: "allow" | "deny";
  answered: number;
  results: Array<{ key: string; ok: boolean; code?: string; message?: string }>;
}

export async function bulkAnswer(decision: "allow" | "deny", entries: readonly Pick<InboxApproval, "threadId" | "requestId">[], always = false): Promise<BulkAnswer> {
  return api<BulkAnswer>("/api/approvals/bulk", {
    method: "POST",
    body: JSON.stringify({ decision, items: entries.map((entry) => ({ threadId: entry.threadId, requestId: entry.requestId })), ...(always && decision === "allow" ? { rule: "allow" } : {}) }),
  });
}

/** #2689: a bot's "needs you" card leaves the Today box. */
export async function markHandled(entry: Pick<InboxApproval, "botId" | "threadId" | "requestId">): Promise<void> {
  const messageId = entry.requestId.startsWith("attention:") ? entry.requestId.slice("attention:".length) : "";
  await api("/api/approvals/handled", { method: "POST", body: JSON.stringify({ botId: entry.botId, threadId: entry.threadId, messageId }) });
}

/** #2689: a proactive proposal answered from the Today box. */
export async function answerProactive(entry: Pick<InboxApproval, "botId" | "proactiveId">, accept: boolean): Promise<void> {
  if (!entry.proactiveId) return;
  await api(`/api/bots/${encodeURIComponent(entry.botId)}/proactive/${encodeURIComponent(entry.proactiveId)}`, { method: "POST", body: JSON.stringify({ accept }) });
}

/** #4233: what the signal gate held, read on Today up to `upTo`: the server
 * clears it, so neither Today nor the brief says it again. */
export async function readHeld(upTo: number): Promise<void> {
  await api("/api/approvals/held/read", { method: "POST", body: JSON.stringify({ upTo }) });
}

function heldKey(item: InboxHeldSignal): string {
  return `${item.at}:${item.botId ?? ""}:${item.threadId ?? ""}:${item.title}`;
}

/** #4233: the held signals the screen shows, newest first: what the server
 * serves is added to what this screen already showed (the server clears it
 * once read, so it would vanish on the next poll otherwise). */
export function mergeHeld(shown: readonly InboxHeldSignal[], served: readonly InboxHeldSignal[]): InboxHeldSignal[] {
  const byKey = new Map(shown.map((item) => [heldKey(item), item]));
  for (const item of served) byKey.set(heldKey(item), item);
  return [...byKey.values()].sort((a, b) => b.at - a.at);
}

/** #4233: "While you were quiet" on Today. While `active` (the Waiting tab
 * is on screen), what the server serves is shown and marked read up to the
 * newest one; it stays on this screen until dismissed or the screen closes. */
export function useHeldSignals(served: readonly InboxHeldSignal[] | undefined, active: boolean): { shown: InboxHeldSignal[]; dismiss: () => void } {
  const [shown, setShown] = useState<InboxHeldSignal[]>([]);
  const readUpTo = useRef(0);
  useEffect(() => {
    if (!active || !served?.length) return;
    setShown((was) => {
      const next = mergeHeld(was, served);
      return next.length === was.length ? was : next;
    });
    const newest = Math.max(...served.map((item) => item.at));
    if (newest <= readUpTo.current) return;
    const before = readUpTo.current;
    readUpTo.current = newest;
    // not cleared: the next poll serves it again and the read is retried
    readHeld(newest).catch(() => { readUpTo.current = before; });
  }, [served, active]);
  const dismiss = useCallback(() => setShown([]), []);
  return { shown, dismiss };
}

const POLL_MS = 6_000;
/** The History reads 30 days of the decision log: polled far less often. */
const HISTORY_POLL_MS = 60_000;

/** The Inbox bell and Today count the same server-scoped requests.
 * `enabled` false: nothing is read and the count is 0. */
export function useInboxCount(person: string | null | undefined, signal: number, enabled = true): number {
  const [snapshot, setSnapshot] = useState<{ person: typeof person; count: number }>();
  const orgVersion = useOrgApprovalsVersion();
  useEffect(() => {
    if (!enabled) return;
    let generation = 0;
    const refresh = async () => {
      const requested = ++generation;
      try {
        const next = await api<{ count: number; lostAccess?: InboxLostAccess[] }>("/api/approvals?count=1");
        if (requested !== generation) return;
        setSnapshot({ person, count: next.count ?? 0 });
        // [D-20261211-016] the bots a refused engine access stopped come with the count
        publishLostEngineAccess(next.lostAccess);
      } catch { /* retry on the next refresh */ }
    };
    void refresh();
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") void refresh();
    }, POLL_MS);
    window.addEventListener(INBOX_CHANGED, refresh);
    return () => {
      generation++;
      window.clearInterval(timer);
      window.removeEventListener(INBOX_CHANGED, refresh);
    };
  }, [person, signal, orgVersion, enabled]);
  return enabled && snapshot?.person === person ? snapshot?.count ?? 0 : 0;
}

/** The list while the screen is open: loaded at once, again every few
 * seconds while the window is visible, and whenever `signal` changes (the
 * store's own count of conversations waiting on the person). `arrived`
 * names the cards that were not there on the previous load. */
export function useInbox(history: boolean, signal: string, ignored = false): {
  data: InboxPayload | null;
  error: string | null;
  refresh: () => Promise<void>;
  arrived: ReadonlySet<string>;
} {
  const [data, setData] = useState<InboxPayload | null>(null);
  const [error, setError] = useState<string | null>(null);
  const orgVersion = useOrgApprovalsVersion();
  const [arrived, setArrived] = useState<ReadonlySet<string>>(new Set());
  const known = useRef<Set<string> | null>(null);
  const options = useRef({ history, ignored });
  options.current = { history, ignored };
  const generation = useRef(0);

  const refresh = useCallback(async () => {
    const requested = ++generation.current;
    try {
      // the first read is the person opening the screen
      const { history, ignored } = options.current;
      const next = await loadInbox(history, known.current === null, ignored);
      if (requested !== generation.current) return;
      publishLostEngineAccess(next.lostAccess);
      const active = next.pending.map((entry) => entry.key);
      const keys = new Set([...active, ...(next.ignored ?? []).map((entry) => entry.key)]);
      const fresh = known.current ? active.filter((key) => !known.current!.has(key)) : [];
      known.current = keys;
      if (fresh.length) {
        setArrived(new Set(fresh));
        playApprovalChime();
      }
      setData((previous) => (history || !previous ? next : { ...next, history: previous.history }));
      setError(null);
    } catch (cause) {
      if (requested === generation.current) setError(readableError(cause));
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh, history, signal, ignored, orgVersion]);

  useEffect(() => {
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") void refresh();
    }, history ? HISTORY_POLL_MS : POLL_MS);
    return () => window.clearInterval(timer);
  }, [refresh, history]);

  return { data, error, refresh, arrived };
}

let audio: AudioContext | null = null;

/** Two soft notes, quiet and short. Off in Settings > Notifications
 * (approvalChime), and never while the window is hidden. */
export function playApprovalChime(): void {
  if (!approvalChime.enabled()) return;
  if (typeof document !== "undefined" && document.visibilityState !== "visible") return;
  const Context = typeof window !== "undefined"
    ? (window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext)
    : undefined;
  if (!Context || (!audio && !webAudioAllowed())) return;
  try {
    audio ??= new Context();
    const start = audio.currentTime + 0.01;
    for (const [index, frequency] of [880, 1318.5].entries()) {
      const at = start + index * 0.09;
      const tone = audio.createOscillator();
      const gain = audio.createGain();
      tone.type = "sine";
      tone.frequency.value = frequency;
      gain.gain.setValueAtTime(0, at);
      gain.gain.linearRampToValueAtTime(0.06, at + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.32);
      tone.connect(gain).connect(audio.destination);
      tone.start(at);
      tone.stop(at + 0.34);
    }
  } catch {
    // no sound is fine
  }
}

// ── words ───────────────────────────────────────────────────────────────

const UUID = /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi;
const LONG_HEX = /\b[0-9a-f]{16,}\b/gi;
const PREFIXED_ID = /\b(?:pr|thr|req|msg|bot)_[A-Za-z0-9-]{8,}\b/g;

/** A line with every raw identifier taken out (a UUID, a hash, a prefixed
 * id): the screen never shows one. */
export function withoutIds(text: string): string {
  return text.replace(UUID, "…").replace(LONG_HEX, "…").replace(PREFIXED_ID, "…").replace(/\s+/g, " ").trim();
}

function capital(text: string): string {
  return text ? text.charAt(0).toLocaleUpperCase() + text.slice(1) : text;
}

function cardOf(entry: InboxApproval): NonNullable<Message["card"]> | undefined {
  return (entry.message as Message | undefined)?.card ?? undefined;
}

/** A bot's "needs you" card on a Today row (#2689). */
export function attentionOf(entry: InboxApproval): PersonAttentionCard | undefined {
  return entry.kind === "attention" ? (entry.message as Message | undefined)?.attention ?? undefined : undefined;
}

function attentionLine(item: PersonAttentionItem): string {
  if (item.fallbackStatus === "failed") return t("needsYou.failed");
  if (item.fallbackStatus === "partial") return t("needsYou.partial");
  return plainPreviewText(item.text);
}

/** The row's title: the question, the proposal's own title, or what the
 * bot wants to do, in the reader's language. */
export function inboxTitle(entry: InboxApproval): string {
  const attention = attentionOf(entry);
  if (entry.kind === "attention") {
    const first = attention?.items[0] ? attentionLine(attention.items[0]) : "";
    return first.trim() ? withoutIds(first).slice(0, 240) : t("approvals.kind.attention");
  }
  if (entry.kind === "form") {
    // #4234: a routine run's form: its words, else its routine's name
    const first = ((entry.message as Message | undefined)?.text ?? "").split("\n").map((line) => line.trim()).find(Boolean) ?? "";
    const words = first ? plainPreviewText(first) : "";
    return withoutIds(words || entry.routineName || t("approvals.kind.form")).slice(0, 240);
  }
  if (entry.kind === "handoff") {
    // #9864: the words of the card itself, as the conversation draws it
    const { signIn, secret } = (entry.message ?? {}) as Message;
    if (signIn) return t("signIn.cardLabel", { name: entry.botName, site: signIn.site });
    if (secret?.vault?.domain) return t("vault.card.title", { site: secret.vault.domain });
    return secret ? withoutIds(secretCardWords(secret, entry.botName).label) : t("approvals.kind.attention");
  }
  const card = cardOf(entry);
  if (entry.kind === "question") {
    // M-20261119-045: the bot's words read as words, never their Markdown
    const raw = card?.questionRequest?.questions?.[0]?.question ?? (card ? questionCardTitle(card) : undefined);
    const question = raw ? plainPreviewText(raw) : undefined;
    return question?.trim() ? withoutIds(question) : t("approvals.kind.question");
  }
  if (entry.kind === "proposal") {
    return card?.title?.trim() ? withoutIds(card.title) : t("approvals.kind.proposal");
  }
  const tool = card?.mcpTool ?? card?.tool ?? entry.tool;
  return capital(withoutIds(approvalAction(tool, card?.toolInput ?? card?.subtitle, card?.toolHints ?? entry.toolHints)));
}

/** One line under the title: the command, the choices, or the change. */
/** A row's one line under its title. #2936: `code` only for a real
 * command excerpt (a Run command card), drawn in the mono font; the bot's
 * own words and a question's choices are prose, drawn in the text font. */
export interface InboxPreview {
  text: string;
  code: boolean;
}

export function inboxPreview(entry: InboxApproval): InboxPreview {
  const prose = (text: string): InboxPreview => ({ text, code: false });
  if (entry.kind === "attention") {
    const rest = attentionOf(entry)?.items.slice(1).map(attentionLine) ?? [];
    return prose(withoutIds(rest.join(" · ")).slice(0, 240));
  }
  if (entry.kind === "handoff") {
    const { signIn, secret } = (entry.message ?? {}) as Message;
    return prose(withoutIds(signIn?.reason ?? secret?.reason ?? "").slice(0, 240));
  }
  // #4234: a form is answered in its conversation, at the run's row
  if (entry.kind === "form") return prose("");
  const card = cardOf(entry);
  if (!card) return prose("");
  if (entry.kind === "question") {
    const options = card.questionRequest?.questions?.[0]?.options?.map((option) => option.label) ?? [];
    return prose(withoutIds(options.join(" · ")));
  }
  const command = card.commandAllowlist?.command;
  if (command) return { text: withoutIds(command), code: true };
  const first = (card.subtitle ?? "").split("\n").find((line) => line.trim()) ?? "";
  if (!first || /^\s*[{[]/.test(first)) return prose("");
  return prose(withoutIds(first).slice(0, 240));
}

/** #2936 (unified chat, never a thread): where "Open {bot}'s chat" goes,
 * the bot's chat on the card's own message, as a notification's tap. */
export function inboxChatTarget(entry: Pick<InboxApproval, "botId" | "threadId" | "messageId" | "message" | "chatTarget">): { botId: string; threadId: string; cardId?: string } {
  if (entry.chatTarget) return entry.chatTarget;
  const cardId = entry.messageId ?? (entry.message as Message | undefined)?.id;
  return { botId: entry.botId, threadId: entry.threadId, ...(cardId ? { cardId } : {}) };
}

export { inboxKey };
