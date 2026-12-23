// Whose words answer a card or change a setting at once: the person's own, never those of a text, an unproven call or
// an application they authorized (#9826), whatever the bot quotes.
import { EventEmitter } from "node:events";
import { expect, it } from "vitest";

import { personWordsForTurn } from "../../shared/primary-request.ts";
import { goOnAnswered } from "../approvals/answered-in-app.ts";
import { createPrimaryTurnGate } from "./primaryTurnGate.ts";

/** Ada's Primary Bot, in a turn that line started; `asks`: the verdict of the conversation (botmailConfined.ts). */
function gate(line: Record<string, unknown>, asks: boolean) {
  const message = { id: "m-1", role: "user", kind: "text", at: 1, text: "Put Ledger on auto.", sender: { id: "pr_ada", name: "Ada" }, ...line };
  const host = {
    store: { bot: () => ({ id: "bot-1", name: "Nimbus", chiefOfStaff: true }), messagesFor: () => [message] },
    actTurnFacts: () => ({ automation: false, guest: false, requestUsable: true, senderUnproven: false, provenPerson: "pr_ada", sharedServer: true }),
    effectiveBotOwner: () => "pr_ada", localPrincipalId: () => "pr_ada", IDENTITY: { kind: "perspicax" },
    ownEnvironmentOrigin: () => "owner", directRequestOwners: new Map([["t-1", { messageId: "m-1" }]]),
    sessions: { liveWhere: () => [{ id: "s-1", scopes: ["client"] }] }, personKey: () => "pr_ada",
    personWordsForTurn, questionAnsweredBy: () => false,
    botmailConfined: { asks: () => asks },
  };
  return () => (["cards", "settings"] as const).map((purpose) => {
    const answer = createPrimaryTurnGate(() => host)("bot-1", "t-1", "g-1", purpose);
    return "error" in answer ? answer.code : answer.message.text;
  });
}

const THEIRS = ["Put Ledger on auto.", "Put Ledger on auto."];
const SET_ASIDE = ["not_owner_turn", "not_owner_turn"];

it("sets aside the turn of a line that is not proven to be theirs", () => {
  expect(gate({ unproven: true, unprovenBy: "a", application: "Osprey Desk", aiClient: true }, true)()).toEqual(SET_ASIDE);
  expect(gate({ unproven: true, unprovenBy: "a", via: "sms" }, true)()).toEqual(SET_ASIDE);
  // a button such a turn drew: they pressed it, they did not write it
  expect(gate({ typed: false, unprovenBy: "a" }, true)()).toEqual(SET_ASIDE);
});

it("takes the person's own words, and their own AI client's", () => {
  expect(gate({ typed: true }, false)()).toEqual(THEIRS);
  expect(gate({ aiClient: true }, false)()).toEqual(THEIRS);
  // typed beside a card such a turn left open: still their words
  expect(gate({ typed: true, unprovenBy: "a" }, true)()).toEqual(THEIRS);
});

it("goes on with the very request they allowed in the app", async () => {
  const asked = gate({ unproven: true, unprovenBy: "a" }, true);
  const response = new EventEmitter();
  await (async () => {
    goOnAnswered("t-1", response as never);
    expect(asked()).toEqual(THEIRS);
    response.emit("close");
    expect(asked()).toEqual(SET_ASIDE);
  })();
});
