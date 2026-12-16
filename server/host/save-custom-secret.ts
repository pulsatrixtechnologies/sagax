/** saveCustomSecret (#4980 lot 2): the answer to a custom secret card, moved
 * out of server/index.ts so it can be tested. The typed (or picked) value is
 * kept twice over, once in the person's vault for the bot that asked
 * (2026-12-16, D-20261215-014 and D-20261216-006) and once in the card's own
 * delivery (one-use ref or private file); the value is never echoed. */
import type { Message } from "../store.ts";
import type { SecretRequestCardData } from "../../shared/wire.ts";
import { isCustomSecret } from "./custom-secrets.ts";
import { SECRET_VALUE_MAX_BYTES } from "../secret-vault.ts";

export interface SaveCustomSecretDeps {
  secretMessage: (botId: string, threadId: string, messageId: string) => Message | null;
  phoneSubmissionInFlight: (threadId: string, messageId: string, requestKey: string) => boolean;
  /** The value of a saved item this bot may use in this conversation, null
   * when it is not that bot's (or this conversation's) to use. */
  savedValue: (input: { itemId: string; botId: string; threadId: string }) => string | null;
  /** Keeps the value in the person's vault under the card's label. Throws
   * when it could not be kept. */
  keepInVault: (input: { botId: string; threadId: string; label: string; value: string }) => void;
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
}

export type SaveCustomSecretResult = { status: number; body: Record<string, unknown> };

export function createSaveCustomSecret(deps: SaveCustomSecretDeps) {
  return function saveCustomSecret(botId: string, threadId: string, messageId: string, input: SaveCustomSecretInput): SaveCustomSecretResult {
    const message = deps.secretMessage(botId, threadId, messageId);
    if (!message?.secret) return { status: 404, body: { error: "no such credential request" } };
    const secret = message.secret;
    if (!isCustomSecret(secret)) return { status: 400, body: { error: "this card saves a key in Settings" } };
    if (deps.phoneSubmissionInFlight(threadId, message.id, secret.requestKey)) {
      return { status: 409, body: { error: "this secret is currently being saved from a phone" } };
    }
    if (secret.dismissed) return { status: 409, body: { error: "this request was declined" } };
    if (secret.superseded) return { status: 409, body: { error: "this request was replaced by a newer one" } };
    if (secret.provided || secret.savedAt !== undefined) return { status: 409, body: { error: "this secret was already saved" } };
    const typed = typeof input.value === "string" ? input.value.trim() : "";
    const picked = typeof input.itemId === "string" ? input.itemId.trim() : "";
    if (typed && picked) return { status: 400, body: { error: "Enter the secret or pick a saved one, not both." } };
    let value = typed;
    if (picked) {
      value = deps.savedValue({ itemId: picked, botId, threadId })?.trim() ?? "";
      if (!value) return { status: 404, body: { error: "no such saved credential" } };
    } else if (!value) {
      return { status: 400, body: { error: `Enter the secret: up to ${SECRET_VALUE_MAX_BYTES} bytes.` } };
    }
    if (Buffer.byteLength(value) > SECRET_VALUE_MAX_BYTES) {
      return { status: 400, body: { error: `Enter the secret: up to ${SECRET_VALUE_MAX_BYTES} bytes.` } };
    }
    try {
      deps.keepInVault({ botId, threadId, label: secret.label, value });
      deps.keepCardSecret({ botId, threadId, messageId: message.id, secret, value });
    } catch (error) {
      deps.warn(`secret card: could not keep a secret: ${error instanceof Error ? error.message : String(error)}`);
      return { status: 500, body: { error: "The secret could not be kept safely. Nothing was saved." } };
    }
    if (!deps.resumeSecretCard(botId, threadId, message.id, "provided")) return { status: 409, body: { error: "this credential request is no longer available" } };
    return { status: 200, body: deps.currentSecretState(botId, threadId, message.id) ?? { provided: true, resumed: false } };
  };
}