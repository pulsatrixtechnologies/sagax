// The call's brain (D-20261207-027, docs/voice-mode-xai.md "The call's brain").
//
// During a call, a bot on Auto answers with the person's own local model,
// as the voice test page does: a short call instruction, the bot's card, the
// person's first name and language and the conversation's last eight text
// lines (a few kilobytes, never the bot's whole prompt), sent in one
// streamed request straight to the model server, with no harness and no
// tool, and no reasoning (D-20261207-035). Code, scripts and big work never
// reach it: Auto's own keyword reading (classifyTask, heavyWorthy,
// callLineIsHeavy) sends such a line beside the call, where the bot's usual
// model does it (startParallelTask), as before (D-20261207-037). A line whose
// answer needs the person's real data is never answered from the model
// itself: it says in one short sentence that it is looking, behind
// CALL_BRAIN_LOOK_MARK, and the bot's usual model reads the data with its
// tools and gives the answer (D-20261207-036, callBrainSaid).
// The model is picked when the call's first line needs it and held until
// the hang-up (VoiceCallSessions.holdBrain, D-20261206-112). A model that
// gives no first word in CALL_BRAIN_FIRST_WORD_MS, or cannot be reached,
// hands the line to the bot's usual model, said nowhere.
//
// This file holds the pure parts: which row, its address, the request, the
// call instruction, which lines end the call, and the answers in flight per
// conversation. The turn itself is server/index-leaves/startCallBrainTurn.ts.
import type { ChatToolDefinition } from "../drivers/chat-mcp-tools.ts";
import type { ChatToolCall } from "../drivers/openai-chat-protocol.ts";
import type { HistoryRow, HistoryScope } from "./call-context.ts";
import type { AutoEngine } from "../models/model-auto.ts";
import type { OpenAIChatMessage } from "../drivers/openai-chat-message.ts";
import type { RuntimeOptions, Usage } from "../drivers/openai-chat-types.ts";
import { createChatCompletions, UnsupportedChatToolsError } from "../drivers/openai-chat-completion.ts";
import { decodeInjectId, hostApiKey, isDesktopInjectModel, localHost } from "../drivers/local-inject.ts";
import { isDesktopHostId } from "../../shared/desktop-local-models.ts";
import type { EffortLevel } from "../../shared/model-selection.ts";
import { effortForEngine } from "../../shared/ultracode-effort.ts";
import { VOICE_MODE_LANGUAGES } from "../../shared/voice-mode.ts";
import { callTurnFailedLine } from "../../shared/api-error-speech.ts";
import en from "../../src/locales/en.json" with { type: "json" };
import de from "../../src/locales/de.json" with { type: "json" };
import es from "../../src/locales/es.json" with { type: "json" };
import fr from "../../src/locales/fr.json" with { type: "json" };
import hi from "../../src/locales/hi.json" with { type: "json" };
import ja from "../../src/locales/ja.json" with { type: "json" };
import ptBr from "../../src/locales/pt-br.json" with { type: "json" };
import uk from "../../src/locales/uk.json" with { type: "json" };
import zhTw from "../../src/locales/zh-tw.json" with { type: "json" };
import zh from "../../src/locales/zh.json" with { type: "json" };
import { liveHistoryFrom, liveInitialInput } from "./live-call.ts";
import { callLanguageClause } from "./call-language.ts";
import { VOICE_CALL_CONTINUES_NOTE, voiceCallInterruptedNote, type VoiceCallMeta } from "./voice-call-prompt.ts";

/** The first word must come this soon, or the bot's usual model takes the line. */
export const CALL_BRAIN_FIRST_WORD_MS = 1_200;
/** Room for two short spoken sentences, and for the thinking a server counts in the same budget at an effort the person chose. */
export const CALL_BRAIN_MAX_TOKENS = 400;
/** The bot's description, as the live call's own instructions bound it. */
export const CALL_BRAIN_DESCRIPTION_CHARS = 400;
/** The conversation's lines a request carries, the person's newest included. */
const CALL_BRAIN_HISTORY_LINES = 8;
/** The person's newest words go whole; a longer line is the usual model's. */
export const CALL_BRAIN_LINE_CHARS = 2_000;
/** A stream that stops sending for this long is over. */
const CALL_BRAIN_IDLE_MS = 15_000;
/** The levels a model server takes as `reasoning_effort` (Sagax's own ultracode is not one). */
const SERVER_EFFORT_LEVELS: readonly EffortLevel[] = ["none", "low", "medium", "high", "xhigh"];

