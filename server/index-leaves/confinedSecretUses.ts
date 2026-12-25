/** The three uses of a saved secret outside the secret routes: the command
 * variables, the browser's fills and purchases, and the reference
 * add_mcp_server spends. Each asks the same verdict as the five secret
 * routes (botmailConfined.secrets, server/index-leaves/botmailConfined.ts)
 * for the calling turn it is given, by that turn's own identifier. A caller
 * that names no turn is answered as a confined turn is: the turn under way
 * on the conversation is never taken for the caller. */
import { BOTMAIL_CONFINED_SECRET_REFUSED } from "../mail/bot-inbound-mail.ts";
import { ROUTINE_WITHHELD_REFUSED } from "../routines/routine-origin.ts";

export interface ConfinedSecretUsesHost {
  botmailConfined: { secrets(threadId: string, turn: string | undefined, reader?: string | null): boolean; withheld?(threadId: string): boolean };
  credentialVault: { commandVariables(principalId: string, botId: string, threadId: string): Record<string, string> };
  customSecretVault: { redeemMcpServer<T>(body: T, botId: string, threadId: string, confined?: string | null): { ok: true; value: unknown; commit(): void } | { ok: false; error: string } };
}

export function createConfinedSecretUses(getHost: () => ConfinedSecretUsesHost) {
  /** The refusal for this calling turn, or null when it reads `reader`'s secrets. */
  const refusal = (threadId: string, turn: string | undefined, reader?: string | null): string | null =>
    !getHost().botmailConfined.secrets(threadId, turn, reader) ? null
      : getHost().botmailConfined.withheld?.(threadId) ? ROUTINE_WITHHELD_REFUSED : BOTMAIL_CONFINED_SECRET_REFUSED;
  return {
    /** 2026-10-26: the API keys the person exposed to this bot's commands
     * (server/vault/credential-command-env.ts), read again for every turn
     * and command; none for a turn its trigger confines (#8327). */
    commandVariables(botId: string, threadId: string, principalId: string | null | undefined, turn: string | undefined): Record<string, string> {
      return principalId && !refusal(threadId, turn, principalId) ? getHost().credentialVault.commandVariables(principalId, botId, threadId) : {};
    },
    /** The browser's fills and purchases, for the person whose logins and cards they are. */
    fillRefusal: (threadId: string, principalId: string, turn: string | undefined): string | null => refusal(threadId, turn, principalId),
    /** The reference add_mcp_server spends. */
    redeemMcpBody: <T>(body: T, botId: string, threadId: string, turn: string | undefined) =>
      getHost().customSecretVault.redeemMcpServer(body, botId, threadId, refusal(threadId, turn)) as { ok: true; value: T; commit(): void } | { ok: false; error: string },
  };
}
