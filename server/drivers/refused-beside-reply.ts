// Whether a chat turn that stops on a failed tool call stopped only on steps its own gate refused (the person's no on
// a card, or a rule's), with the bot's reply written in the message that carried them (upstream #8465). Such steps ran
// nothing and the reply was already out, so a routine run that ends there keeps its reply and completes with the
// refused step as its problem (server/routines/routines.ts). A step that broke, a card nobody answered, a closing
// turn, or a reply that only follows the refusal is not that case.

/** Who settled an ask (chat-tool-approval.ts): only a person or a rule refuses; a deadline or a closing turn does not. */
export const gateRefusal = (source: string | undefined): boolean => source === "user" || source === "auto";

export class RefusedBesideReply {
  private beside = false;
  private others = 0;

  /** The bot ran tools again with no refusal pending: it read the earlier failures and moved on. */
  reset(): void {
    this.beside = false;
    this.others = 0;
  }

  /** The bot spoke again after a refusal: those words are its later answer, not the one beside the refused step. */
  spokeAfter(): void {
    this.beside = false;
  }

  /** One call failed. `refused`: the gate refused it; `replied`: the message that carried it had the bot's reply. */
  failed(refused: boolean, replied: boolean): void {
    if (refused) this.beside ||= replied;
    else this.others += 1;
  }

  /** True when every failed call still pending was refused beside the reply. */
  get holds(): boolean {
    return this.beside && this.others === 0;
  }
}
