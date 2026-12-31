/** The card of an outward action (WireMessage.outbound) and the shapes it
 * carries: what a purchase buys, how a conversation call ended. Kept out of
 * shared/wire.ts, which re-exports every name here. */
import type { OrderTracking } from "./order-tracking.ts";
import type { PhoneCallLiveEvent, PhoneCallLiveLine, PhoneCallPhase } from "./phone-call-live.ts";

/** One line of what a purchase buys: an article, or a flight. */
export interface PurchaseLine {
  name: string;
  quantity?: number;
  /** "12.50", the line's own price when the page shows one. */
  price?: string;
}

export interface PurchaseFlight {
  from: string;
  to: string;
  /** YYYY-MM-DD */
  date: string;
  flight?: string;
  passenger?: string;
}

/** How a conversation call ended (OutboundCard.result). Lives on the
 * conversation's message, so it is sealed with the person's content key
 * like the rest of their conversation; the transcript is dropped 30 days
 * after the call (`transcriptExpired`), the summary stays. */
export interface OutboundCallResult {
  outcome: "completed" | "voicemail" | "no-answer" | "busy" | "failed";
  /** Why a call that was answered ended. */
  endedBy?: "goal" | "callee" | "stop-request" | "time-limit" | "hang-up" | "transfer";
  /** The callee asked not to be called again: the bot never calls this
   * number again for the person. */
  doNotCallAgain?: boolean;
  /** Whole seconds of conversation (0 when nobody answered). */
  durationSec: number;
  /** Three to five points (fewer for a short call). */
  points: string[];
  /** Commitments or next steps, possibly none. */
  commitments: string[];
  transcript?: OutboundTranscriptLine[];
  /** The transcript was cut to its first part. */
  truncated?: boolean;
  /** The transcript passed its 30 days and was dropped. */
  transcriptExpired?: boolean;
  /** epoch ms */
  endedAt: number;
}

export interface OutboundTranscriptLine {
  speaker: "bot" | "callee";
  text: string;
}

/** WireMessage.roomWork: a card of a room, or the row of an action there that
 * wakes the bot later, is the work of one person: what the turn that posted it answered
 * (server/turns/room-work-asker.ts). Ids, never a person. */
export interface OutboundRoomWork {
  askedIn?: string;
  askedUnder?: string;
}

/** The card of an outward action (WireMessage.outbound). Never a card
 * number, never a security code, never an id in its words. */
export interface OutboundCard {
  kind: "call" | "purchase";
  /** The record the answer goes to: call_... or pay_... (never shown). */
  id: string;
  status: "pending" | "approved" | "denied" | "done" | "failed";
  botName: string;
  /** A call: the full number (the person's own card), the line it comes
   * from, why, the exact words, the language. */
  destination?: string;
  from?: string;
  /** Older records only: the callback number a one-way call used to say.
   * Calls are a live conversation now (#4193) and never set it. */
  callback?: string;
  purpose?: string;
  script?: string;
  language?: "fr" | "en";
  /** A call: `conversation` when the bot talks with the person it calls
   * (place_phone_call mode conversation); absent for the one-way message. */
  mode?: "conversation";
  /** A conversation call: what the bot must obtain or say, its guidance,
   * the most it may last, and the short message it leaves on voicemail. */
  objective?: string;
  instructions?: string;
  maxMinutes?: number;
  voicemail?: string;
  voicemailUnavailable?: boolean;
  callRefusal?: "organization" | "recipient";
  /** Owning thread, for the copy action after a failed call. */
  conversationId?: string;
  /** A conversation call once it ended. Placed without a result yet: the
   * call is under way. */
  result?: OutboundCallResult;
  /** Live conversation call: who is being called (when known). */
  calleeName?: string;
  /** Live phase chip on the card (dialing through ended). */
  phase?: PhoneCallPhase;
  /** epoch ms when dialing started; drives the live timer. */
  liveStartedAt?: number;
  /** epoch ms when the callee answered; the live timer counts from it. */
  liveAnsweredAt?: number;
  /** Streaming transcript while the call is live (also kept after end). */
  liveTranscript?: PhoneCallLiveLine[];
  /** Hold, DTMF and transfer events shown in the live stream. */
  liveEvents?: PhoneCallLiveEvent[];
  /** Sagax proxy path for the recording player after the call ends. */
  recordingUrl?: string;
  /** Live conversation call: the person can take it over (Perspicax
   * `take_over_number`), masked as "+1 514 ••• •• 42". Absent: no Take over. */
  takeOverTo?: string;
  /** Live conversation call being handed to the person: their phone rings
   * (`transferring`), then they are on the call (`answered`). Cleared when
   * nobody answered and the bot resumed. */
  takeOver?: { state: "transferring" | "answered"; at: number };
  /** A purchase: the shop, the amount, the card's brand and last four
   * digits, what it buys, and once done, the receipt. */
  merchant?: string;
  amount?: string;
  currency?: string;
  cardLabel?: string;
  items?: PurchaseLine[];
  flights?: PurchaseFlight[];
  orderRef?: string;
  /** The receipt is what the bot declared, not read by Sagax from the page. */
  declared?: boolean;
  /** The total the shop confirmed, when it is not the approved amount. */
  mismatchTotal?: string;
  /** Who answered for the person (their Primary Bot). */
  via?: string;
  /** A purchase once ordered: where the parcel is, as the bot declared it
   * (record_purchase, update_order_tracking; shared/order-tracking.ts). */
  tracking?: OrderTracking;
  error?: string;
}
