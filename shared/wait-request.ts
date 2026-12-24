/** The line a wait (wait_until) posted when it ended (`WireMessage.wait`). */
export interface WaitLine {
  id: string;
  status: "fired" | "expired" | "stopped";
}

/** The translation key of a wait's notice and its values, so every client
 * draws it in the reader's language the way the conversation itself does
 * (#9918); the message's text stays the English words older clients show. */
export interface WaitNoticeWords {
  key: string;
  vars: Record<string, string>;
}

/** `WireMessage.tool.wait`: set on the row a wait posted when it ended,
 * carrying the notice's key and values (server/waits/waits.ts builds them),
 * like shared/sandbox-wake.ts and shared/machine-turn-line.ts. */
export interface WaitNoticeField {
  wait?: WaitNoticeWords;
}

/** `WireMessage.wait`: set on the line a wait posted when it ended. */
export interface WaitLineField {
  wait?: WaitLine;
}

/** A wait with a follow-up a bot set up from chat (wait_until, `OptionCardData.waitRequest`); its Cancel stops it until it settles. */
export interface WaitCardData {
  waitId: string;
  label: string;
  followUp: string;
  settled?: "fired" | "expired" | "cancelled";
}

/** `OptionCardData.waitRequest`: set on the card a wait with a follow-up showed. */
export interface WaitCardField {
  waitRequest?: WaitCardData;
}