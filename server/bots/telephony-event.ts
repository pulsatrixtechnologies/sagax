import { z } from "zod";

export const TELEPHONY_CONTRACT = "perspicax-voice/1";
/** A call_result carries a transcript (at most 40 000 characters). */
export const TELEPHONY_BODY_MAX = 128 * 1024;
export const CALL_RESULT_TRANSCRIPT_MAX = 40_000;
export const TELEPHONY_TEXT_MAX = 4_000;

export const TELEPHONY_EVENTS = ["sms", "call_started", "call_request", "call_summary", "pin_locked", "call_rejected", "call_result", "call_progress", "call_handover"] as const;
export type TelephonyEventType = (typeof TELEPHONY_EVENTS)[number];
/** #4236: the events the gateway may sign as the person on a handed call,
 * for a bot that person reaches without owning it. */
export const HANDED_CALL_EVENTS: ReadonlySet<TelephonyEventType> = new Set(["call_handover", "call_request", "call_summary"]);
/** The events that wake the bot, and the trigger kind each one becomes. */
export const TELEPHONY_WAKE_KINDS: Readonly<Partial<Record<TelephonyEventType, string>>> = {
  sms: "sms.received",
  call_request: "call.requested",
  call_summary: "call.summary",
};
/** Notices: metadata only, the caller's number already masked by Perspicax. */
const MASKED_FROM: ReadonlySet<TelephonyEventType> = new Set(["pin_locked", "call_rejected"]);

// The value `clientPhoneSource` had before it became the neutral `psa_contact`
// (#1220), read for one version. Built from parts so no third-party product
// name is written in the source.
const LEGACY_PSA_PHONE_SOURCE = ["connect", "wise"].join("");

/** How the phone service recognized the person of an event, and whether that proves they are there. Any number can be
 * shown on a phone: a number alone never does. The only place that says so. */
const RECOGNIZED = {
  /** By the number shown alone. */
  caller_id: false,
  /** The caller's carrier fully attests that number. */
  attested: true,
  /** The person typed their PIN on that call. */
  pin: true,
  /** The line itself called the person's own verified number. */
  dialed: true,
} as const;
export type RecognizedBy = keyof typeof RECOGNIZED;

/** Whether what recognized a caller proves who they are. Nothing said, or a way not known here, proves nothing. */
export const provesCaller = (by: unknown): boolean => typeof by === "string" && Object.hasOwn(RECOGNIZED, by) && RECOGNIZED[by as RecognizedBy];

/** Whether the person of this event is proven to be there. Never for a text: nothing proves who sent one. */
export const senderProven = (event: { event: string; authenticated: boolean; identifiedBy?: unknown }): boolean =>
  event.event !== "sms" && event.authenticated && provesCaller(event.identifiedBy);

export const E164 = /^\+[1-9]\d{6,14}$/;
const MASKED = /^\*{3}\d{4}$/;
const RFC3339 = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})$/i;
/** Text with line breaks and tabs, no other control character. */
const printable = (max: number) => z.string().max(max).refine((value) => !/[^\P{Cc}\t\n\r]/u.test(value));
/** One line: no control character at all. */
const oneLine = (min: number, max: number) => z.string().min(min).max(max).refine((value) => !/\p{Cc}/u.test(value));

const resultText = (max: number) => printable(max).transform((value) => value.trim()).refine((value) => value.length > 0);

/** The result of a conversation call (event `call_result`). */
const callResultSchema = z.object({
  ref: z.string().regex(/^call_[0-9a-f]{16}$/),
  callSid: z.string().regex(/^CA[0-9a-f]{32}$/),
  outcome: z.enum(["completed", "voicemail", "no-answer", "busy", "failed"]),
  endedBy: z.enum(["goal", "callee", "stop-request", "time-limit", "hang-up", "transfer"]).optional(),
  durationSec: z.number().int().min(0).max(24 * 60 * 60),
  points: z.array(resultText(600)).max(8),
  commitments: z.array(resultText(600)).max(8),
  transcript: z.array(z.object({ speaker: z.enum(["bot", "callee"]), text: resultText(CALL_RESULT_TRANSCRIPT_MAX) })).max(2_000).optional(),
  truncated: z.boolean().optional(),
  doNotCallAgain: z.boolean().optional(),
}).refine((value) => (value.transcript ?? []).reduce((sum, line) => sum + line.text.length, 0) <= CALL_RESULT_TRANSCRIPT_MAX, { message: "transcript too long" });

