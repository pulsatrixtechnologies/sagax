// An engine runs a text's turn with its own tools only where each action it takes is asked about first (D-20261222-083).
import { describe, expect, it } from "vitest";

import en from "../../src/locales/en.json" with { type: "json" };
import { ENGINE_CANNOT } from "../bots/public-reception.ts";
import { BOTMAIL_ENGINE_REFUSAL, CONFINED_CARD_ENGINE_REFUSAL, UNPROVEN_ENGINE_REFUSAL } from "../mail/bot-inbound-mail.ts";
import { ENGINE_KINDS, engineOperationsShown } from "../runtime/capabilities.ts";
import { confinedEngineTurn, confinementInput, confineTurn, receptionTurn } from "./unproven-turn.ts";

const engine = (driverKind: string, capabilities: { guestTurns?: string; withholdsHostTools?: boolean } = {}) => ({ driverKind, adapter: { capabilities } });

describe("how an engine runs a confined turn", () => {
  it("an email's is as it was: no shell, or refused", () => {
    expect(confinedEngineTurn(engine("claudeAgent", { guestTurns: "confined" }), true, false)).toBe("confined");
    expect(confinedEngineTurn(engine("grokAgent", { withholdsHostTools: true }), true, false)).toBe("refused");
    expect(confinedEngineTurn(engine("grokAgent"), false, false)).toBe("none");
  });

  it("a text's keeps its tools only on an engine that shows each action before it runs", () => {
    for (const kind of ENGINE_KINDS) {
      const asks = engineOperationsShown(kind) !== undefined || kind === "codex";
      expect(confinedEngineTurn(engine(kind, { withholdsHostTools: true }), true, true), kind).toBe(asks ? "asks" : "withheld");
    }
    expect(confinedEngineTurn(engine("cursorAgent"), true, true), "nothing would hold an action for her").toBe("refused");
    expect(confinedEngineTurn(engine("made-tomorrow"), true, true)).toBe("refused");
  });

  it("the driver is told to ask for everything, with no tool of its own where it cannot be trusted to", () => {
    expect(confinementInput("asks", () => "why")).toEqual({ callLine: true, asksEach: true });
    expect(confinementInput("withheld", () => "why")).toEqual({ callLine: true, asksEach: true, withholdHostTools: true });
    expect(confinementInput("confined", () => "why")).toEqual({ guestConfined: true, confinedWhy: "why" });
    expect(confinementInput("none", () => "why")).toEqual({});
  });

  it("a confined turn of a phone line's reception asks on an engine whose only confined mode is Ask; any other keeps its level", () => {
    expect(confinementInput("confined", () => "why", true)).toEqual({ guestConfined: true, confinedAsks: true, confinedWhy: "why" });
    expect(confinementInput("confined", () => "why", false)).toEqual({ guestConfined: true, confinedWhy: "why" });
    expect(confinementInput("confined", () => "why"), "said by nobody: not the reception's").toEqual({ guestConfined: true, confinedWhy: "why" });
    for (const confinement of ["asks", "withheld", "none"] as const) expect(confinementInput(confinement, () => "why", true), confinement).not.toHaveProperty("confinedAsks");
  });

  /** A conversation's rows, and the refusal of a turn there on an engine that can run no confined turn. */
  const refusalOf = (opts: Record<string, unknown>, rows: unknown[] = [], source: string | null = null) => {
    const botmailConfined = Object.assign(() => true, { unprovenBy: () => source, cards: () => source !== null });
    try {
      confineTurn({ cloudGuestDriven: () => false, cloudGuestDrivenHandoff: () => false, botmailConfined, guestEngineRefusal: () => "guest", store: { messagesFor: () => rows } }, { threadId: "t", opts, text: "", instance: engine("cursorAgent") } as never);
    } catch (error) { return { said: (error as Error).message, code: (error as { code?: string }).code, status: (error as { status?: number }).status }; }
    return null;
  };

  it("an engine that can do neither is refused in the words of what it is", () => {
    expect(refusalOf({}, [], "a-text")).toEqual({ said: UNPROVEN_ENGINE_REFUSAL, code: "botmail_engine", status: 409 });
    expect(refusalOf({})).toEqual({ said: BOTMAIL_ENGINE_REFUSAL, code: "botmail_engine", status: 409 });
  });

  it("the person's own line beside a card of a confined turn is told what waits and the way out; a run and the server's own starts keep the run's words", () => {
    const waiting = { id: "c1", role: "bot", kind: "options", confinedTurn: true, card: { requestId: "ask-1", options: ["Call back"] } };
    const answered = { ...waiting, card: { ...waiting.card, answered: "answer" } };
    const hers = { said: CONFINED_CARD_ENGINE_REFUSAL, code: "confined_card_engine", status: 409 };
    const runs = { said: BOTMAIL_ENGINE_REFUSAL, code: ENGINE_CANNOT, status: 409 };
    expect(refusalOf({ speaker: { origin: "person" }, typed: true }, [waiting]), "her own words while the card waits").toEqual(hers);
    expect(refusalOf({ speaker: { origin: "operator" }, typed: true }, [waiting]), "on her own server").toEqual(hers);
    expect(refusalOf({ speaker: { origin: "person" }, typed: false }, [waiting]), "a press").toEqual(hers);
    expect(refusalOf({ speaker: { origin: "person" }, typed: false, replyTo: { id: "c1" } }, [answered]), "her answer to the card, taken before its turn starts").toEqual(hers);
    expect(refusalOf({ speaker: { origin: "person" }, typed: true }, [answered]), "no card waits, and this line answers none").toEqual(runs);
    expect(refusalOf({ speaker: { origin: "person" }, typed: true }, [{ ...waiting, confinedTurn: undefined }]), "an ordinary turn's card").toEqual(runs);
    expect(refusalOf({ cardContinuation: true, publicReception: true, speaker: { origin: "person" } }, [waiting]), "the reception's own start, read by its code").toEqual(runs);
    for (const [why, opts] of Object.entries({
      "a run a trigger woke": { automationSource: { kind: "webhook" } }, "one more turn of a run": { continuesRun: true }, "a routine's": { speaker: { origin: "owner-routine" } },
      "a bot's words": { peerAsk: { botId: "b" } }, "a hop": { commsDepth: 1 }, "work handed on": { coordination: { id: "n" } }, "set off confined": { confined: true }, "a warm-up": { warmOnly: true },
    })) expect(refusalOf(opts, [waiting]), why).toEqual(runs);
    expect(refusalOf({ speaker: { origin: "person" }, typed: true }, [waiting], "a-text"), "a text's line keeps its own").toMatchObject({ said: UNPROVEN_ENGINE_REFUSAL });
    expect(CONFINED_CARD_ENGINE_REFUSAL).toMatch(/^A card that came from an email or a phone message this bot received waits here/);
    expect(CONFINED_CARD_ENGINE_REFUSAL).toMatch(/Skip that card without answering to write here again, or use Claude or Codex for this bot/);
    expect(CONFINED_CARD_ENGINE_REFUSAL).not.toMatch(/[–—]|routine|trigger|shell/);
    // a client that does not know the code shows these words; the app says them in its language (src/lib/server-error-text.ts)
    expect((en as Record<string, string>)["serverError.confinedCardEngine"]).toBe(CONFINED_CARD_ENGINE_REFUSAL);
  });
});

