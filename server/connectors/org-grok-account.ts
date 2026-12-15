// M-20261215-006: the connectors page counts as signed in exactly the
// account a turn already counts as the person's own. On an organization
// server that includes the organization's Grok account (#5200) given to the
// person: a turn of theirs on Grok runs from its holder's folder (never
// copied) and keeps its grok.com connectors as theirs
// (server/harness-connectors.ts accountConnectorsForTurn, "own" for the
// `org-account` access). The registry lists that account under an id of its
// own, so it never merges with (or overwrites) the person's own sign-in of
// the same engine (connectorAccountKey is provider:instance:slot).
import { accountConnectorsForTurn, type ClaudeAiTurnInput } from "../harness-connectors.ts";
import type { TurnSpeaker } from "../engines/engine-access.ts";
import type { ConnectorAccountSlot } from "./types.ts";

/** The registry's account id of the organization's Grok account: never an
 * engine instance id. It runs on the default Grok instance. */
export const ORG_GROK_ACCOUNT = "org-account";

export interface OrgGrokAccountDeps {
  organization: boolean;
  isPrincipalId(principalId: string): boolean;
  /** whose Grok login is the organization's account, when it can serve */
  holder(): string | undefined;
  /** the default Grok instance (the one the account runs on) */
  grokInstance(): string | undefined;
  /** the turn's own connector input for a person speaking on their own bot
   * (index-leaves/accountConnectorInput.ts: the order of engine-credentials.ts) */
  turnInput(bot: { id: string; ownerUserId: string; modelSelection: { instanceId: string } }, instance: { instanceId: string; driverKind: string }, speaker: TurnSpeaker): ClaudeAiTurnInput;
}

/** The holder whose folder the organization's Grok account reads for this
 * person, when their own turn on Grok runs on it and keeps its connectors as
 * theirs; undefined otherwise. The turn's plan and rule decide, never a rule
 * of the registry's own. */
export function orgGrokAccountFor(deps: OrgGrokAccountDeps, principalId: string): string | undefined {
  if (!deps.organization || !deps.isPrincipalId(principalId)) return undefined;
  const holder = deps.holder();
  const instanceId = deps.grokInstance();
  if (!holder || !instanceId) return undefined;
  const turn = deps.turnInput({ id: "", ownerUserId: principalId, modelSelection: { instanceId } }, { instanceId, driverKind: "grokAgent" }, { origin: "person", principalId });
  return turn.via === "org-account" && accountConnectorsForTurn(turn) === "own" ? holder : undefined;
}

/** Whose sign-in folder one Grok account of a person's registry reads: their
 * own, or the organization account holder's first account (its default
 * folder, first slot). Undefined when the organization's account no longer
 * serves them. */
export function grokAccountSigner(
  orgFor: (principalId: string) => string | undefined,
  principalId: string,
  accountId: string,
  slot: ConnectorAccountSlot,
  defaultAccount: string,
): { principalId: string; accountId: string; slot: ConnectorAccountSlot } | undefined {
  if (accountId !== ORG_GROK_ACCOUNT) return { principalId, accountId, slot };
  const holder = orgFor(principalId);
  return holder ? { principalId: holder, accountId: defaultAccount, slot: "primary" } : undefined;
}