/** The local model a call holds: an engine and one of its rows. */
export interface CallBrainHold {
  instanceId: string;
  model: string;
  label: string;
}

/** Where the brain's request goes. `bridge`: a model of the person's computer
 * reached through the desktop app (the organization server's next lot). */
export interface CallBrainEndpoint {
  baseUrl: string;
  key: string;
  model: string;
  via: "direct" | "bridge";
}

/** The local model for a call, among the rows Auto lists for this person
 * and never picks on its own (AutoEngine.unranked: a model of this computer
 * or a server on this network, already filtered by the organization's
 * rules). The held one while it is still listed; else, in order: a model
 * this computer has loaded, the default model of a model server on this
 * network, then the rest in the order listed. Another computer's model (a
 * desktop row) is never taken here. A row whose server refused this call's
 * connection once ([M-20261216-004]) is out of the call, and comes back
 * only when the computer's own probe lists it loaded again. */
export function pickCallBrain(engines: readonly AutoEngine[], held?: CallBrainHold, refused?: CallBrainHold): CallBrainHold | undefined {
  const rows = engines.flatMap((engine) => (engine.unranked ?? [])
    .filter((row) => (row.local || row.localNetwork) && !isDesktopInjectModel(row.id))
    .filter((row) => !(refused && refused.instanceId === engine.instanceId && refused.model === row.id) || row.loaded === true)
    .map((row) => ({
      hold: { instanceId: engine.instanceId, model: row.id, label: row.label || row.id },
      rank: row.local && row.loaded ? 0 : row.localNetwork && row.id === engine.models.default ? 1 : row.localNetwork ? 2 : 3,
    })));
  if (held && rows.some((row) => row.hold.instanceId === held.instanceId && row.hold.model === held.model)) return held;
  return rows.sort((a, b) => a.rank - b.rank)[0]?.hold;
}

/** The address, key and model of a held row: a `host::model` row through its
 * host (this server's loopback, or the desktop bridge's proxy and its
 * token), any other row through its own engine's model server. Undefined
 * when neither is known right now. Never logged. */
export function resolveCallBrainEndpoint(
  hold: CallBrainHold,
  engine: { localChatEndpoint?(): { baseUrl: string; key?: string } | undefined } | undefined,
): CallBrainEndpoint | undefined {
  const inject = decodeInjectId(hold.model);
  if (inject) {
    const host = localHost(inject.host);
    if (!host) return undefined;
    return { baseUrl: host.baseUrl, key: hostApiKey(host), model: inject.model, via: isDesktopHostId(host.id) ? "bridge" : "direct" };
  }
  const own = engine?.localChatEndpoint?.();
  return own ? { baseUrl: own.baseUrl, key: own.key ?? "", model: hold.model, via: "direct" } : undefined;
}

/** The brain's reasoning effort: the person's own choice for the bot when
 * there is one, as on any call turn (D-20261206-113), else none: the local
 * model answers a call line without reasoning first (D-20261207-035). */
export function callBrainEffort(chosen: EffortLevel | undefined): EffortLevel {
  return effortForEngine(chosen, SERVER_EFFORT_LEVELS) ?? "none";
}

export interface CallBrainBot {
  callHistoryMessages?: number;
  name: string;
  title?: string;
  description?: string;
}

function oneLine(value: string | undefined): string {
  return (value ?? "").replace(/\s+/g, " ").trim();
}

/** The name a person is called by: the first word of their name, an
 * account email's name part. */
export function firstName(name: string | undefined): string {
  const trimmed = oneLine(name);
  const base = trimmed.includes("@") ? trimmed.split("@")[0]! : trimmed;
  return base.split(" ")[0] || "the person";
}

