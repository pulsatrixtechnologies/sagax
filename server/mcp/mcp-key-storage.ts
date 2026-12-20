import { GITHUB_TOKEN_VARIABLES } from "../github/github-mcp-token.ts";
import type { CredentialVault } from "../vault/credential-vault.ts";
import { isVaultKeyPointer, VAULT_KEY_PREFIX } from "./mcp-vault-keys.ts";

const githubReferences = new Set(GITHUB_TOKEN_VARIABLES.flatMap(variable => ["${" + variable + "}", "Bearer ${" + variable + "}"]));
type Writer = Pick<CredentialVault, "create">;

// The registry treats every env/header value as write-only. Keep unknown
// server properties and untouched records intact, including disabled servers.
export function storeMcpKeys<T extends Record<string, unknown>>(servers: T, vault: Writer, principal: string | null): T {
  const changed: Record<string, unknown> = {};
  for (const [name, raw] of Object.entries(servers)) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) continue;
    const server = raw as Record<string, unknown>;
    const patch: Record<string, unknown> = {};
    for (const group of ["env", "headers", "token", "oauth"]) {
      const values = group === "token" ? { token: server.token } : server[group];
      if (!values || typeof values !== "object" || Array.isArray(values)) continue;
      for (const [field, value] of Object.entries(values)) {
        if (group === "oauth" && field !== "clientSecret") continue;
        if (typeof value !== "string" || !value || isVaultKeyPointer(value)) continue;
        if (githubReferences.has(value)) continue;
        if (group === "env" && field === "ELECTRON_RUN_AS_NODE" && value === "1") continue;
        const pointer = storeKey(vault, principal, name, field, value);
        if (group === "token") patch.token = pointer;
        else patch[group] = { ...((patch[group] ?? values) as object), [field]: pointer };
      }
    }
    if (Object.keys(patch).length) changed[name] = { ...server, ...patch };
  }
  return Object.keys(changed).length ? { ...servers, ...changed } : servers;
}

function storeKey(vault: Writer, principal: string | null, server: string, field: string, apiKey: string): string {
  if (!principal) throw new Error("No person is available to save the MCP key in the vault.");
  try {
    const name = `MCP · ${server} · ${field}`.slice(0, 120);
    return VAULT_KEY_PREFIX + vault.create(principal, { kind: "apiKey", name, apiKey }, { preserveKeyWhitespace: true }).id;
  } catch {
    throw new Error("The MCP key could not be saved in the credential vault.");
  }
}
