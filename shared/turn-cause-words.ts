// English lines a turn may store when it stops or ends silent
// (M-20261129-059, #5758). The server writes these exact words; the app and
// text-only readers recognise them back into catalog keys
// (server/people/person-words.ts serverLineIn, src/lib/engine-error-text.ts)
// so a French-speaking person reads French. One pack (src/locales), no second
// translation table.

/** Surface destinations a Works on change can name in the cause line. */
export type WorksOnStoppedPlace = "off" | "cloud" | "vm" | "local" | "browser";

/** English place words inside worksOnStoppedTurnCause (must stay in sync with
 * server/surface.ts surfaceLabel, plus Off). */
export const WORKS_ON_PLACE_EN: Record<WorksOnStoppedPlace, string> = {
  off: "Off",
  cloud: "the cloud computer",
  vm: "the Local VM",
  local: "this computer",
  browser: "the built-in browser",
};

const WORKS_ON_PLACE_KEY: Record<WorksOnStoppedPlace, TurnCausePlaceKey> = {
  off: "chat.turnCause.place.off",
  cloud: "chat.turnCause.place.cloud",
  vm: "chat.turnCause.place.vm",
  local: "chat.turnCause.place.local",
  browser: "chat.turnCause.place.browser",
};

const PLACE_BY_EN = new Map<string, WorksOnStoppedPlace>(
  (Object.keys(WORKS_ON_PLACE_EN) as WorksOnStoppedPlace[]).map((place) => [WORKS_ON_PLACE_EN[place], place]),
);

const WORKS_ON_STOPPED_PREFIX = "This turn stopped: the bot's Works on changed from This computer to ";
const WORKS_ON_STOPPED_SUFFIX = " while it ran. Send your message again.";

/** Why a turn stopped when Works on left This computer. */
export function worksOnStoppedTurnCause(after: WorksOnStoppedPlace): string {
  return `${WORKS_ON_STOPPED_PREFIX}${WORKS_ON_PLACE_EN[after]}${WORKS_ON_STOPPED_SUFFIX}`;
}

/** Emergency reset of the bot's approval to Ask while a turn ran. */
export const EMERGENCY_ASK_DOWNGRADE_CAUSE =
  "This turn stopped: the bot's approval was reset to Ask while it ran. Send your message again.";

/** An ok turn whose engine answered nothing at all. */
export const NOTHING_ANSWERED_CAUSE =
  "The bot's engine ended this turn without an answer and without an error. Send your message again.";

export const RETIRED_FREE_MODEL_CAUSE =
  "OpenCode no longer offers this free model. Choose a model for this bot.";

/** A failed turn whose engine gave no reason. */
export const NO_REASON_CAUSE =
  "This turn ended without an answer and its engine gave no reason. Send your message again.";

const ENGINE_TOKEN_PREFIX = 'This turn ended without an answer (the engine stopped with "';
const ENGINE_TOKEN_SUFFIX = '"). Send your message again.';

/** A failed silent turn whose engine stopped with a bare token. */
export function engineTokenCause(token: string): string {
  return `${ENGINE_TOKEN_PREFIX}${token}${ENGINE_TOKEN_SUFFIX}`;
}

/** Why a turn a Stop ended before its answer (await_turn reason stopped). */
export const TURN_STOPPED_ERROR = "This turn was stopped (Stop) before it answered.";

/** A finished turn with no words and no recorded error (await_turn note). */
export const TURN_SAID_NOTHING_NOTE =
  "The agent answered nothing in this turn and no error was recorded. Read the conversation (sagax_thread) before sending the prompt again.";

export type TurnCausePlaceKey =
  | "chat.turnCause.place.off"
  | "chat.turnCause.place.cloud"
  | "chat.turnCause.place.vm"
  | "chat.turnCause.place.local"
  | "chat.turnCause.place.browser";

export type TurnCauseKnown =
  | { key: "chat.turnCause.worksOnStopped"; placeKey: TurnCausePlaceKey }
  | { key: "chat.turnCause.emergencyAsk" }
  | { key: "chat.turnCause.nothingAnswered" }
  | { key: "chat.turnCause.retiredFreeModel" }
  | { key: "chat.turnCause.noReason" }
  | { key: "chat.turnCause.engineToken"; token: string }
  | { key: "chat.turnCause.stopped" }
  | { key: "chat.turnCause.saidNothing" };

/** Which turn-cause line `text` is, or null for any other words. */
export function turnCauseSentenceKey(text: string): TurnCauseKnown | null {
  const words = text.trim();
  if (words.startsWith(WORKS_ON_STOPPED_PREFIX) && words.endsWith(WORKS_ON_STOPPED_SUFFIX)) {
    const place = words.slice(WORKS_ON_STOPPED_PREFIX.length, words.length - WORKS_ON_STOPPED_SUFFIX.length);
    const known = PLACE_BY_EN.get(place);
    if (known) return { key: "chat.turnCause.worksOnStopped", placeKey: WORKS_ON_PLACE_KEY[known] };
  }
  if (words === EMERGENCY_ASK_DOWNGRADE_CAUSE) return { key: "chat.turnCause.emergencyAsk" };
  if (words === NOTHING_ANSWERED_CAUSE) return { key: "chat.turnCause.nothingAnswered" };
  // Room reports add the tool count (stoppedTurnOutcome). A handoff
  // also prefixes that report before it reaches the sender's chat.
  const report = words.replace(/^Delegated turn did not finish [-\u2014] /, "");
  if (report === RETIRED_FREE_MODEL_CAUSE || report === RETIRED_FREE_MODEL_CAUSE + " No tool calls were seen before it stopped.") {
    return { key: "chat.turnCause.retiredFreeModel" };
  }
  if (words === NO_REASON_CAUSE) return { key: "chat.turnCause.noReason" };
  if (words.startsWith(ENGINE_TOKEN_PREFIX) && words.endsWith(ENGINE_TOKEN_SUFFIX)) {
    const token = words.slice(ENGINE_TOKEN_PREFIX.length, words.length - ENGINE_TOKEN_SUFFIX.length);
    if (token && !/\s/.test(token)) return { key: "chat.turnCause.engineToken", token };
  }
  if (words === TURN_STOPPED_ERROR) return { key: "chat.turnCause.stopped" };
  if (words === TURN_SAID_NOTHING_NOTE) return { key: "chat.turnCause.saidNothing" };
  return null;
}

/** Say a recognised turn-cause line with `say` (personWord or the app's `t`). */
export function turnCauseIn(
  known: TurnCauseKnown,
  say: (key: string, vars?: Record<string, string>) => string,
): string {
  if (known.key === "chat.turnCause.worksOnStopped") {
    return say(known.key, { place: say(known.placeKey) });
  }
  if (known.key === "chat.turnCause.engineToken") {
    return say(known.key, { token: known.token });
  }
  return say(known.key);
}
