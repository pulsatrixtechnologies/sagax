import type { McpServerSpec } from "../contracts.ts";

// #8623: an MCP server key lives only in the vault; the config holds a
// pointer. A stdio env value or a remote header value written as
// "vault:<item id>" is a pointer to the installation's credential vault
// (server/vault/credential-vault.ts, LOCAL_VAULT_PRINCIPAL): the key itself
// is read from the vault when the server starts or is called, never stored
// in config.json, and deleting the vault item turns the key off with one
// message (the server still mounts, without that value).

/** A vault item id: 12 random bytes, hex (CredentialVault newItemId). */
const VAULT_ITEM_ID = /^[0-9a-f]{24}$/u;
export const VAULT_KEY_PREFIX = "vault:";

/** True when the value is a well-formed pointer to a vault item. */
export function isVaultKeyPointer(value: string): boolean {
  return value.startsWith(VAULT_KEY_PREFIX) && VAULT_ITEM_ID.test(value.slice(VAULT_KEY_PREFIX.length));
}

/** A value that starts like a pointer but is not one: refuse it at parse
 * time, so a typo never reaches a spawn as a bogus key. */
export function vaultKeyPointerError(value: string): string | null {
  if (!value.startsWith(VAULT_KEY_PREFIX) || isVaultKeyPointer(value)) return null;
  return "A vault key is written vault: followed by the 24-character id of a credential saved in Settings > Credentials (its API key field).";
}

/** The vault item id a pointer names, or null when it is not one. */
export function vaultKeyId(value: string): string | null {
  return isVaultKeyPointer(value) ? value.slice(VAULT_KEY_PREFIX.length) : null;
}

/** True when an env or header record holds at least one pointer. */
export function hasVaultKeyPointer(values: Record<string, string> | undefined): boolean {
  return Object.values(values ?? {}).some((value) => value.startsWith(VAULT_KEY_PREFIX));
}

export interface VaultKeyValues {
  values: Record<string, string>;
  /** Names of the entries whose pointer no longer resolves. */
  missing: string[];
}

/** Replace every pointer value with the key read from the vault now (the
 * server start or the call), keeping plain values as they are. A pointer
 * that no longer resolves (the credential was deleted) drops its entry and
 * is listed in `missing` for the one message. */
export function resolveVaultKeyValues(
  values: Record<string, string> | undefined,
  read: ((itemId: string) => string | null) | undefined,
): VaultKeyValues {
  const out: Record<string, string> = {};
  const missing: string[] = [];
  for (const [name, value] of Object.entries(values ?? {})) {
    const itemId = vaultKeyId(value);
    if (itemId === null) {
      out[name] = value;
      continue;
    }
    const key = read?.(itemId);
    if (key) out[name] = key;
    else missing.push(name);
  }
  return { values: out, missing };
}

// One message per server and field, for the life of the process: the turn
// loop reads the config often, and a deleted credential says so once.
const reportedKeyOff = new Set<string>();

/** The single line a deleted vault credential leaves: the key is off. */
export function vaultKeyOffMessage(server: string, field: string): string {
  return `mcpServers.${JSON.stringify(server)} key ${JSON.stringify(field)} is off — the vault credential it pointed to was deleted. Add the key again in Connections > MCP servers.`;
}

/** Say a key went off once: the same server and field never warn twice. */
export function warnVaultKeyOff(server: string, field: string): void {
  const key = `${server}: ${field}`;
  if (reportedKeyOff.has(key)) return;
  reportedKeyOff.add(key);
  console.warn(vaultKeyOffMessage(server, field));
}

/** #8623: reads a vault credential's API key by item id, null when the
 * item is gone or holds no key. Custom servers point at it ("vault:<id>"). */
export interface VaultKeyReader {
  read(itemId: string): string | null;
}

/** Resolve a temporary copy for a mount or probe. Keep pointers in storage. */
export function resolveMcpServerKeys<T extends McpServerSpec>(
  name: string,
  server: T,
  read: VaultKeyReader["read"] | undefined,
): T {
  const values = "headers" in server ? server.headers : server.env;
  if (!hasVaultKeyPointer(values)) return server;
  const resolved = resolveVaultKeyValues(values, read);
  for (const missing of resolved.missing) warnVaultKeyOff(name, missing);
  return "headers" in server
    ? { ...server, headers: resolved.values }
    : { ...server, env: resolved.values };
}
