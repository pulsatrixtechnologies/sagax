// request_login (server/drivers/agents-call.ts): a bot asks to use a login
// from the vault of the person its turn acts for.
//
//   POST /api/internal/credentials/request { domain?, name?, reason? }
//     200 { granted: [{ handle, name, domains, fields }] }  already allowed
//     201 { messageId }                                     a card was posted
//
//   POST /api/internal/credentials/secret { name, delivery? }
//     200 { secretRef } | { file }                          a secret the person
//     200 { text, isError: true }                           already saved under
//                                                            that name for this
//                                                            bot (D-20261216-006);
//                                                            a 1Password item
//                                                            comes back as a
//                                                            secretRef only
//                                                            (D-20261215-014)
//
//   POST /api/internal/credentials/http { handle, method?, url, headers?, body? }
//     200 { text, isError? }   vault_http_request (2026-10-26): the server
//     adds the API key to the request (server/vault/credential-http.ts)
//
// The answer names handles, sites and which fields exist, never a value. A
// card is the person's to answer (server/routes/credential-vault.ts).
import { randomBytes } from "node:crypto";
import { SECRET_DELIVERIES, type SecretDelivery } from "../../shared/credential-request.ts";
import { botVaultPrincipal, normalizeVaultDomain, vaultHandle, type VaultItemListing } from "../../shared/credential-vault.ts";
import type { SecretRequestCardData } from "../../shared/wire.ts";
import type { SavedSecret } from "../secret-vault.ts";
import { outcomeText, sendWithInjectedKey, type CredentialHttpOptions } from "../vault/credential-http.ts";
import type { CredentialVault, OnePasswordFieldReader } from "../vault/credential-vault.ts";
import type { InternalRouteHandler } from "./internal-route.ts";
import { PASS } from "./table.ts";
import { vaultRequestCard } from "./credential-vault.ts";

export interface CredentialVaultInternalDeps {
  vault: CredentialVault;
  /** Whose vault this turn reads (its speaker, or a routine's owner); null
   * when the turn speaks for nobody it could ask. */
  principalForThread(threadId: string): string | null;
  /** The bot's display name, when the conversation is the bot's own. */
  botName(botId: string, threadId: string): string | null;
  postCard(botId: string, threadId: string, secret: SecretRequestCardData): string;
  /** Who answers a card for the bot's shared logins (its owner); null: the speaker. */
  botOwner?(botId: string): string | null;
  /** A new card replaces the open one: a person's own sign-in begun from it
   * ends (server/browser/browser-runtime.ts endPersonSignIn). */
  endPersonSignIn?(botId: string, threadId: string): Promise<void>;
  /** vault_http_request: the resolver and address checks (tests inject them). */
  http?: CredentialHttpOptions;
  /** /api/internal/credentials/secret: the delivery a card would have given
   * (one-use ref, or a private file in the bot's workspace) for a value the
   * vault hands back by name. Absent or null: nothing is given. */
  give?(input: { botId: string; threadId: string; key: string; label: string; value: string; delivery: SecretDelivery }): SavedSecret | null;
  /** A 1Password API key, read at use (the conversation says it waits). */
  readOnePassword?(threadId: string): OnePasswordFieldReader;
  /** One line per request sent or refused: host, method, status, never the
   * key, the path or the query. */
  audit?(detail: { botId: string; host: string; method: string; status?: number; refused?: string }): void;
}

/** The apiKey item of `owner` this bot may use in this conversation under
 * exactly that name, or null. A listing and a grant check only: the value is
 * read by the caller, and only for the item found here. */
function namedSecret(deps: CredentialVaultInternalDeps, owner: string, wanted: string, botId: string, threadId: string): { owner: string; id: string; label: string; source: "local" | "1password" } | null {
  try {
    const item = deps.vault.find(owner, { name: wanted }).find((row) => row.kind === "apiKey" && row.name.toLowerCase() === wanted
      && deps.vault.granted(owner, row.id, botId, threadId));
    return item ? { owner, id: item.id, label: item.name, source: item.source } : null;
  } catch {
    return null;
  }
}

