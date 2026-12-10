// One verdict for "can an Always allow saved from this card answer the next
// call?" ([M-20261204-039]). Every surface that offers Always allow (the
// card in the conversation, the Approvals screen, the phone, the Primary
// Bot) reads it from the card, so none offers an answer that would be asked
// again as if it had been Allow once.
//
// It cannot hold when:
//   - a rule in words keeps the card (the organization's Ask first, or the
//     person's own): owner-approval.ts ownerVerdictOver reads it before any
//     allow rule, so the card comes back whatever was saved;
//   - the organization turned standing grants off (custom-rules-org.ts), but
//     never for a call in the person's own sandbox.
import { standingGrantsAllowed } from "../rules/custom-rules-org.ts";

export function alwaysAllowHolds(input: { customDecision?: { kind: string } | null; ownSandbox?: boolean }): boolean {
  if (input.customDecision?.kind === "ask") return false;
  return standingGrantsAllowed({ ownSandbox: input.ownSandbox === true });
}
