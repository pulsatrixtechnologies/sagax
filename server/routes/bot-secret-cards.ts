import { PASS, type RouteHandler } from "./table.ts";
import { z } from "zod";
import type { AppConfig } from "../config.ts";
import type { Message } from "../store.ts";
import { PHONE_SECRET_PROTOCOL_VERSION, type PhoneSecretContext } from "../phone/phone-secret.ts";
import {
  credentialIsConfigured,
  credentialResumeOutcome,
  CUSTOM_SECRET_TARGET,
  isCredentialTargetId,
  PRODUCT_KEY_TARGET,
} from "../../shared/credential-request.ts";
import { VAULT_LOGIN_TARGET } from "../../shared/credential-vault.ts";
import { SECRET_VALUE_MAX_BYTES } from "../secret-vault.ts";
import { isCustomSecret } from "../host/custom-secrets.ts";
import { PRODUCT_KEY_VALUE_MAX_BYTES } from "../../shared/person-products.ts";
import { sessionPrincipal, type RequestAuth } from "../auth/request-auth.ts";

const phoneSecretEnvelopeSchema = z.object({
  version: z.literal(PHONE_SECRET_PROTOCOL_VERSION),
  threadId: z.string().regex(/^[\w-]{1,128}$/),
  keyId: z.string().regex(/^[A-Za-z0-9_-]{22}$/),
  deviceId: z.string().regex(/^[\w-]{1,128}$/),
  target: z.string().regex(/^[A-Za-z][A-Za-z0-9]{0,63}$/),
  requestKey: z.string().regex(/^[\w-]{1,128}$/),
  encapsulatedKey: z.string().regex(/^[A-Za-z0-9_-]{87}$/),
  ciphertext: z.string().regex(/^[A-Za-z0-9_-]{23,5483}$/)
}).strict();

function secretSaved(cfg: AppConfig, secret: NonNullable<Message["secret"]>): boolean {
  if (isCustomSecret(secret)) return secret.savedAt !== undefined;
  if (secret.target === PRODUCT_KEY_TARGET) return secret.result?.ok === true;
  if (!isCredentialTargetId(secret.target)) return false;
  return credentialIsConfigured(cfg, secret.target);
}

export interface BotSecretCardRouteDeps {
  getConfig: () => AppConfig;
  /** `saveCustom` keeps a secret the bot named itself, as the person answering. */
  provideSecretFromPhone: (
    context: PhoneSecretContext,
    deviceId: string,
    saveCustom?: (input: { value: string; phoneOperationId: string }) => Promise<{ status: number; body: Record<string, unknown> }>,
  ) => Promise<{ provided: boolean; resumed: boolean }>;
  secretMessage: (botId: string, threadId: string, messageId: string) => Message | null;
  phoneSecretSubmissions: { has(key: string): boolean };
  phoneSecretSubmissionKey: (threadId: string, messageId: string, requestKey: string) => string;
  resumeSecretCard: (botId: string, threadId: string, messageId: string, outcome: "provided" | "dismissed") => boolean;
  currentSecretState: (botId: string, threadId: string, messageId: string) => { provided: boolean; resumed: boolean } | null;
  /** Keep a custom secret behind the card and resume the turn. The card's
   * answer carries a typed value or the id of a saved vault item, never both.
   * `auth` is the person answering, whose vault the save writes to. */
  saveCustomSecret?: (auth: RequestAuth, botId: string, threadId: string, messageId: string, input: { value?: unknown; itemId?: string; phoneOperationId?: string }) => { status: number; body: Record<string, unknown> } | Promise<{ status: number; body: Record<string, unknown> }>;
  /** #4185: a product key card's values, sent to Perspicax as the person the
   * card was raised for, then tested; never kept here. */
  saveProductKey?: (auth: RequestAuth, botId: string, threadId: string, messageId: string, values: unknown) => Promise<{ status: number; body: Record<string, unknown> }>;
  /** #4471: whether this caller may answer a card of that conversation (it
   * is theirs to write in). These routes are a person's own (client scope);
   * another person's card reads as one that does not exist. Absent: yes. */
  mayAnswer?: (auth: RequestAuth, botId: string, threadId: string) => boolean;
}

const NO_CARD = { error: "no such credential request" };

