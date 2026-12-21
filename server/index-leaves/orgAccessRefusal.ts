// OrgAccessRefusal and EngineAccessLost. Pure move from server/index.ts.
import type { EngineAccessRefusal } from "../engines/engine-access.ts";
import type { NoAccessCause } from "../engines/engine-credentials.ts";

/** A refused turn: why, and whose credentials it needed. */
export type OrgAccessRefusal = {
  reason: EngineAccessRefusal; cause?: NoAccessCause; payer?: "speaker" | "owner"; payerPrincipalId?: string; routine?: true;
  /** #1137: the owner pays; the person who wrote reads the card too. */
  ownerPays?: true; speakerPrincipalId?: string; ownerName?: string;
  /** #5180: the words of an Act as refusal or a paid-key confirmation, and the confirmation the client answers. */
  error?: string;
  confirm?: { from: string; to: string; form: string; via: string; aspect: string };
};

/** A turn admitted with a person's key that Perspicax no longer gives (and
 * nothing after it serves): the dispatch stops with the access card. */
export class EngineAccessLost extends Error {
  readonly refusal: OrgAccessRefusal;
  readonly detail?: string;
  constructor(refusal: OrgAccessRefusal, detail?: string) {
    super(refusal.reason === "engine_missing" ? "the engine is not installed" : "no engine access for this turn");
    this.refusal = refusal;
    if (detail) this.detail = detail;
  }
}
