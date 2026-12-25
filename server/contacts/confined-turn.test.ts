// A turn a contact message woke (#10249, part of #10073) runs confined, and
// nothing here writes a second copy of the rule: CONTACT_RULES (shared/contacts.ts)
// says the contact's turn is confined the email's way, and every check below is
// the mail path's own, unchanged (server/mail/bot-inbound-mail.ts,
// server/request-pipeline/unproven-action.ts, server/turns/unproven-turn.ts).
// The verdict a contact-woken opening carries to the confined-thread rule is
// handed here as it will be (#10246 writes the marks): confined, no cards.
import { describe, expect, it } from "vitest";

import { CONTACT_LEVELS, CONTACT_RULES, LEVEL_DEFAULTS, patchContactChoices, type ContactChoicesPatch } from "../../shared/contacts.ts";
import { BOTMAIL_CONFINED_PEER_REFUSED, BOTMAIL_CONFINED_SECRET_REFUSED, botmailConfinedInternalRefusal } from "../mail/bot-inbound-mail.ts";
import { confinedInternalAction, confinedInternalCall } from "../request-pipeline/unproven-action.ts";
import { confineTurn, confinementInput } from "../turns/unproven-turn.ts";

/** The turn's own conversation, confined by CONTACT_RULES: the rule engine
 * (server/index-leaves/botmailConfined.ts) reads what the delivery writes on
 * the opening line; here the verdict goes straight to the checks. */
const host = {
  botmailConfined: Object.assign(() => CONTACT_RULES.confinedTurn, { cards: () => false, secrets: () => true }),
  cloudGuestDriven: () => false,
  cloudGuestDrivenHandoff: () => false,
  guestEngineRefusal: () => "guest",
};
const capability = { kind: "agents", botId: "bot_1", threadId: "th_contact", generation: "gen_1" };

describe("a contact-woken turn is confined the email's way", () => {
  it("is refused on the internal routes botmailConfinedInternalRefusal refuses, with that function's result", async () => {
    for (const path of ["/api/internal/delegate-bot", "/api/internal/coordinate-bots", "/api/internal/agent-sessions/send", "/api/internal/threads"]) {
      const refusal = confinedInternalCall(host, capability, path, "POST").refusal;
      expect(refusal).toEqual(botmailConfinedInternalRefusal(path, "POST"));
      expect(refusal).toEqual({ error: BOTMAIL_CONFINED_PEER_REFUSED, code: "botmail_confined" });
    }
    // a route refused for some actions only: the body decides, the refusal is the function's
    const call = confinedInternalCall(host, capability, "/api/internal/event-subscriptions", "POST");
    expect(call.readsBody).toBe(true);
    const answer = await confinedInternalAction(host, { ...call, capability, headers: {}, path: "/api/internal/event-subscriptions", method: "POST", body: { action: "create" } });
    expect(answer).toEqual({ status: 403, body: botmailConfinedInternalRefusal("/api/internal/event-subscriptions", "POST", "create") });
  });

  it("reads no credential: the saved-secret routes are refused, as an email's are", () => {
    for (const path of ["/api/internal/credentials/request", "/api/internal/credentials/secret", "/api/internal/credentials/http", "/api/internal/request-credential", "/api/internal/openapi"]) {
      const refusal = confinedInternalCall(host, capability, path, "POST").refusal;
      expect(refusal).toEqual(botmailConfinedInternalRefusal(path, "POST"));
      expect(refusal?.error).toBe(BOTMAIL_CONFINED_SECRET_REFUSED);
    }
  });

  it("runs no command on the machine: its engine takes the confined input, no shell", () => {
    const state = {
      threadId: capability.threadId, opts: {}, text: "",
      instance: { driverKind: "claudeAgent", adapter: { capabilities: { guestTurns: "confined" } } },
      guestConfined: false, unprovenBy: null, engineConfinement: "none" as const,
    };
    confineTurn(host, state);
    expect(state.engineConfinement).toBe("confined");
    expect(confinementInput(state.engineConfinement, () => "why")).toEqual({ guestConfined: true, confinedWhy: "why" });
  });

  it("has no per-contact switch that grants full tools", () => {
    // the rule offers none, and no contact choice can name one: the widest patch on every level
    expect(CONTACT_RULES.fullTools).toBe(false);
    const granting = /full|tool|shell|secret|exec|command|elevat|admin/i;
    for (const level of CONTACT_LEVELS) {
      const patch: ContactChoicesPatch = { bots: { bot_1: "talk" }, models: { model_1: "open" }, modelHours: "always", botToBot: "allow", relay: true };
      const choices = patchContactChoices(LEVEL_DEFAULTS[level], patch);
      const surface = [...Object.keys(patch), ...Object.keys(choices)];
      expect(surface.filter((key) => granting.test(key))).toEqual([]);
    }
  });
});
