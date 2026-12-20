import type { McpServerSpec } from "../contracts.ts";
import type { CredentialVault } from "../vault/credential-vault.ts";

export const VAULT_KEY_PREFIX = "vault:";

export function isVaultKeyPointer(value: string): boolean {
  return /^vault:[0-9a-f]{24}$/u.test(value);
}

export function vaultKeyId(value: string): string | null {
  return isVaultKeyPointer(value) ? value.slice(VAULT_KEY_PREFIX.length) : null;
}

export function hasVaultKeyPointer(values: Record<string, string> | undefined): boolean {
  return Object.values(values ?? {}).some(isVaultKeyPointer);
}

const reasons = {
  missing: "the credential was not found for this person",
  unavailable: "the credential vault cannot be read",
  empty: "the API key field is empty",
  person: "no person is available for this turn",
};
type Failure = { reason: keyof typeof reasons; principal: string };
export interface VaultKeyReader {
  read(itemId: string): string | null | Failure;
}

export function readMcpKey(vault: Pick<CredentialVault, "reveal">, principal: string | null, itemId: string): ReturnType<VaultKeyReader["read"]> {
  if (!principal) return { reason: "person", principal: "" };
  try {
    return vault.reveal(principal, itemId, "apiKey") || { reason: "empty", principal };
  } catch (error) {
    const missing = (error as { code?: unknown } | null)?.code === "unknown_item";
    return { reason: missing ? "missing" : "unavailable", principal };
  }
}

/** A key of a server the installation shares. On an organization server it
 * sits in the installation's own entry, read for whoever the turn is for: the
 * caller already decided that this bot and person may use the server. A
 * pointer someone wrote by hand to an item of their own vault resolves for
 * that person alone. Elsewhere the installation is its one person. */
export function readSharedMcpKey(
  vault: Pick<CredentialVault, "reveal">,
  where: { organization: boolean; installation: string; local: string; person?: string | null },
  itemId: string,
): ReturnType<VaultKeyReader["read"]> {
  if (!where.organization) return readMcpKey(vault, where.local, itemId);
  const shared = readMcpKey(vault, where.installation, itemId);
  if (typeof shared === "string") return shared;
  if (where.person) return readMcpKey(vault, where.person, itemId);
  return shared && shared.reason !== "missing" ? shared : { reason: "person", principal: "" };
}

const reported = new Set<string>();

export function vaultKeyOffMessage(server: string, field: string, reason: Failure["reason"] = "missing"): string {
  return `mcpServers.${JSON.stringify(server)} key ${JSON.stringify(field)} is off because ${reasons[reason]}.`;
}

export function resolveVaultKeyValues(
  values: Record<string, string> | undefined,
  read: VaultKeyReader["read"] | undefined,
  server?: string,
) {
  const out: Record<string, string> = {};
  const missing: string[] = [];
  for (const [name, value] of Object.entries(values ?? {})) {
    const itemId = vaultKeyId(value);
    if (!itemId) {
      out[name] = value;
      continue;
    }
    const key = read?.(itemId);
    if (typeof key === "string" && key) {
      out[name] = key;
      continue;
    }
    missing.push(name);
    if (!read || !server) continue;
    const { principal, reason } = key && typeof key === "object" ? key : { principal: "", reason: "missing" as const };
    const tag = JSON.stringify([principal, server, name, itemId, reason]);
    if (reported.has(tag)) continue;
    reported.add(tag);
    console.warn(vaultKeyOffMessage(server, name, reason));
  }
  return { values: out, missing };
}

/** Only runtime copies receive credentials. Listings omit pointer values. */
export function resolveMcpServerKeys<T extends McpServerSpec>(name: string, server: T, read: VaultKeyReader["read"] | undefined): T {
  if ("oauth" in server && server.oauth && typeof server.oauth === "object" && "clientSecret" in server.oauth) {
    const secret = server.oauth.clientSecret;
    if (typeof secret === "string" && isVaultKeyPointer(secret)) {
      const { clientSecret } = resolveVaultKeyValues({ clientSecret: secret }, read, name).values;
      server = { ...server, oauth: { ...server.oauth, clientSecret } };
    }
  }
  const values = "headers" in server ? server.headers : server.env;
  if (!hasVaultKeyPointer(values)) return server;
  const resolved = resolveVaultKeyValues(values, read, name);
  return "headers" in server ? { ...server, headers: resolved.values } : { ...server, env: resolved.values };
}
