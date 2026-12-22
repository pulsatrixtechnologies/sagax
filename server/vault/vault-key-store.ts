import type { McpKeyScope } from "./mcp-key-index.ts";

/** The credential vault surface the MCP key sealing reads and writes (#9282).
 * A leaf type: person-connections and the mcp/ modules import this instead of
 * the vault class, which imports people/person-connections.ts back and would
 * cycle (the same pattern as vault/vault-key-source.ts). */
export interface VaultKeyStore {
  create(principalId: string, input: { kind: "apiKey"; name: string; apiKey: string }, extra: { preserveKeyWhitespace?: boolean; mcpKey?: McpKeyScope }): { id: string };
  reveal(principalId: string, itemId: string, field: unknown): string;
  removeMcpKey?(principalId: string, itemId: string): boolean;
  mcpKeyIds?(principalId: string, scope: McpKeyScope): string[];
}
