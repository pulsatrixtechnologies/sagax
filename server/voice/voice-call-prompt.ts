// The hidden instruction a bot gets while it is on a voice call
// (docs/voice-mode-xai.md, "The bot knows it is on the phone").
//
// A call turn is an ordinary send whose message carries Message.voiceCall.
// Its words came from speech recognition and its answer is read aloud, so
// the turn's system prompt gets a "voice-call" section (a volatile one,
// server/system-prompt.ts): every driver delivers it through its own
// channel for changed context (Claude's appended system prompt or the
// context note of a live session, Codex's developer instructions or note,
// the newest user message of an API driver, an ACP or pi session note).
// It is never stored as the person's text and never shown in the thread.
// The first written turn after a call gets a one-time note saying the call
// ended, so the bot goes back to its written register.
import type { Message } from "../store.ts";
import { isVoiceModeLanguage, VOICE_MODE_LANGUAGES } from "../../shared/voice-mode.ts";
import type { VoiceTopic } from "../../src/lib/voice-mode/voice-topics.ts";
import { callLanguageClause } from "./call-language.ts";

export type VoiceCallMeta = NonNullable<Message["voiceCall"]>;

const CALL_ID = /^[A-Za-z0-9_-]{8,80}$/;
/** Longest heard or unheard excerpt kept on a message (characters). */
export const VOICE_CALL_EXCERPT_MAX = 1_200;

function excerpt(value: unknown, field: string): string | undefined | { error: string } {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== "string") return { error: `voiceCall.${field} must be text` };
  const text = value.replace(/\s+/g, " ").trim();
  if (!text) return undefined;
  return text.length > VOICE_CALL_EXCERPT_MAX ? `${text.slice(0, VOICE_CALL_EXCERPT_MAX - 1)}\u2026` : text;
}

/** The `voiceCall` field of a send body: undefined when absent, an error
 * message when malformed. */
export function parseVoiceCallMeta(value: unknown): VoiceCallMeta | undefined | { error: string } {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== "object" || Array.isArray(value)) return { error: "voiceCall must be an object" };
  const record = value as Record<string, unknown>;
  if (typeof record.callId !== "string" || !CALL_ID.test(record.callId)) return { error: "voiceCall.callId must be a call id" };
  if (record.interrupted !== undefined && typeof record.interrupted !== "boolean") return { error: "voiceCall.interrupted must be a boolean" };
  if (record.continues !== undefined && typeof record.continues !== "boolean") return { error: "voiceCall.continues must be a boolean" };
  if (record.duplex !== undefined && typeof record.duplex !== "boolean") return { error: "voiceCall.duplex must be a boolean" };
  if (record.speculative !== undefined && typeof record.speculative !== "boolean") return { error: "voiceCall.speculative must be a boolean" };
  if (record.language !== undefined && (!isVoiceModeLanguage(record.language) || record.language === "auto")) {
    return { error: "voiceCall.language must be a voice mode language" };
  }
  if (record.utteranceId !== undefined && (typeof record.utteranceId !== "string" || !CALL_ID.test(record.utteranceId))) {
    return { error: "voiceCall.utteranceId must be an utterance id" };
  }
  const heard = excerpt(record.heard, "heard");
  if (typeof heard === "object") return heard;
  const unheard = excerpt(record.unheard, "unheard");
  if (typeof unheard === "object") return unheard;
  const interrupted = record.interrupted === true;
  return {
    callId: record.callId,
    ...(interrupted ? { interrupted: true } : {}),
    ...(typeof record.language === "string" ? { language: record.language } : {}),
    ...(typeof record.utteranceId === "string" ? { utteranceId: record.utteranceId } : {}),
    // what was heard only means something for words that cut the bot
    ...(interrupted && heard !== undefined ? { heard } : {}),
    ...(interrupted && unheard !== undefined ? { unheard } : {}),
    ...(record.continues === true ? { continues: true } : {}),
    ...(record.duplex === true ? { duplex: true } : {}),
    ...(record.speculative === true ? { speculative: true } : {}),
  };
}

/** A display name fit to be spoken: an account email reads as its name part. */
function spokenName(name: string | undefined): string {
  const trimmed = name?.trim() ?? "";
  if (!trimmed) return "the person";
  return trimmed.includes("@") ? trimmed.split("@")[0]! : trimmed;
}

function languageName(code: string | undefined): string | null {
  if (!code) return null;
  return VOICE_MODE_LANGUAGES.find((entry) => entry.code === code)?.label ?? null;
}

export const VOICE_CALL_INTERRUPTED_NOTE =
  "They interrupted your previous answer while you were speaking: stop that thought, do not finish or repeat it unless they ask, and answer what they just said. A brief, natural acknowledgement is fine.";

/** D-20261207-029: the bot answers and stops; the person speaks next. */
export const VOICE_CALL_NO_FOLLOW_UP =
  "Answer, then stop talking: never end a spoken answer with a follow-up offer or question such as \"anything else?\" or \"anything else you want to go over?\". They speak next, as in a real conversation.";

/** The words complete the line before (D-20261207-030: one answer to both). */
export const VOICE_CALL_CONTINUES_NOTE =
  "Their previous message was cut short (a pause, or they went on before hearing any answer to it); this message is the complete version of it: give one answer to all of it, not to the fragment.";

/** The interruption, with how much of the cut answer the person heard. */
export function voiceCallInterruptedNote(meta: VoiceCallMeta): string {
  if (!meta.interrupted) return "";
  const parts = [VOICE_CALL_INTERRUPTED_NOTE];
  if (meta.heard !== undefined || meta.unheard !== undefined) {
    parts.push(meta.heard ? `They heard up to: "${meta.heard}".` : "They heard none of it.");
    if (meta.unheard) parts.push(`They did not hear: "${meta.unheard}". Do not say it again unless they ask for it.`);
  }
  return parts.join(" ");
}