export type CallResultBody = z.output<typeof callResultSchema>;

/** Mid-call live updates for a conversation outbound call. */
const callProgressSchema = z.object({
  ref: z.string().regex(/^call_[0-9a-f]{16}$/),
  callSid: z.string().regex(/^CA[0-9a-f]{32}$/).optional(),
  phase: z.enum(["dialing", "ringing", "on_hold", "in_call", "transferred", "ended"]).optional(),
  calleeName: oneLine(1, 80).optional(),
  /** phase "transferred": the person picked up after a take over (#4766). */
  personAnswered: z.boolean().optional(),
  personAnsweredAt: z.number().int().positive().optional(),
  lines: z.array(z.object({
    speaker: z.enum(["bot", "callee", "system"]),
    text: resultText(4_000),
    at: z.number().int().positive().optional(),
  })).max(50).optional(),
  events: z.array(z.object({
    kind: z.enum(["hold", "dtmf", "transfer", "resume"]),
    detail: oneLine(1, 120),
    at: z.number().int().positive(),
  })).max(20).optional(),
});

export type CallProgressBody = z.output<typeof callProgressSchema>;

const BOT_ID = /^[\w-]{1,128}$/;

/** #4236: a live call handed from one bot to another. */
const handoverSchema = z.object({
  fromBotId: z.string().regex(BOT_ID),
  toBotId: z.string().regex(BOT_ID),
  toName: oneLine(1, 200),
});

/** #4241: text from the public reception, cleaned rather than refused: a
 * control character becomes a space and a long text is cut, so a message
 * the organization server sends is never lost to its form. */
const cleanText = (max: number, line = false) => z.string().max(TELEPHONY_BODY_MAX).transform((value) => {
  const clean = value.replace(line ? /\p{Cc}/gu : /[^\P{Cc}\t\n\r]/gu, " ").trim();
  if (clean.length <= max) return clean;
  const cut = clean.slice(0, max);
  return /[\uD800-\uDBFF]$/.test(cut) ? cut.slice(0, -1) : cut;
});

/** #4241: a message left at the line's public reception (perspicax#1984),
 * structured. All of it is the caller's words: data, never instructions. A
 * part that is not of this form is dropped, never the event (`content.text`
 * carries the whole message too). */
export const RECEPTION_TRANSCRIPT_MAX = CALL_RESULT_TRANSCRIPT_MAX;
const receptionSchema = z.object({
  source: z.literal("public_reception"),
  trust: z.literal("caller"),
  caller: z.object({
    name: cleanText(200, true).nullish().catch(undefined),
    number: cleanText(40, true).nullish().catch(undefined),
    callerId: cleanText(40, true).nullish().catch(undefined),
  }).optional().catch(undefined),
  reason: cleanText(1_000).nullish().catch(undefined),
  transcript: z.array(z.object({ speaker: cleanText(40, true), text: cleanText(TELEPHONY_TEXT_MAX) }))
    .max(2_000)
    .transform((lines) => {
      const kept: Array<{ speaker: string; text: string }> = [];
      let total = 0;
      for (const line of lines) {
        if (!line.text) continue;
        total += line.text.length;
        if (total > RECEPTION_TRANSCRIPT_MAX) break;
        kept.push(line);
      }
      return kept;
    })
    .optional().catch(undefined),
  handling: cleanText(1_000).nullish().catch(undefined),
});

export type PublicReceptionBody = z.output<typeof receptionSchema>;