export function createBotSecretCardRoutes(deps: BotSecretCardRouteDeps): RouteHandler {
  return async ({ req, res, path, method, auth, json, readBody }) => {
    const { getConfig, provideSecretFromPhone, secretMessage, phoneSecretSubmissions, phoneSecretSubmissionKey, resumeSecretCard, currentSecretState } = deps;

    // A custom secret typed in the app: JSON only, value never echoed.
    let m = path.match(/^\/api\/bots\/([\w-]+)\/secret-cards\/([\w-]+)\/save$/);
    if (m && method === "POST") {
      const mediaType = String(req.headers["content-type"] ?? "").split(";", 1)[0]!.trim().toLowerCase();
      if (mediaType !== "application/json") {
        json(res, 415, { error: "content-type must be application/json" });
        return;
      }
      if (!deps.saveCustomSecret) {
        json(res, 501, { error: "custom secrets are unavailable on this server" });
        return;
      }
      const raw = await readBody(req, SECRET_VALUE_MAX_BYTES * 4);
      const fields = raw && typeof raw === "object" && !Array.isArray(raw) ? raw as Record<string, unknown> : {};
      const threadId = String(fields.threadId ?? "");
      if (deps.mayAnswer && !deps.mayAnswer(auth, m[1]!, threadId)) {
        json(res, 404, NO_CARD);
        return;
      }
      const result = await deps.saveCustomSecret(auth, m[1]!, threadId, m[2]!, { value: fields.value, itemId: typeof fields.itemId === "string" ? fields.itemId : undefined });
      json(res, result.status, result.body);
      return;
    }

    // #4185: a product key typed on its card: JSON only, values never echoed,
    // stored or logged; the answer is `no-store`.
    m = path.match(/^\/api\/bots\/([\w-]+)\/secret-cards\/([\w-]+)\/product-key$/);
    if (m && method === "POST") {
      res.setHeader("cache-control", "no-store");
      const mediaType = String(req.headers["content-type"] ?? "").split(";", 1)[0]!.trim().toLowerCase();
      if (mediaType !== "application/json") {
        json(res, 415, { error: "content-type must be application/json" });
        return;
      }
      if (!deps.saveProductKey) {
        json(res, 404, { error: "product keys are unavailable on this server" });
        return;
      }
      let raw: unknown;
      try {
        raw = await readBody(req, PRODUCT_KEY_VALUE_MAX_BYTES * 2);
      } catch {
        json(res, 413, { error: "This key is too large." });
        return;
      }
      const fields = raw && typeof raw === "object" && !Array.isArray(raw) ? raw as Record<string, unknown> : {};
      const result = await deps.saveProductKey(auth, m[1]!, String(fields.threadId ?? ""), m[2]!, fields.values);
      json(res, result.status, result.body);
      return;
    }

    // Phone credential entry arrives as an HPKE envelope bound to the exact
    // paired device, bot, task, card and allowlisted target. The companion
    // authenticates the bearer and supplies the device id; only the embedded
    // Electron server has the private key needed to open the envelope.
    m = path.match(/^\/api\/bots\/([\w-]+)\/secret-cards\/([\w-]+)\/provide$/);
    if (m && method === "POST") {
      if (req.headers["x-openmausbot-companion"] !== "1") {
        json(res, 403, { error: "Secure phone entry must come from a paired phone", code: "phone_required" });
        return;
      }
      const rawDeviceId = req.headers["x-openmausbot-companion-device"];
      const authenticatedDeviceId = Array.isArray(rawDeviceId) ? "" : String(rawDeviceId ?? "");
      if (!/^[\w-]{1,128}$/.test(authenticatedDeviceId)) {
        json(res, 401, { error: "This paired phone could not be verified" });
        return;
      }
      if (!String(req.headers["content-type"] ?? "").toLowerCase().startsWith("application/json")) {
        json(res, 415, { error: "content-type must be application/json" });
        return;
      }
      const parsed = phoneSecretEnvelopeSchema.safeParse(await readBody(req, 16_384));
      // A provider key of Settings, or a secret the bot named itself. A vault
      // login and a product key are answered on their own routes.
      if (!parsed.success || !(isCredentialTargetId(parsed.data.target) || parsed.data.target === CUSTOM_SECRET_TARGET)) {
        json(res, 400, { error: "The encrypted credential request is invalid" });
        return;
      }
      if (deps.mayAnswer && !deps.mayAnswer(auth, m[1]!, parsed.data.threadId)) {
        json(res, 404, NO_CARD);
        return;
      }
      const [, botId, messageId] = m as unknown as [string, string, string];
      const threadId = parsed.data.threadId;
      const saveCustomSecret = deps.saveCustomSecret;
      const state = await provideSecretFromPhone(
        { ...parsed.data, botId, messageId },
        authenticatedDeviceId,
        saveCustomSecret && (async (input) => saveCustomSecret(auth, botId, threadId, messageId, input)),
      );
      json(res, 200, state);
      return;
    }

    // Desktop credential cards never send the credential through this route.
    // Electron saves it through the OS-backed store first; these actions only
    // verify configured state, update card metadata, and resume the turn.
    m = path.match(/^\/api\/bots\/([\w-]+)\/secret-cards\/([\w-]+)\/(provided|resume|dismiss)$/);
    if (m && method === "POST") {
      const body = await readBody(req);
      const threadId = String(body.threadId ?? "");
      const message = secretMessage(m[1], threadId, m[2]);
      const recipient = message?.secret?.product?.for?.trim().toLowerCase();
      if (!message?.secret || (recipient && sessionPrincipal(auth) !== recipient) || (deps.mayAnswer && !deps.mayAnswer(auth, m[1], threadId))) {
        json(res, 404, NO_CARD);
        return;
      }
      // A vault login card is answered on its own routes (server/routes/credential-vault.ts).
      if (message.secret.target === VAULT_LOGIN_TARGET) {
        json(res, 409, { error: "answer this login request on its card" });
        return;
      }
      if (phoneSecretSubmissions.has(
        phoneSecretSubmissionKey(threadId, message.id, message.secret.requestKey),
      )) {
        json(res, 409, { error: "this credential is currently being saved from a phone" });
        return;
      }
      if (m[3] === "provided") {
        if (message.secret.dismissed) {
          json(res, 409, { error: "this credential request was dismissed" });
          return;
        }
        if (message.secret.superseded) {
          json(res, 409, { error: "this credential request was superseded by a newer one" });
          return;
        }
        if (!secretSaved(getConfig(), message.secret)) {
          json(res, 409, { error: `${message.secret.label} was not saved yet` });
          return;
        }
        if (!resumeSecretCard(m[1], threadId, message.id, "provided")) {
          json(res, 409, { error: "this credential request is no longer available" });
          return;
        }
        const state = currentSecretState(m[1], threadId, message.id);
        if (!state) {
          json(res, 409, { error: "this credential request is no longer available" });
          return;
        }
        json(res, 200, state);
        return;
      }
      if (m[3] === "resume") {
        if (message.secret.superseded) {
          json(res, 409, { error: "this credential request was superseded by a newer one" });
          return;
        }
        const outcome = credentialResumeOutcome(message.secret);
        if (!outcome) {
          json(res, 409, { error: "this credential request is not ready to resume" });
          return;
        }
        if (outcome === "provided" && !secretSaved(getConfig(), message.secret)) {
          json(res, 409, { error: `${message.secret.label} is no longer configured` });
          return;
        }
        if (!resumeSecretCard(m[1], threadId, message.id, outcome)) {
          json(res, 409, { error: "this credential request is no longer available" });
          return;
        }
        const state = currentSecretState(m[1], threadId, message.id);
        if (!state) {
          json(res, 409, { error: "this credential request is no longer available" });
          return;
        }
        json(res, 200, { resumed: state.resumed });
        return;
      }
      if (message.secret.superseded) {
        json(res, 409, { error: "this credential request was superseded by a newer one" });
        return;
      }
      if (!message.secret.provided && !resumeSecretCard(m[1], threadId, message.id, "dismissed")) {
        json(res, 409, { error: "this credential request is no longer available" });
        return;
      }
      const state = currentSecretState(m[1], threadId, message.id);
      if (!state) {
        json(res, 409, { error: "this credential request is no longer available" });
        return;
      }
      json(res, 200, { dismissed: true, resumed: state.resumed });
      return;
    }
    return PASS;
  };
}