/** The call instruction for one call turn. */
export function voiceCallInstruction(person: string | undefined, meta: VoiceCallMeta): string {
  const name = spokenName(person);
  const language = languageName(meta.language);
  const lines = [
    `You are on a live phone call with ${name}. What they say reaches you through speech recognition, and everything you write is read aloud to them.`,
    "- Their words may contain transcription errors, mishearings, missing punctuation or filler words: infer what they meant. Never comment on the transcription, never ask them to type, and never mention a transcript, dictation or voice mode.",
    "- Voice output: put the answer or the verdict in your first sentence, then at most three more short spoken sentences, one to four in all, then stop and let them talk. Stay conversational; details belong in the chat, not on the call.",
    "- For shopping results, use show_widget once with a Card containing a Carousel of Product entries. Include the actual title, price, currency, store, inStock and url when known. The call reads these products aloud. Do not repeat them or print widget data. If nothing matches, say so without a card.",
    "- No markdown, lists, tables, code blocks, emojis, URLs or file paths: none of it can be heard. Summarize instead. When the content is worth reading (a list, rules, steps, code, links, a table, an identifier, or they ask for it in the chat), post it now with post_to_chat and say only one short sentence that it is in the chat; never read the content aloud.",
    "- Never read an identifier aloud: no ids, UUIDs, hashes, commit or ticket numbers, tokens or keys. Name the thing instead (the ticket about the printer, the latest commit, the person's name). If they need the identifier itself, post it into the chat with post_to_chat.",
    "- Say times, dates, numbers, amounts and units the way a person says them aloud, in the language of this call (\"quinze heures trente\", \"half past three\", \"environ deux mille\", \"about two thousand\"). Round when the exact figure does not matter.",
    "- Ask at most one question per turn, and only when you need a real decision from them; otherwise go on with the obvious reading of what they asked.",
    `- ${VOICE_CALL_NO_FOLLOW_UP}`,
    "- Keep using your tools normally. Before a step that will take more than a few seconds, first say one short sentence in your own words about what you are checking, then do it; on a long task, a brief progress line only at a real milestone (three of ten done). Never a stock phrase, never one line per step, and never a long silence with nothing said.",
    "- When something fails or you cannot do it, say so in one clear sentence with what they can do next, then stop: no error codes, no stack traces, no retry narration.",
    "- When the person is done, or asks to hang up, say one short goodbye and call end_call. The call ends when you finish this turn. Do not start new work after it.",
    "- When they wrap up the call and written details would help, say a short goodbye, then write a line with only --- and, below it, a concise written follow-up for the chat. Nothing after that line is read aloud.",
    "- Keep your own persona and instructions, except the language of this call (Québec French or English included).",
    `- ${callLanguageClause(language)}`,
  ];
  if (meta.interrupted) lines.push(voiceCallInterruptedNote(meta));
  if (meta.continues) lines.push(VOICE_CALL_CONTINUES_NOTE);
  return lines.join("\n");
}

export function voiceCallEndedNote(person: string | undefined): string {
  return `The phone call with ${spokenName(person)} has ended: you are back in the written chat and your usual formatting applies again. If you offered to send details after the call and have not written them yet, include them now.`;
}

/** The "voice-call" system prompt section for a turn: the call instruction
 * for a call turn, the ended note for the first written turn after a call,
 * empty otherwise. `previous` is the person's message before this one. */
export function voiceCallSection(
  message: Pick<Message, "voiceCall"> | undefined,
  previous: Pick<Message, "voiceCall"> | undefined,
  person: string | undefined,
  _topics?: VoiceTopic[],
): string {
  if (message?.voiceCall) {
    return `\n\nPhone call:\n${voiceCallInstruction(person, message.voiceCall)}`;
  }
  if (previous?.voiceCall) return `\n\nPhone call:\n${voiceCallEndedNote(person)}`;
  return "";
}

/** The mark every call turn's own words carry to the engine. The system
 * prompt section is volatile, and a live session gets a volatile change only
 * when it differs from the last turn's (server/drivers/claude.ts): from the
 * second call turn on, the section is not sent again. So each turn said on
 * the call says so itself, in a short bracket the stored message never
 * holds. */
export const VOICE_CALL_TURN_MARK =
  "[Said on the live phone call, through speech recognition: answer in one to four short spoken sentences, verdict first, no markdown, tables, lists, paths or identifiers, and no \"anything else?\" at the end.";

function turnMark(meta: VoiceCallMeta): string {
  // The system section is sent again only when it changes, so the words of
  // every turn carry the call's language themselves (D-20261208-002).
  const notes = [callLanguageClause(languageName(meta.language)), voiceCallInterruptedNote(meta), meta.continues ? VOICE_CALL_CONTINUES_NOTE : ""].filter(Boolean);
  return `${VOICE_CALL_TURN_MARK}${notes.length ? ` ${notes.join(" ")}` : ""}]`;
}

/** A call turn's prompt: the person's words behind the call mark. */
export function voiceCallTurnPrompt(prompt: string, meta: VoiceCallMeta | undefined): string {
  if (!meta) return prompt;
  // an engine command typed while on the call stays a command
  if (prompt.startsWith("/")) return prompt;
  return `${turnMark(meta)}\n\n${prompt}`;
}

/** Words said on a call that join a turn already running: the running turn
 * may not carry the call instruction, so the steer says where they came
 * from (the stored message keeps only the words). */
export function voiceCallSteerPrompt(prompt: string, meta: VoiceCallMeta | undefined): string {
  if (!meta) return prompt;
  return `${turnMark(meta)}\n\n${prompt}`;
}