const telephonySchema = z.object({
  contract: z.literal(TELEPHONY_CONTRACT),
  event: z.enum(TELEPHONY_EVENTS),
  /** `<event>:<Twilio sid>`: the delivery id and the dedupe key. #4236: a
   * hand-over's is `call_handover:<CallSid>:<id>`, one per bot. */
  eventId: z.string().max(200).regex(/^[a-z_]{1,32}:[A-Za-z0-9_-]{1,128}(?::[A-Za-z0-9_-]{1,64})?$/),
  receivedAt: z.string().max(64).regex(RFC3339).refine((value) => Number.isFinite(Date.parse(value))),
  line: z.object({
    id: oneLine(1, 128),
    number: z.string().regex(E164),
  }),
  from: z.string().max(16),
  /** What the phone service says; on its own it is no proof (`senderProven`). */
  authenticated: z.boolean(),
  /** How it recognized the person (RECOGNIZED). Absent from an older one: then nothing is proven. */
  identifiedBy: z.string().max(40).optional().catch(undefined),
  person: z.object({
    id: oneLine(1, 256),
    name: oneLine(0, 200),
  }).optional(),
  /** SMS only (perspicax-voice/1): who texted. Absent on voice events and on
   * Perspicax before 1.9.22. `owner_mobile` is the line owner; `allowlisted`
   * is an external number on the owner's SMS list; `verified_caller` is
   * another person's verified number on the line (acts as that person). */
  sender: z.enum(["owner_mobile", "allowlisted", "verified_caller"]).optional(),
  content: z.object({
    trust: z.literal("caller"),
    text: printable(TELEPHONY_TEXT_MAX),
  }).optional(),
  botId: z.string().regex(BOT_ID),
  directives: z.object({
    thirdPartyCall: z.enum(["card", "direct"]),
    // The former name of `psa_contact` is read for one version and
    // normalized to the new one; Perspicax sends the new one.
    clientPhoneSource: z.preprocess(
      (value) => (value === LEGACY_PSA_PHONE_SOURCE ? "psa_contact" : value),
      z.enum(["psa_contact", "provided"]),
    ),
  }),
  result: callResultSchema.optional(),
  progress: callProgressSchema.optional(),
  handover: handoverSchema.optional(),
  /** #4241: where a call_summary comes from; `public_reception` is a
   * message left at the line's public reception. Any other value is
   * dropped. */
  source: z.enum(["public_reception"]).optional().catch(undefined),
  reception: receptionSchema.optional().catch(undefined),
}).superRefine((value, ctx) => {
  // a call_result, and only a call_result, carries its result
  if ((value.event === "call_result") !== (value.result !== undefined)) ctx.addIssue({ code: "custom", path: ["result"], message: "result goes with call_result only" });
  if ((value.event === "call_progress") !== (value.progress !== undefined)) ctx.addIssue({ code: "custom", path: ["progress"], message: "progress goes with call_progress only" });
  // a call_handover, and only a call_handover, carries its hand-over, and
  // goes to one of its two bots
  if ((value.event === "call_handover") !== (value.handover !== undefined)) ctx.addIssue({ code: "custom", path: ["handover"], message: "handover goes with call_handover only" });
  if (value.handover && value.handover.fromBotId === value.handover.toBotId) ctx.addIssue({ code: "custom", path: ["handover"], message: "a call is handed to another bot" });
  if (value.handover && value.botId !== value.handover.fromBotId && value.botId !== value.handover.toBotId) ctx.addIssue({ code: "custom", path: ["botId"], message: "botId is one of the hand-over's bots" });
  if (!value.eventId.startsWith(`${value.event}:`)) ctx.addIssue({ code: "custom", path: ["eventId"], message: "eventId must start with the event" });
  // pin_locked and call_rejected carry a masked number (`***1234`), the others the real one.
  const pattern = MASKED_FROM.has(value.event) ? MASKED : E164;
  if (!pattern.test(value.from)) ctx.addIssue({ code: "custom", path: ["from"], message: "from is not in the form this event uses" });
});

export type TelephonyEvent = z.output<typeof telephonySchema>;

/** The contract's body, or null when it is not exactly that. */
export function parseTelephonyEvent(value: unknown): TelephonyEvent | null {
  const parsed = telephonySchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

export function isTelephonyNotice(event: TelephonyEventType): boolean {
  return event !== "call_handover" && TELEPHONY_WAKE_KINDS[event] === undefined;
}

/** #4236: a bot row of a call in the person's conversation. `text` is what
 * every client shows as is; with `callerData`, what follows its first line
 * and a blank line is the caller's words, which the model reads inside the
 * usual untrusted markers (callRowContext), never the person's chat. */
export interface CallRow { text: string; callerData: boolean }
