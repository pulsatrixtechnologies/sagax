import { holdsCredential } from "../../shared/redact.ts";
import { GITHUB_TOKEN_VARIABLES } from "../github/github-mcp-token.ts";
import { isSecretName } from "../redact.ts";
import type { CredentialVault } from "../vault/credential-vault.ts";
import type { McpKeyScope } from "../vault/mcp-key-index.ts";
import { isVaultKeyPointer, vaultKeyId, VAULT_KEY_PREFIX } from "./mcp-vault-keys.ts";

const githubReferences = new Set(GITHUB_TOKEN_VARIABLES.flatMap(variable => ["${" + variable + "}", "Bearer ${" + variable + "}"]));
type Writer = Pick<CredentialVault, "create"> & Partial<Pick<CredentialVault, "removeMcpKey" | "mcpKeyIds">>;

/** What goes to the vault: a token, an OAuth client secret, and a variable or
 * header the product already treats as a credential, by its name
 * (server/redact.ts isSecretName: Authorization, x-api-key, *_TOKEN, ...) or
 * by its value's shape (shared/redact.ts holdsCredential). An ordinary
 * variable or header stays in the configuration. */
export function isMcpSecretField(group: string, field: string, value: string): boolean {
  if (group === "token" || group === "oauth") return true;
  return isSecretName(field) || holdsCredential(value);
}

/** Moves the secret fields of `servers` to the vault of `principal` and
 * returns the configuration with their pointers. Unknown server properties
 * and untouched records stay as they are, disabled servers included. When a
 * save fails, the items this call created are removed and nothing changes.
 * `scope` says whose configuration holds the pointers (the shared list or a
 * person's own servers): one vault can hold both on a personal installation. */
export function storeMcpKeys<T extends Record<string, unknown>>(servers: T, vault: Writer, principal: string | null, only?: (name: string) => boolean, scope: McpKeyScope = "shared"): T {
  const changed: Record<string, unknown> = {};
  const created: string[] = [];
  try {
    for (const [name, raw] of Object.entries(servers)) {
      if (only && !only(name)) continue;
      if (!raw || typeof raw !== "object" || Array.isArray(raw)) continue;
      const server = raw as Record<string, unknown>;
      const patch: Record<string, unknown> = {};
      for (const group of ["env", "headers", "token", "oauth"]) {
        const values = group === "token" ? { token: server.token } : server[group];
        if (!values || typeof values !== "object" || Array.isArray(values)) continue;
        for (const [field, value] of Object.entries(values)) {
          if (group === "oauth" && field !== "clientSecret") continue;
          if (typeof value !== "string" || !value || isVaultKeyPointer(value)) continue;
          if (githubReferences.has(value) || !isMcpSecretField(group, field, value)) continue;
          const pointer = storeKey(vault, principal, name, field, value, scope);
          created.push(pointer);
          if (group === "token") patch.token = pointer;
          else patch[group] = { ...((patch[group] ?? values) as object), [field]: pointer };
        }
      }
      if (Object.keys(patch).length) changed[name] = { ...server, ...patch };
    }
  } catch (error) {
    forgetMcpKeys(vault, principal, created);
    throw error;
  }
  return Object.keys(changed).length ? { ...servers, ...changed } : servers;
}

function storeKey(vault: Writer, principal: string | null, server: string, field: string, apiKey: string, scope: McpKeyScope): string {
  if (!principal) throw new Error("No person is available to save the MCP key in the vault.");
  try {
    const name = `MCP · ${server} · ${field}`.slice(0, 120);
    return VAULT_KEY_PREFIX + vault.create(principal, { kind: "apiKey", name, apiKey }, { preserveKeyWhitespace: true, mcpKey: scope }).id;
  } catch {
    throw new Error("The MCP key could not be saved in the credential vault.");
  }
}

/** Every vault pointer anywhere in a saved configuration. */
export function mcpKeyPointers(value: unknown, into = new Set<string>()): Set<string> {
  if (typeof value === "string") {
    if (isVaultKeyPointer(value)) into.add(value);
  } else if (value && typeof value === "object") {
    for (const child of Object.values(value)) mcpKeyPointers(child, into);
  }
  return into;
}

/** Removes the items behind `pointers`, and only those a server save created
 * (CredentialVault.removeMcpKey): one a person made is never touched. */
export function forgetMcpKeys(vault: Writer, principal: string | null, pointers: Iterable<string>): void {
  if (!principal || !vault.removeMcpKey) return;
  for (const pointer of pointers) {
    const id = vaultKeyId(pointer);
    try {
      if (id) vault.removeMcpKey(principal, id);
    } catch {
      // the vault cannot be written now: the item stays, the configuration is right either way
    }
  }
}

/** After a save: the pointers that left `before` and that nothing in `after`
 * still uses lose their item, when a server save created it. */
export function forgetUnusedMcpKeys(vault: Writer, principal: string | null, before: unknown, after: unknown): void {
  const kept = mcpKeyPointers(after);
  forgetMcpKeys(vault, principal, [...mcpKeyPointers(before)].filter((pointer) => !kept.has(pointer)));
}

/** At a start (the shared list) or at the first read (a person's own
 * servers): an item a server save created that no pointer of `configuration`
 * names is removed. This is the second try of a removal that failed earlier,
 * so a refused write leaves no item behind for good. The caller passes the
 * whole configuration of `scope`, read without error. */
export function forgetOrphanMcpKeys(vault: Writer, principal: string | null, scope: McpKeyScope, configuration: unknown): void {
  if (!principal || !vault.mcpKeyIds) return;
  let marked: string[];
  try {
    marked = vault.mcpKeyIds(principal, scope);
  } catch {
    return;
  }
  const used = mcpKeyPointers(configuration);
  forgetMcpKeys(vault, principal, marked.map((id) => VAULT_KEY_PREFIX + id).filter((pointer) => !used.has(pointer)));
}