function languageName(code: string | undefined): string | undefined {
  if (!code || code === "auto") return undefined;
  return VOICE_MODE_LANGUAGES.find((entry) => entry.code === code)?.label;
}

/** What the brain writes before its one sentence when the answer needs the
 * person's real data or an action (D-20261207-036). Never said: the server
 * takes it out and hands the line to the bot's usual model. */
export const CALL_BRAIN_LOOK_MARK = "[look]";
/** The mark as the model may write it: spaced, cased or closed. */
const LOOK_MARK = /\[\s*\/?\s*look\s*\]/gi;
/** The mark left open at the very end of an answer: the mark all the same. */
const OPEN_LOOK_MARK = /\[\s*\/?\s*look\s*$/i;
/** A piece of the mark at the very end ("[", "[lo"): never said. */
const MARK_PIECE = /\[\s*\/?\s*(?:l(?:o(?:o(?:k)?)?)?)?\s*$/i;
/** A promise to look in the brain's own words ("you are looking, checking or
 * reading", as its instruction says them, #6679): a promise written without
 * the mark is one all the same, and "looking forward" is not one. */
const LOOK_PROMISE = /\b(?:let me|i['’]ll|i am|i['’]m|let us|let['’]s)\s+(?:look|check|read)(?:ing|s|ed)?\b(?!\s+forward)/i;
/** The same promise in French, the calls being spoken in the person's
 * language (#8183): "laisse-moi/je vais/je/attends/un instant" with regarder,
 * vérifier, lire or chercher, accents as speech recognition leaves them. A
 * habit ("je regarde souvent"), advice ("devrais vérifier que") and "je vais"
 * going somewhere else are not promises. */
const LOOK_PROMISE_FR = /\b(?:laisse(?:-|\s+)moi|je\s+vais|(?:je|attends\s*,?\s*je|un\s+instant\s*,?\s*je))\s+(?:regarder|v[eé]rifier|lire|chercher|regarde|v[eé]rifie|lis|cherche)\b(?!\s+(?:souvent|parfois|rarement|toujours|d['’]habitude|generalement|habituellement))/i;
/** The end of a sentence: its stop, then a space or the end. */
const SENTENCE_END = /[.!?\u2026](?=\s|$)/;
/** Words after a mark inside a sentence that go on with it: a small letter
 * or the sentence's own stop. A capital, a number or anything else starts a
 * new sentence (#6679). */
const GOES_ON = /^[\p{Ll},.;:!?\u2026]/u;

/** The brain's call instruction: the speaking style of the voice test page
 * (D-20261207-028: two sentences, a small reaction first, the tone of a
 * conversation; D-20261207-029: never a follow-up at the end), and never an
 * answer it would have to read or do: the look mark, then one sentence
 * (D-20261207-036). */
export function callBrainInstruction(input: { bot: CallBrainBot; person?: string; language?: string }): string {
  const name = oneLine(input.bot.name) || "the assistant";
  const title = oneLine(input.bot.title);
  const description = oneLine(input.bot.description).slice(0, CALL_BRAIN_DESCRIPTION_CHARS);
  const language = languageName(input.language);
  return [
    `You are ${name}${title ? `, ${title}` : ""}.${description ? ` ${description}` : ""}`,
    `You are on a live phone call with ${firstName(input.person)}. Their words reach you through speech recognition, and everything you write is read aloud to them.`,
    "- Talk the way a person talks on the phone: a small natural reaction first, a word or two, then the answer. Two short sentences at most, in an easy conversational tone.",
    "- Never end with a follow-up question, an offer of more help or a check-in. Stop once the answer is said. Ask a question only when you cannot answer without it.",
    `- Never answer from yourself what you would have to read or do: their calendar, email, messages, tickets, files, accounts, the weather or the web, your memory, any action for them, or a request to put content in the chat (lists, rules, steps, code, links, tables, identifiers). For such a line write ${CALL_BRAIN_LOOK_MARK} first, then one short sentence saying you are looking ("${CALL_BRAIN_LOOK_MARK} Let me look at your calendar."), and stop there: you get the real data right after. Never say you are looking, checking or reading anything without ${CALL_BRAIN_LOOK_MARK} first, and never claim a result you did not get. Advice, facts, ideas and opinions are yours: answer them.`,
    "- No markdown, lists, emojis, links, ids or code: none of it can be heard. Say numbers, times and dates the way a person says them aloud.",
    "- Their words may hold transcription mistakes: take the obvious meaning and never comment on it.",
    `- ${callLanguageClause(language)}`,
  ].join("\n");
}

export interface CallBrainRequest {
  messages: OpenAIChatMessage[];
  /** bytes of context sent with the person's words (instruction and history) */
  bytes: number;
}

/** The request for one call line: the instruction, a note when the line cut
 * the bot off or completes the line before it, and the conversation's last
 * text lines, the person's newest last. The earlier lines are bounded as the
 * live call's history is; the person's newest words (the lines after the
 * last reply) go whole. Lines of one speaker in a row are joined, so a line
 * said while the brain was still thinking is answered together with the one
 * before it (D-20261207-030). */
export function callBrainRequest(input: {
  bot: CallBrainBot;
  person?: string;
  language?: string;
  meta?: VoiceCallMeta;
  rows: readonly HistoryRow[];
  scope?: HistoryScope;
}): CallBrainRequest {
  const notes = input.meta ? [voiceCallInterruptedNote(input.meta), input.meta.continues ? VOICE_CALL_CONTINUES_NOTE : ""].filter(Boolean) : [];
  const system = [callBrainInstruction(input), ...notes].join("\n");
  const lines = liveHistoryFrom(input.rows, input.scope);
  // the person's words are what it answers: a reply after them is not
  while (lines.length && lines.at(-1)!.role !== "user") lines.pop();
  // Only the current request sits outside the history budget, even when
  // consecutive user messages will be grouped into a single model turn.
  const newest = Math.max(0, lines.length - 1);
  const history: Array<{ role: "user" | "assistant"; content: string }> = [];
  const add = (role: "user" | "assistant", text: string) => {
    const last = history.at(-1);
    if (last?.role === role) last.content = `${last.content}\n${text}`;
    else history.push({ role, content: text });
  };
  // Keep the original total when unset. An explicit choice counts prior messages only.
  const count = input.bot.callHistoryMessages ?? CALL_BRAIN_HISTORY_LINES - 1;
  for (const item of liveInitialInput(lines.slice(0, newest), count)) {
    add(item.role, item.content[0]!.text);
  }
  for (const line of lines.slice(newest)) if (line.text.trim()) add("user", line.text.trim());
  const latest = history.at(-1);
  const language = languageName(input.language);
  if (latest?.role === "user" && language) {
    latest.content = `[The call requires a spoken reply in ${language}. Answer the words below in ${language}.]\n\n${latest.content}`;
  }
  const messages: OpenAIChatMessage[] = [{ role: "system", content: system }, ...history];
  const bytes = messages.reduce((total, message) => total + Buffer.byteLength(String(message.content ?? "")), 0);
  return { messages, bytes };
}

/** What may be said of the brain's answer so far (`done`: the answer is
 * over), and whether it hands the line to the bot's usual model
 * (D-20261207-036). The look mark is never said. With the mark, only one
 * sentence is: the words before the mark when there are any, else the first
 * sentence after it; `complete` says that sentence is whole, so the model
 * is stopped there and nothing it writes next (an invented result) is said
 * or kept. While the answer runs, the words from an opening bracket on wait,
 * since they may be the start of the mark. Wherever the mark falls, it
 * leaves one clean sentence (#6679): inside a sentence ("I'll look [look]
 * at that.") the words on both sides of it are that sentence, a new
 * sentence after it ("Let me check [look] You have...") is never said or
 * kept (the words before the mark are, and the model stops), and once the
 * answer is over a mark left open at its end is the mark, a piece of it is
 * dropped: neither is ever said. A promise to look written without the mark
 * ("Let me look at your calendar.") is one all the same (#6679): its sentence
 * is said and handed on, and a result the model made up after it is never
 * said. */
export function callBrainSaid(raw: string, done: boolean): { text: string; handOff: boolean; complete: boolean } {
  const hold = (text: string) => {
    if (done) {
      const piece = MARK_PIECE.exec(text);
      return piece ? text.slice(0, piece.index) : text;
    }
    const open = text.lastIndexOf("[");
    return open > text.lastIndexOf("]") ? text.slice(0, open) : text;
  };
  const mark = new RegExp(LOOK_MARK.source, "i").exec(raw) ?? (done ? OPEN_LOOK_MARK.exec(raw) : null);
  if (!mark) {
    // #6679: a promise to look without the mark is one all the same: its
    // sentence is said and the line handed on, and what follows it is a
    // result the model made up (D-20261207-036), never said. While the
    // answer runs, an open bracket waits first: the mark may still come.
    const open = raw.lastIndexOf("[");
    const promise = !done && open > raw.lastIndexOf("]") ? null : LOOK_PROMISE.exec(raw) ?? LOOK_PROMISE_FR.exec(raw);
    if (!promise) return { text: hold(raw), handOff: false, complete: false };
    const stops = [...raw.slice(0, promise.index).matchAll(new RegExp(SENTENCE_END.source, "g"))].at(-1);
    const sentence = raw.slice((stops?.index ?? -1) + 1).replace(/^\s+/, "");
    const end = SENTENCE_END.exec(sentence);
    return end
      ? { text: sentence.slice(0, end.index + 1), handOff: true, complete: true }
      : { text: sentence, handOff: true, complete: done };
  }
  const before = raw.slice(0, mark.index).trim();
  // the words before the mark end their sentence: that sentence is said
  if (before && SENTENCE_END.test(before.slice(-1))) return { text: before, handOff: true, complete: true };
  const after = hold(raw.slice(mark.index + mark[0].length).replace(LOOK_MARK, "").trimStart());
  if (before && !after) {
    // nothing after the mark yet: while the answer runs, the words before it
    // (as they streamed) wait to see whether their sentence goes on
    return done ? { text: before, handOff: true, complete: true } : { text: raw.slice(0, mark.index).trimStart(), handOff: true, complete: false };
  }
  // a new sentence after the mark is one the model made up (D-20261207-036):
  // only the words before the mark are said, and the model is stopped there
  if (before && !GOES_ON.test(after)) return { text: before, handOff: true, complete: true };
  // else the sentence goes on after the mark (or starts there)
  const glue = before && !/^[,.;:!?…]/.test(after) ? " " : "";
  const sentence = `${before}${glue}${after}`;
  const end = SENTENCE_END.exec(sentence.slice(before.length));
  return end ? { text: sentence.slice(0, before.length + end.index + 1), handOff: true, complete: true } : { text: sentence, handOff: true, complete: done };
}

/** What the call says when the usual model cannot take a line handed to it
 * (#6679): rather than nothing after "I'm looking", the line the live call
 * already says for a turn that failed (one constant for both). */
export function callBrainCannotLine(language: string | undefined): string {
  return callTurnFailedLine(language);
}

/** The model server refused the connection itself ([M-20261216-004]): a
 * fetch that never reached a server (its computer asleep, its model server
 * not up yet, the model not loaded on it). Any other failure (an HTTP
 * status the server answered, a stream that stopped) is an ordinary error
 * and keeps the usual hand-off. */
const REFUSED_CONNECTION = /ECONNREFUSED|ECONNRESET|ENOTFOUND|EHOSTUNREACH|EAI_AGAIN|fetch failed|socket hang up|connect(?:ion)? (?:timed? ?out|error)/iu;

export function callBrainRefusedConnection(error: unknown): boolean {
  let text = "";
  let current: unknown = error;
  for (let depth = 0; current instanceof Error && depth < 5; depth += 1) {
    text += ` ${current.message}`;
    current = (current as { cause?: unknown }).cause;
  }
  return REFUSED_CONNECTION.test(text);
}

/** The one short line the call says, once, when its local model refused the
 * connection and the bot's usual model takes the line ([M-20261216-004],
 * D-20261215-007): never the engine's words, one sentence in the call's
 * language. */
const HANDOFF_PACKS: Record<string, Record<string, string>> = {
  en: en as Record<string, string>, de: de as Record<string, string>, es: es as Record<string, string>,
  fr: fr as Record<string, string>, hi: hi as Record<string, string>, ja: ja as Record<string, string>,
  "pt-br": ptBr as Record<string, string>, uk: uk as Record<string, string>, "zh-tw": zhTw as Record<string, string>,
  zh: zh as Record<string, string>,
};

export function callBrainLocalModelLine(language: string | undefined): string {
  const lower = language?.toLowerCase();
  const pack = (lower && (HANDOFF_PACKS[lower] ?? HANDOFF_PACKS[lower.split("-")[0]!])) || en as Record<string, string>;
  return pack["voiceMode.call.localModelHandoff"] ?? (en as Record<string, string>)["voiceMode.call.localModelHandoff"] ?? "";
}

const END_OF_CALL = [
  "bye", "goodbye", "good bye", "bye bye", "see you", "see ya", "talk later", "talk to you later", "talk soon",
  "hang up", "end the call", "end this call", "that's all", "that is all", "i'm done", "we're done",
  "have a good day", "have a good night", "have a good one", "good night",
  "au revoir", "bonne journee", "bonne soiree", "bonne nuit", "a plus tard", "a la prochaine", "a tantot", "a bientot",
  "raccroche", "raccrocher", "raccrochons", "termine l'appel", "fin de l'appel", "c'est tout", "ciao", "tchao",
];

/** Whether a line may end the call. Such a line is never the brain's: the
 * bot's usual model answers it and can hang up (end_call). A line read
 * this way by mistake only takes the usual path. */
export function endsTheCall(text: string): boolean {
  const words = ` ${text.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[‘’]/g, "'")
    .replace(/[^a-z0-9']+/g, " ").trim()} `;
  return END_OF_CALL.some((phrase) => words.includes(` ${phrase} `));
}

/** Servers that refused `reasoning_effort` (a strict server answers 400 on
 * a field it does not know): the brain asks them without it. */
const effortRefused = new Set<string>();

function refusesEffort(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return /HTTP 4(?:00|22)\b/.test(message) && /reasoning/i.test(message);
}

/** One streamed answer from the local model, through the same chat
 * completions code the API drivers use (special tokens, stop markers,
 * usage). Only offline briefs supply tools. `onText` gets the answer's text as it is written;
 * thinking is never part of it. */
export async function streamCallBrain(input: {
  endpoint: CallBrainEndpoint;
  messages: OpenAIChatMessage[];
  briefTools?: ChatToolDefinition[];
  effort?: EffortLevel;
  maxTokens?: number;
  signal: AbortSignal;
  onText: (delta: string) => void;
}): Promise<{ text: string; usage: Usage | null; effort?: EffortLevel; requestedTools?: ChatToolCall[] }> {
  const { endpoint } = input;
  const options = {
    apiUrl: endpoint.baseUrl.replace(/\/+$/, ""),
    localModel: true,
    timeoutMs: CALL_BRAIN_IDLE_MS,
    localFirstByteTimeoutMs: CALL_BRAIN_IDLE_MS,
    httpErrorLabel: "local model",
    reasoning: false,
    requestBody: (model: string, messages: OpenAIChatMessage[], stream: boolean) => ({ model, messages, stream, ...(stream ? { stream_options: { include_usage: true } } : {}) }),
    chatEffortBody: (_model: string, effort: EffortLevel | undefined) => (effort ? { reasoning_effort: effort } : {}),
  } as unknown as RuntimeOptions<unknown>;
  const chat = createChatCompletions(options, (key): Record<string, string> => (key ? { authorization: `Bearer ${key}` } : {}));
  let streamed = false;
  const ask = async (effort: EffortLevel | undefined, tools = input.briefTools ?? []) => {
    const completion = await chat.complete(input.messages, endpoint.model, true, input.signal, (delta, kind) => {
      if (kind !== "assistant_text" || !delta) return;
      streamed = true;
      input.onText(delta);
    }, tools, undefined, input.maxTokens ?? CALL_BRAIN_MAX_TOKENS, endpoint.key, effort);
    return {
      text: completion.text, usage: completion.usage, ...(effort ? { effort } : {}),
      ...(completion.toolCalls.length ? { requestedTools: completion.toolCalls } : {}),
    };
  };
  const effort = input.effort && !effortRefused.has(endpoint.baseUrl) ? input.effort : undefined;
  try {
    return await ask(effort);
  } catch (error) {
    if (error instanceof UnsupportedChatToolsError && input.briefTools?.length && !streamed && !input.signal.aborted) {
      return ask(effort, []);
    }
    if (!effort || streamed || input.signal.aborted || !refusesEffort(error)) throw error;
    effortRefused.add(endpoint.baseUrl);
    return ask(undefined);
  }
}

/** Where one answer of the brain is: waiting for its first word, saying it,
 * finished, cut by the person's next words or a Stop, or given back to the
 * bot's usual model. */
export type CallBrainState = "waiting" | "speaking" | "done" | "cut" | "fallback";

export interface CallBrainFlight {
  readonly id: string;
  readonly threadId: string;
  readonly abort: AbortController;
  state: CallBrainState;
  /** the answer's text so far */
  written: string;
  /** keeps what a cut answer already said (set by the turn); with the person's
   * own words over it (`overWords`) and a promise to look in them, it hands
   * the line to the usual model and answers "handoff" (#6679) */
  onCut?: (written: string, overWords?: boolean) => "handoff" | void;
  /** resolves once the answer is over (a fallback: once the usual model took the line) */
  readonly settled: Promise<void>;
  /** the answer is over: it leaves the conversation's record */
  end(): void;
}

/** What a cut did: nothing in flight, an answer that had not started
 * (D-20261207-030: the next answer covers both lines), an answer stopped
 * with what it said kept, or a line the usual model is taking (it cannot be cut). */
export type CallBrainCut = "none" | "merged" | "cut" | "busy";

/** The brain's answers in flight, one per conversation. The conversation
 * reads busy while one runs, as for any turn (the call's page waits for that
 * to end); the brain itself never takes that for another turn, and any other
 * send waits for the answer to land, or cuts it. */
export class CallBrainTurns {
  private readonly flights = new Map<string, CallBrainFlight>();
  private next = 0;

  begin(threadId: string): CallBrainFlight {
    let end!: () => void;
    const settled = new Promise<void>((resolve) => { end = resolve; });
    const flight: CallBrainFlight = {
      id: `call-brain-${Date.now().toString(36)}-${(this.next++).toString(36)}`,
      threadId,
      abort: new AbortController(),
      state: "waiting",
      written: "",
      settled,
      end: () => {
        if (this.flights.get(threadId) === flight) this.flights.delete(threadId);
        end();
      },
    };
    this.flights.set(threadId, flight);
    return flight;
  }

  current(threadId: string): CallBrainFlight | undefined {
    return this.flights.get(threadId);
  }

  /** The person's next words, or a Stop: the answer in flight ends now.
   * `overWords`: it is the person's own words cutting it; a promise to look
   * they talked over still goes to the usual model (#6679). */
  cut(threadId: string, overWords = false): CallBrainCut {
    const flight = this.flights.get(threadId);
    if (!flight) return "none";
    if (flight.state === "fallback") return "busy";
    const said = flight.state === "speaking";
    flight.state = "cut";
    flight.abort.abort();
    if (said && flight.onCut?.(flight.written, overWords) === "handoff") {
      // the usual model takes the line, as it does for a full hand-off: the
      // flight stays until it has (#6679)
      flight.state = "fallback";
      return "busy";
    }
    flight.end();
    return said ? "cut" : "merged";
  }

  /** Another send to this conversation waits for the answer in flight, at
   * most `ms`; an answer still running then is cut (what the cut did). */
  async settle(threadId: string, ms: number): Promise<CallBrainCut> {
    const flight = this.flights.get(threadId);
    if (!flight) return "none";
    let timer: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([flight.settled, new Promise<void>((resolve) => { timer = setTimeout(resolve, ms); })]);
    clearTimeout(timer);
    return this.flights.get(threadId) === flight && flight.state !== "fallback" ? this.cut(threadId, true) : "none";
  }
}
