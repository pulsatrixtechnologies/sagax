import type { TurnId } from "../../shared/runtime-events.ts";

/** The driver proved this attempt never reached a prompt or client-side action,
 * and its owned process has stopped. The harness may safely recover it. */
export class TurnNotStartedError extends Error {
  readonly turnId: TurnId;
  /** The prompt never went out; false when the engine took it but its model
   * never saw it, so its session may still hold the words (#11653). */
  readonly promptUnsent: boolean;

  constructor(turnId: TurnId, message: string, promptUnsent = false) {
    super(message);
    this.name = "TurnNotStartedError";
    this.turnId = turnId;
    this.promptUnsent = promptUnsent;
  }
}

/** The CLI refused sign-in before any model or tool activity, and its process stopped. */
export class TurnAuthenticationRefusedError extends TurnNotStartedError {
  override readonly name = "TurnAuthenticationRefusedError";
}
