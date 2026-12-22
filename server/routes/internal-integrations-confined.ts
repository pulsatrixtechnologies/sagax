// What a confined turn installs (add_mcp_server) reaches no bot before the person's yes on a card
// (server/approvals/confined-writes.ts): a described service is not installed until then; a server added by its
// address or its command is saved switched off, on with their yes, and gone with their refusal.
import type { ConfinedWrites } from "../approvals/confined-writes.ts";

/** What installing needs of the server (part of InternalIntegrationsDeps). */
export interface ConfinedInstallDeps {
  /** `check`: only whether it could be installed, with the service it describes. */
  installService?(person: string | null, name: string, spec: string, check?: true): { text: string; service?: { address: string; operations: string[] } } | { error: string };
  /** What a confined turn installs waits for the person's yes. */
  confinedWrites: Pick<ConfinedWrites, "carries" | "waits" | "ask">;
  removePersonalMcpServer(principalId: string, name: string): void;
  setPersonalMcpEnabled(principalId: string, name: string, enabled: boolean): void;
  /** Acquire the shared MCP config lock. false means another writer holds it. */
  tryBeginMcpConfigUpdate(): boolean;
  endMcpConfigUpdate(): void;
  mcpServers(): Record<string, unknown>;
  persistMcpServers(next: Record<string, unknown>): void;
  healthChanged?(name: string): void;
  /** A person's own server (Settings > Connections) on an organization server, as stored. */
  personalMcpServer?(principalId: string, name: string): { url?: unknown; command?: unknown; enabled?: unknown } | undefined;
}

interface Saved { person: string | null; name: string; target: string }
type Server = { url?: unknown; command?: unknown; args?: unknown; enabled?: unknown };

const targetOf = (server: Server): string => typeof server.url === "string" ? server.url : [server.command, ...(Array.isArray(server.args) ? server.args : [])].join(" ");
const GONE = "This server is no longer the one that was added: nothing was changed.";

export function createConfinedInstalls(deps: ConfinedInstallDeps) {
  const waits = deps.confinedWrites;
  waits.carries("service", {
    yes: (payload) => {
      const { person, name, spec } = payload as { person: string | null; name: string; spec: string };
      const result = deps.installService?.(person, name, spec) ?? { error: "No personal account for this connection." };
      return "error" in result ? { ok: false, status: 409, error: result.error } : { ok: true };
    },
  });
  /** The server as it is saved now, while it is still the one the card shows. */
  const saved = ({ person, name, target }: Saved): Server | null => {
    const server = (person === null ? deps.mcpServers()[name] : deps.personalMcpServer?.(person, name)) as Server | undefined;
    return server && targetOf(server) === target ? server : null;
  };
  /** One writer of the shared list at a time, as its other routes. */
  const shared = (change: (servers: Record<string, unknown>) => Record<string, unknown>, name: string): { ok: true } | { ok: false; status: number; error: string } => {
    if (!deps.tryBeginMcpConfigUpdate()) return { ok: false, status: 409, error: "MCP servers are already being updated." };
    try { deps.persistMcpServers(change(deps.mcpServers())); } finally { deps.endMcpConfigUpdate(); }
    deps.healthChanged?.(name);
    return { ok: true };
  };
  waits.carries("mcp-server", {
    yes: (payload) => {
      const row = payload as unknown as Saved;
      const server = saved(row);
      if (!server) return { ok: false, status: 409, error: GONE };
      if (row.person === null) return shared((servers) => ({ ...servers, [row.name]: { ...server, enabled: true } }), row.name);
      deps.setPersonalMcpEnabled(row.person, row.name, true);
      return { ok: true };
    },
    no: (payload) => {
      const row = payload as unknown as Saved;
      const server = saved(row);
      // switched on meanwhile by the person themselves: it is theirs
      if (!server || server.enabled === true) return;
      if (row.person === null) shared(({ [row.name]: _gone, ...servers }) => servers, row.name);
      else deps.removePersonalMcpServer(row.person, row.name);
    },
  });
  return {
    /** Null in an ordinary turn. */
    service(from: { botId: string; threadId: string }, person: string | null, name: string, spec: string): { status: number; body: Record<string, unknown> } | null {
      if (!waits.waits(from.threadId)) return null;
      const could = deps.installService?.(person, name, spec, true);
      if (!could) return { status: 403, body: { error: "No personal account for this connection." } };
      if ("error" in could) return { status: 400, body: could };
      const { address, operations } = could.service!;
      return waits.ask({ botId: from.botId, threadId: from.threadId }, { kind: "service", payload: { person, name, spec }, text: `${name} · ${address}`, input: { name, address, operations } });
    },
    /** The server is saved, switched off. Null in an ordinary turn. */
    server(from: { botId: string; threadId: string }, { keys, ...added }: Saved & { keys: string[] }): { status: number; body: Record<string, unknown> } | null {
      if (!waits.waits(from.threadId)) return null;
      return waits.ask({ botId: from.botId, threadId: from.threadId }, { kind: "mcp-server", payload: { ...added }, text: `${added.name} · ${added.target}`, input: { name: added.name, address: added.target, ...(keys.length ? { keys: keys.sort() } : {}) } });
    },
  };
}