function hostOf(url: unknown): string {
  try { return typeof url === "string" ? new URL(url).host.slice(0, 253) : ""; } catch { return ""; }
}

function fieldsOf(item: VaultItemListing): string[] {
  return [item.username ? "username" : "", item.hasPassword ? "password" : "", item.hasTotp ? "totp" : "", item.hasApiKey ? "apiKey" : ""].filter(Boolean);
}

export function createCredentialVaultInternalRoutes(deps: CredentialVaultInternalDeps): InternalRouteHandler {
  return async ({ res, path, method, json, capability, readBody }) => {
    if (path === "/api/internal/credentials/http") {
      if (method !== "POST") return json(res, 405, { error: "POST only" });
      const body = await readBody();
      if (deps.botName(capability.botId, capability.threadId) === null) return json(res, 403, { error: "source conversation does not belong to sender" });
      const principalId = deps.principalForThread(capability.threadId);
      if (!principalId) return json(res, 403, { error: "This turn does not act for a person whose vault could answer." });
      const requestMethod = typeof body.method === "string" ? body.method.toUpperCase().slice(0, 10) : "GET";
      const host = hostOf(body.url);
      const req = { handle: body.handle, botId: capability.botId, threadId: capability.threadId, url: typeof body.url === "string" ? body.url : "" };
      const reader = deps.readOnePassword?.(capability.threadId);
      let resolved = await deps.vault.resolveForRequest(botVaultPrincipal(capability.botId), req, reader);
      if (!resolved.ok && (resolved.code === "unknown_item" || resolved.code === "unavailable")) {
        resolved = await deps.vault.resolveForRequest(principalId, req, reader);
      }
      if (!resolved.ok) {
        deps.audit?.({ botId: capability.botId, host, method: requestMethod, refused: resolved.code });
        return json(res, 200, { text: resolved.message, isError: true });
      }
      const outcome = await sendWithInjectedKey({
        value: resolved.value,
        injection: resolved.injection,
        ...(resolved.username ? { username: resolved.username } : {}),
        domains: resolved.domains,
      }, { method: body.method, url: body.url, headers: body.headers, body: body.body }, deps.http);
      deps.audit?.({ botId: capability.botId, host, method: requestMethod, ...(outcome.ok ? { status: outcome.status } : { refused: outcome.code }) });
      return json(res, 200, outcomeText(outcome, resolved.label));
    }
    if (path === "/api/internal/credentials/secret") {
      if (method !== "POST") return json(res, 405, { error: "POST only" });
      const body = await readBody();
      if (deps.botName(capability.botId, capability.threadId) === null) return json(res, 403, { error: "source conversation does not belong to sender" });
      const principalId = deps.principalForThread(capability.threadId);
      if (!principalId) return json(res, 403, { error: "This turn does not act for a person whose vault could answer." });
      const name = typeof body.name === "string" ? body.name.trim().slice(0, 120) : "";
      const delivery = body.delivery === undefined ? "ref" : SECRET_DELIVERIES.includes(body.delivery as SecretDelivery) ? (body.delivery as SecretDelivery) : null;
      if (!name) return json(res, 400, { error: "send the secret's name" });
      if (!delivery) return json(res, 400, { error: "send delivery: ref for Sagax's own tools such as add_mcp_server, or file for your own commands." });
      // A name this bot holds no grant on is answered like an unknown one: the
      // bot is sent to request_credential, and never told what the vault holds.
      const notGiven = () => ({ text: `Sagax holds no secret named "${name}" for you in this conversation. Ask the person with request_credential under that name and they can save it for you.`, isError: true });
      const wanted = name.toLowerCase();
      // The turn person's vault first, then the team's (plan section 2A): a
      // team item of the same name never replaces the secret the person typed.
      let found: { owner: string; id: string; label: string; source: "local" | "1password" } | null = null;
      for (const owner of [principalId, botVaultPrincipal(capability.botId)]) {
        found = namedSecret(deps, owner, wanted, capability.botId, capability.threadId);
        if (found) break;
      }
      // 2026-12-17 (D-20261215-014): a 1Password item travels as a one-use
      // ref only; a file delivery would leave its value in the bot's
      // workspace, so it is answered like an unknown name. Without the reader
      // this computer has no 1Password, same answer.
      if (found && delivery === "file" && found.source === "1password") return json(res, 200, notGiven());
      let value: string | null = null;
      if (found && deps.give) {
        const read = await deps.vault.grantedSecretValue(found.owner, found.id, capability.botId, capability.threadId, deps.readOnePassword?.(capability.threadId));
        if (read.ok) value = read.value;
      }
      if (!found || !value || !deps.give) return json(res, 200, notGiven());
      // The key is the server's alone: a card id from the body would let one
      // bot reach another bot's save (byCard is one map for every conversation).
      const key = `given-${randomBytes(6).toString("hex")}`;
      let saved: SavedSecret | null = null;
      try { saved = deps.give({ botId: capability.botId, threadId: capability.threadId, key, label: found.label, value, delivery }); } catch { saved = null; }
      if (!saved) return json(res, 200, notGiven());
      return json(res, 200, "file" in saved ? { file: saved.file } : { secretRef: saved.ref });
    }
    if (path !== "/api/internal/credentials/request") return PASS;
    if (method !== "POST") return json(res, 405, { error: "POST only" });
    const body = await readBody();
    const rawDomain = typeof body.domain === "string" ? body.domain.trim() : "";
    const domain = rawDomain ? normalizeVaultDomain(rawDomain) : null;
    if (rawDomain && !domain) return json(res, 400, { error: "domain must be a site name such as example.com" });
    const name = typeof body.name === "string" ? body.name.trim().slice(0, 120) : "";
    const reason = typeof body.reason === "string" ? body.reason.trim().slice(0, 240) : "";
    if (!domain && !name) return json(res, 400, { error: "send the site (domain) or the login's name" });
    const botName = deps.botName(capability.botId, capability.threadId);
    if (botName === null) return json(res, 403, { error: "source conversation does not belong to sender" });
    const principalId = deps.principalForThread(capability.threadId);
    if (!principalId) return json(res, 403, { error: "This turn does not act for a person whose vault could answer." });
    let granted: VaultItemListing[] = [];
    const query = { ...(domain ? { domain } : {}), ...(name ? { name } : {}) };
    const usable = (owner: string, item: VaultItemListing) =>
      (item.kind === "login" || item.kind === "apiKey") && deps.vault.granted(owner, item.id, capability.botId, capability.threadId);
    try {
      // Team bot shared vault first, then the person's own.
      const teamPrincipal = botVaultPrincipal(capability.botId);
      granted = deps.vault.find(teamPrincipal, query).filter((item) => usable(teamPrincipal, item));
      if (!granted.length) {
        granted = deps.vault.find(principalId, query).filter((item) => usable(principalId, item));
      }
    } catch {
      // A vault that cannot be opened now still lets the person answer a card.
    }
    if (granted.length) {
      return json(res, 200, { granted: granted.slice(0, 5).map((item) => ({ handle: vaultHandle(item.id), name: item.name, domains: item.domains, fields: fieldsOf(item), ...(item.kind === "apiKey" && item.injection ? { sentBySagax: true } : {}) })) });
    }
    // The bot's shared logins for this site need the owner's card first.
    let teamItems: Array<{ id: string; name: string; domains: string[] }> = [];
    try {
      teamItems = deps.vault.find(botVaultPrincipal(capability.botId), query)
        .filter((item) => item.kind === "login" || item.kind === "apiKey")
        .slice(0, 5).map((item) => ({ id: item.id, name: item.name, domains: item.domains }));
    } catch {}
    const messageId = deps.postCard(capability.botId, capability.threadId, vaultRequestCard({
      principalId: teamItems.length ? (deps.botOwner?.(capability.botId) ?? principalId) : principalId, botName,
      ...(teamItems.length ? { teamItems } : {}), ...(name ? { name } : {}), ...(domain ? { domain } : {}), ...(reason ? { reason } : {}),
    }));
    await deps.endPersonSignIn?.(capability.botId, capability.threadId);
    return json(res, 201, { messageId });
  };
}