describe("which confined turn is a phone line's reception's", () => {
  const KEY = "public-reception:CA1";
  const callers = { id: "row", role: "bot", kind: "text", via: "call", callerData: true, confinedTurn: true, receptionKey: KEY };
  const card = (id: string, askKey?: string, more: Record<string, unknown> = {}) => ({ id, role: "bot", kind: "options", confinedTurn: true, card: { requestId: `ask-${id}`, ...(askKey ? { askKey } : {}), options: ["Call back"], ...more } });
  const is = (rows: unknown[], opts: Record<string, unknown> | undefined, runs: Array<{ confined?: boolean }> = []) => receptionTurn({
    store: { messagesFor: () => rows }, routines: { activeRunsForThread: () => runs }, botmailConfined: { ran: (run: { confined?: boolean }) => run.confined === true },
  }, { threadId: "t", opts });
  const HERS = { speaker: { origin: "person" }, typed: true };

  it("the turn that tells the person about a message, the answer to its card, and the person's own turn while its card waits", () => {
    expect(is([], { cardContinuation: true, publicReception: true, confined: true, provenance: "unproven", speaker: { origin: "person" } }), "its own turn, as server/mail/inbound-area.ts starts it").toBe(true);
    expect(is([callers, card("c1", KEY)], HERS), "her own words while its card waits").toBe(true);
    expect(is([callers, card("c1", KEY)], { speaker: { origin: "person" }, typed: false }), "a press that names nothing").toBe(true);
    expect(is([callers, card("c1", KEY, { answered: "answer" })], { speaker: { origin: "person" }, typed: false, provenance: "person", replyTo: { id: "c1" } }), "her answer on the card").toBe(true);
    expect(is([callers, card("c1", KEY, { answered: "answer" })], { userMessage: { id: "u1", replyToId: "c1" } }), "the same answer, taken from the queue").toBe(true);
    expect(is([callers, card("c1", KEY)], undefined), "a turn with no option").toBe(true);
  });

  it("not her words beside an email's card nor her answer to it, whatever key a turn gave that card: such an engine starts no turn for them at Full access, as before", () => {
    const mail = card("m1");
    expect(is([mail], HERS)).toBe(false);
    expect(is([{ ...mail, card: { ...mail.card, answered: "answer" } }], { ...HERS, typed: false, replyTo: { id: "m1" } })).toBe(false);
    const forged = card("m1", "public-reception:made-up");
    expect(is([forged], HERS), "a key the email's turn chose").toBe(false);
    expect(is([{ ...forged, card: { ...forged.card, answered: "answer" } }], { ...HERS, typed: false, replyTo: { id: "m1" } })).toBe(false);
    expect(is([callers, card("c1", KEY), mail], HERS), "nor beside the reception's card").toBe(false);
  });

  it("nor a turn something else set off, even where the reception's card waits: a run a trigger woke, the report of a confined run that failed, work handed on from a guest's turn", () => {
    const rows = [callers, card("c1", KEY)];
    expect(is(rows, { automationSource: { kind: "webhook" } }), "a run a trigger woke").toBe(false);
    expect(is(rows, { publicReception: true, automationSource: { kind: "webhook" } })).toBe(false);
    expect(is(rows, { confined: true, speaker: { origin: "person" } }), "what a confined run set off: its report to the Primary Bot (index-leaves/reportIncident.ts)").toBe(false);
    expect(is(rows, { coordination: { id: "node-1" } }), "work a guest's turn hands to another bot on a Cloud home").toBe(false);
    expect(is(rows, { peerAsk: { botId: "other" } }), "a bot's words").toBe(false);
    expect(is(rows, { commsDepth: 1 })).toBe(false);
    expect(is(rows, { continuesRun: true })).toBe(false);
    expect(is(rows, { speaker: { origin: "owner-routine" } })).toBe(false);
    expect(is(rows, { unproven: true, unprovenBy: "a-text" }), "a line nothing proves the sender of").toBe(false);
  });

  it("nor while a confined run is at work there; what cannot be read is not the reception's", () => {
    const rows = [callers, card("c1", KEY)];
    expect(is(rows, HERS, [{ confined: true }])).toBe(false);
    expect(is(rows, HERS, [{}]), "a run of her own beside it").toBe(true);
    expect(receptionTurn({ store: { messagesFor: () => { throw new Error("unreadable"); } }, routines: { activeRunsForThread: () => [] }, botmailConfined: { ran: () => false } }, { threadId: "t", opts: HERS })).toBe(false);
    expect(receptionTurn({ store: { messagesFor: () => rows }, routines: { activeRunsForThread: () => { throw new Error("unreadable"); } }, botmailConfined: { ran: () => false } }, { threadId: "t", opts: HERS })).toBe(false);
  });
});
