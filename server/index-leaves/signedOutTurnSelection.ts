// @ts-nocheck
import { noteEngineRefusal } from "../engines/engine-refusals.ts";
import { runsOnNoAccount } from "../../shared/account-hold.ts";

export type Host = Record<string, any>;

/** #3315: a turn refused before it started because its engine is signed out
 * (TurnAuthenticationRefusedError) holds that engine for its payer, as a
 * refusal during the turn does (runtime-lifecycle.ts, turn-completed.ts).
 * A turn on a model of a computer used no account: it holds none [M-20261210-005]. */
export function createNoteSignedOutTurn(getHost: () => Host): any {
  return function noteSignedOutTurn(bot: BotRecord, speaker: TurnSpeaker, instanceId: string): void {
    if (runsOnNoAccount(bot?.modelSelection?.model)) return;
    const engine = getHost().routineEngineForBot(bot, speaker, instanceId);
    if (engine) noteEngineRefusal({ engine: engine.engine, account: engine.account, cause: "signed_out", at: Date.now() });
  };
}
