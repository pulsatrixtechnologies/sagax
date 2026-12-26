// How the engine runs a turn that is confined (index-leaves/botmailConfined.ts).
//
// An email's turn gets no shell at all: `confined`. A turn that answers a line nothing proves the sender of keeps its
// engine's tools, and each action is a card in the app (D-20261222-083, D-20261222-102). An engine can be trusted with
// that only as far as it says what it is about to do:
//   - `asks`: it asks this server before each command, change and tool of another server, with nothing allowed ahead
//     (runtime/capabilities.ts `operations`; Codex, in its read-only sandbox, where every change is an ask);
//   - `withheld`: it is not known to, so its own tools of this machine are taken away, as on an organization server. All
//     it can still do goes through this server, which asks;
//   - `refused`: neither can be had, so nothing would hold an action for the person. Said in plain words.
import { liveCardKind } from "../../shared/live-approval.ts";
import { receptionHolds } from "../bots/public-reception.ts";
import type { SendTurnInput } from "../contracts.ts";
import { BOTMAIL_ENGINE_REFUSAL, CONFINED_CARD_ENGINE_REFUSAL, UNPROVEN_ENGINE_REFUSAL } from "../mail/bot-inbound-mail.ts";
import { engineOperationsShown } from "../runtime/capabilities.ts";

export type EngineConfinement = "none" | "confined" | "asks" | "withheld" | "refused";

interface Engine { driverKind?: string; adapter: { capabilities: { guestTurns?: string; withholdsHostTools?: boolean } } }

/** `cards`: what an email's turn is refused is a card in this one (botmailConfined.cards). */
export function confinedEngineTurn(engine: Engine, confined: boolean, cards: boolean): EngineConfinement {
  if (!confined) return "none";
  const { guestTurns, withholdsHostTools } = engine.adapter.capabilities;
  if (cards && (engineOperationsShown(engine.driverKind) !== undefined || engine.driverKind === "codex")) return "asks";
  if (cards && withholdsHostTools === true) return "withheld";
  return guestTurns === "confined" ? "confined" : "refused";
}

/** What the driver is told. `reception`: the turn is a phone line's reception's (receptionTurn). An engine whose only
 * confined mode is Ask runs it in Ask at every approval level (`confinedAsks`, D-20261222-003); any other confined turn
 * keeps the level it was given (approvals/turn-level.ts), which such an engine refuses when that is not Ask. */
export function confinementInput(confinement: EngineConfinement, why: () => string, reception = false): Pick<SendTurnInput, "guestConfined" | "confinedAsks" | "confinedWhy" | "callLine" | "asksEach" | "withholdHostTools"> {
  if (confinement === "confined") return { guestConfined: true, ...(reception ? { confinedAsks: true as const } : {}), confinedWhy: why() };
  if (confinement === "asks") return { callLine: true, asksEach: true };
  if (confinement === "withheld") return { callLine: true, asksEach: true, withholdHostTools: true };
  return {};
}

/** No run, no bot and nothing that was itself set off confined started this turn: it is the person's own (a line they
 * wrote or pressed, their answer to a card), or goes on from theirs. */
const personsOwn = (opts: any): boolean => !opts || (opts.automationSource === undefined && !opts.confined && !opts.unproven && !opts.continuesRun
  && !opts.peerAsk && !opts.commsDepth && !opts.coordination && opts.speaker?.origin !== "owner-routine");

/** Whether a confined turn is a phone line's reception's: the turn that tells the person about a message left there
 * (`publicReception`, set by the one place that starts it, server/mail/inbound-area.ts), the turn that answers its card,
 * and the person's own turn while that card waits. Never a run a trigger woke, a turn something else set off confined (a
 * report, work handed on), nor a turn anything else confines beside: a confined run at work in the conversation, a card
 * of another confined turn that waits there (receptionHolds). What cannot be read is not the reception's. */
export function receptionTurn(host: { store: any; routines: any; botmailConfined: any }, state: { threadId: string; opts: any }): boolean {
  const { threadId, opts } = state;
  if (opts?.publicReception === true) return opts.automationSource === undefined;
  if (!personsOwn(opts)) return false;
  try {
    if (host.routines.activeRunsForThread(threadId).some((run: unknown) => host.botmailConfined.ran(run))) return false;
    return receptionHolds(host.store.messagesFor(threadId), opts?.replyTo?.id ?? opts?.userMessage?.replyToId);
  } catch {
    return false;
  }
}

/** The turn opens with a line of the person's own, beside a card of a confined turn that waits there, or to answer one. */
function personsLineBesideCard(host: { store?: any }, threadId: string, opts: any): boolean {
  if (!opts || !personsOwn(opts) || opts.cardContinuation || opts.warmOnly) return false;
  try {
    const answers = opts.replyTo?.id ?? opts.userMessage?.replyToId;
    return host.store.messagesFor(threadId).some((row: any) => row.confinedTurn === true && row.kind === "options" && (row.id === answers || liveCardKind(row.card) !== null));
  } catch {
    return false;
  }
}

/** Whether the turn being prepared is confined and how its engine runs it, on its state; an engine that cannot is refused
 * here, before anything is recorded. The turn's options: its own line (the answer to a card, a new one) is written only
 * once admitted. */
export function confineTurn(host: { cloudGuestDriven: any; cloudGuestDrivenHandoff: any; botmailConfined: any; guestEngineRefusal: any; store?: any },
  state: { threadId: string; opts: any; text: string; instance: Engine; guestConfined: boolean; unprovenBy: string | null; engineConfinement: EngineConfinement }): void {
  const { threadId, opts, text } = state;
  const guest: boolean = host.cloudGuestDriven(threadId);
  const mail: boolean = host.botmailConfined(threadId, opts, text);
  state.guestConfined = guest || host.cloudGuestDrivenHandoff(opts?.coordination?.id) || mail;
  state.unprovenBy = mail ? host.botmailConfined.unprovenBy?.(threadId, opts, text) ?? null : null;
  state.engineConfinement = confinedEngineTurn(state.instance, state.guestConfined, state.unprovenBy !== null && !guest && host.botmailConfined.cards(threadId, opts, text));
  if (state.engineConfinement !== "refused") return;
  const refused = (why: string, code: string) => Object.assign(new Error(why), { status: 409, code });
  if (state.unprovenBy !== null) throw refused(UNPROVEN_ENGINE_REFUSAL, "botmail_engine");
  if (!mail || guest) throw refused(host.guestEngineRefusal(threadId), "guest_engine");
  // the person's own line while a card of a confined turn waits there: said for what it is, with the way out; a run a
  // trigger woke, and a turn the server starts itself, keep the run's sentence
  throw personsLineBesideCard(host, threadId, opts) ? refused(CONFINED_CARD_ENGINE_REFUSAL, "confined_card_engine") : refused(BOTMAIL_ENGINE_REFUSAL, "botmail_engine");
}
