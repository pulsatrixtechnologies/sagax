/** saveCustomSecret (#4980 lot 2): the answer to a custom secret card, moved
 * out of server/index.ts so it can be tested. The typed (or picked) value is
 * kept twice over, once in the person's vault for the bot that asked
 * (2026-12-16, D-20261215-014 and D-20261216-006) and once in the card's own
 * delivery (one-use ref or private file); the value is never echoed. */
import type { Message } from "../store.ts";
import type { SecretRequestCardData } from "../../shared/wire.ts";
import { isCustomSecret } from "./custom-secrets.ts";
import { SECRET_VALUE_MAX_BYTES } from "../secret-vault.ts";
import type { RequestAuth } from "../auth/request-auth.ts";

export interface SaveCustomSecretDeps {
  secretMessage: (botId: string, threadId: string, messageId: string) => Message | null;
  phoneSubmissionInFlight: (threadId: string, messageId: string, requestKey: string) => boolean;
  /** Whose vault the turn's principal is (the turn's speaker, a routine's
   * payer): the install's own vault on a desktop or a solo server, null on an
   * organization server with no known person. */
  turnPrincipal: (threadId: string) => string | null;
  /** Whose vault the person answering this card has: null when the answerer
   * is not a known person (a bot session, a loopback caller, a chat-only
   * device). */
  answeringPrincipal: (auth: RequestAuth) => string | null;
  /** #8620: the picked item's value with the source it lives in (a
   * password-manager item is read at the hand), null when it is not that
   * bot's (or this conversation's) to use here. */
  savedValue: (input: { principal: string; itemId: string; botId: string; threadId: string }) => { source: "local" | "1password"; value: string } | null | Promise<{ source: "local" | "1password"; value: string } | null>;
  /** Keeps the value in the person's vault under the card's label. Throws
   * when it could not be kept. */
  keepInVault: (input: { principal: string; botId: string; threadId: string; label: string; value: string }) => void;
  /** Keeps the card's own delivery (ref or private file) and marks the card
   * saved. Throws when it could not. */
  keepCardSecret: (input: { botId: string; threadId: string; messageId: string; secret: SecretRequestCardData; value: string }) => void;
  resumeSecretCard: (botId: string, threadId: string, messageId: string, outcome: "provided" | "dismissed") => boolean;
  currentSecretState: (botId: string, threadId: string, messageId: string) => { provided: boolean; resumed: boolean } | null;
  warn: (message: string) => void;
}

export interface SaveCustomSecretInput {
  value?: unknown;
  itemId?: string;
  /** The paired phone's sealed submission this value was opened from. Kept on
   * the card with the value, so an exact retry of it is answered as saved. */
  phoneOperationId?: string;
}

export type SaveCustomSecretResult = { status: number; body: Record<string, unknown> };

export function createSaveCustomSecret(deps: SaveCustomSecretDeps) {
  return async function saveCustomSecret(auth: RequestAuth, botId: string, threadId: string, messageId: string, input: SaveCustomSecretInput): Promise<SaveCustomSecretResult> {
    const message = deps.secretMessage(botId, threadId, messageId);
    if (!message?.secret) return { status: 404, body: { error: "no such credential request" } };
    const secret = message.secret;
    if (!isCustomSecret(secret)) return { status: 400, body: { error: "this card saves a key in Settings" } };
    if (!input.phoneOperationId && deps.phoneSubmissionInFlight(threadId, message.id, secret.requestKey)) {
      return { status: 409, body: { error: "this secret is currently being saved from a phone" } };
    }
    if (secret.dismissed) return { status: 409, body: { error: "this request was declined" } };
    if (secret.superseded) return { status: 409, body: { error: "this request was replaced by a newer one" } };
    if (secret.provided || secret.savedAt !== undefined) return { status: 409, body: { error: "this secret was already saved" } };
    // 2026-12-16 (D-20261215-014, D-20261216-006): the vault a card save
    // writes into and reads a picked item from is the ANSWERING person's, and
    // only when it is also the turn's vault: a member answering a card raised
    // in another member's turn (a room), or an organization server with no
    // known turn person, keeps only the card's own delivery and reads no item
    // from another person's vault.
    const answering = deps.answeringPrincipal(auth);
    const turn = deps.turnPrincipal(threadId);
    const vault = answering !== null && answering === turn ? answering : null;
    const typed = typeof input.value === "string" ? input.value.trim() : "";
    const picked = typeof input.itemId === "string" ? input.itemId.trim() : "";
    if (typed && picked) return { status: 400, body: { error: "Enter the secret or pick a saved one, not both." } };
    let value = typed;
    if (picked) {
      if (!vault) return { status: 404, body: { error: "no such saved credential" } };
      const read = await deps.savedValue({ principal: vault, itemId: picked, botId, threadId });
      // #8620: a password-manager item is a card secret as a ref only; a file
      // delivery would leave its value in the bot's workspace as a plain file.
      if (read && read.source === "1password" && secret.delivery === "file") {
        return { status: 400, body: { error: "A password-manager item works as a reference only; this request delivers a file. Type the value or save it in the vault first." } };
      }
      value = read?.value.trim() ?? "";
      if (!value) return { status: 404, body: { error: "no such saved credential" } };
    } else if (!value) {
      return { status: 400, body: { error: `Enter the secret: up to ${SECRET_VALUE_MAX_BYTES} bytes.` } };
    }
    if (Buffer.byteLength(value) > SECRET_VALUE_MAX_BYTES) {
      return { status: 400, body: { error: `Enter the secret: up to ${SECRET_VALUE_MAX_BYTES} bytes.` } };
    }
    let keptInVault = false;
    try {
      if (vault) {
        deps.keepInVault({ principal: vault, botId, threadId, label: secret.label, value });
        keptInVault = true;
      }
      deps.keepCardSecret({
        botId, threadId, messageId: message.id, value,
        secret: input.phoneOperationId ? { ...secret, phoneOperationId: input.phoneOperationId } : secret,
      });
    } catch (error) {
      deps.warn(`secret card: could not keep a secret: ${error instanceof Error ? error.message : String(error)}`);
      return { status: 500, body: { error: keptInVault
        ? "The secret was kept in the vault, but the request card could not be updated. Manage it in the Vault."
        : "The secret could not be kept safely. Nothing was saved." } };
    }
    if (!deps.resumeSecretCard(botId, threadId, message.id, "provided")) return { status: 409, body: { error: "this credential request is no longer available" } };
    return { status: 200, body: deps.currentSecretState(botId, threadId, message.id) ?? { provided: true, resumed: false } };
  };
}