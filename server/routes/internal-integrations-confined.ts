// What a confined turn installs (add_mcp_server) reaches no bot before the person's yes on a card
// (server/approvals/confined-writes.ts): a described service and a server added by its address or its command are only
// checked until then, and saved and switched on by the yes. Any other end of the card leaves nothing, its name free.
import type { ConfinedWriteAnswer, ConfinedWrites } from "../approvals/confined-writes.ts";
import { shownTarget } from "../mcp/shown-target.ts";
import type { DisabledMcpServerAdd, StoredMcpServer } from "../mcp/mcp-registry.ts";
import { PersonConnectionsError, type PersonalMcpInput } from "../people/person-connections.ts";

/** What installing needs of the server (part of InternalIntegrationsDeps). */
export interface ConfinedInstallDeps {
  /** `check`: only whether it could be installed, with the service it describes. */
  installService?(person: string | null, name: string, spec: string, check?: true): { text: string; service?: { address: string; operations: string[] } } | { error: string };
  /** What a confined turn installs waits for the person's yes. */
  confinedWrites: Pick<ConfinedWrites, "carries" | "waits" | "ask">;
  /** `check`: only whether it could be added; nothing is saved. */
  addPersonalMcpServer(principalId: string, input: PersonalMcpInput, keepSignIn?: boolean, check?: true): Promise<void>;
  addDisabledMcpServer(current: Record<string, unknown>, body: unknown): DisabledMcpServerAdd;
  /** Bot add with folder claim / keep-in-tools (OMB #3751). Falls back to addDisabledMcpServer. `check`: copies no file. */
  botAddMcpServer?(current: Record<string, unknown>, body: unknown, botId: string, check?: true): DisabledMcpServerAdd & { moved?: Array<{ from: string; to: string }> };
  sharedMcpPersonalRefusal(name: string, server: StoredMcpServer): string | null;
  mcpPolicyRefusal(name: string, server: object): string | undefined;
  /** Acquire the shared MCP config lock. false means another writer holds it. */
  tryBeginMcpConfigUpdate(): boolean;
  endMcpConfigUpdate(): void;
  mcpServers(): Record<string, unknown>;
  persistMcpServers(next: Record<string, unknown>): void;
  healthChanged?(name: string): void;
}

export const MCP_UPDATE_BUSY = "MCP servers are already being updated.";
type Body = Record<string, unknown>;
interface Waiting { person: string | null; botId: string; body: Body }
type Refused = { ok: false; status: number; error: string; code?: string };

/** A server a bot adds to the shared list, or why not. The caller holds the list's lock. */
export function sharedServerAdd(deps: ConfinedInstallDeps, body: unknown, botId: string, check?: true): Extract<ReturnType<NonNullable<ConfinedInstallDeps["botAddMcpServer"]>>, { ok: true }> | Refused {
  const added = deps.botAddMcpServer ? deps.botAddMcpServer(deps.mcpServers(), body, botId, check) : deps.addDisabledMcpServer(deps.mcpServers(), body);
  if (!added.ok) return added;
  const personal = deps.sharedMcpPersonalRefusal(added.name, added.server);
  if (personal) return { ok: false, status: 400, error: personal };
  const policy = deps.mcpPolicyRefusal(added.name, added.server);
  return policy ? { ok: false, status: 403, error: policy, code: "managed_policy" } : added;
}

/** The values a server is added with that are nobody's to read. */
const PRIVATE = ["env", "headers", "oauth", "token"];
/** Where it is and what starts it: a key may be in there too, so they are sealed with them while they wait. */
const SEALED = [...PRIVATE, "url", "command", "args"];
const filled = (value: unknown): boolean => value !== undefined && value !== null && !(typeof value === "object" && !Object.keys(value).length);
const apart = (body: Body): { body: Body; secret: Body } => {
  const entries = Object.entries(body);
  const secret = Object.fromEntries(entries.filter(([key, value]) => SEALED.includes(key) && filled(value)));
  return { body: Object.fromEntries(entries.filter(([key]) => !(key in secret))), secret };
};
const keysOf = ({ env, headers, headerName, token }: Body): string[] => [...Object.keys(env ?? {}), ...Object.keys(headers ?? {}), ...(headerName ? [String(headerName)] : token ? ["Authorization"] : [])].sort();

export function createConfinedInstalls(deps: ConfinedInstallDeps) {
  const waits = deps.confinedWrites;
  waits.carries("service", {
    yes: (payload, secret) => {
      const { person, name, spec } = { ...payload, ...secret } as { person: string | null; name: string; spec: string };
      const result = deps.installService?.(person, name, spec) ?? { error: "No personal account for this connection." };
      return "error" in result ? { ok: false, status: 409, error: result.error } : { ok: true };
    },
  });
  waits.carries("mcp-server", {
    yes: async (payload, secret) => {
      const { person, botId, body } = payload as unknown as Waiting;
      const whole = { ...body, ...secret };
      if (person !== null) {
        try { await deps.addPersonalMcpServer(person, whole as unknown as PersonalMcpInput); return { ok: true }; } catch (error) {
          if (error instanceof PersonConnectionsError) return { ok: false, status: error.status, error: error.message };
          throw error;
        }
      }
      // one writer of the shared list at a time, as its other routes
      if (!deps.tryBeginMcpConfigUpdate()) return { ok: false, status: 409, error: MCP_UPDATE_BUSY };
      try {
        const added = sharedServerAdd(deps, whole, botId);
        if (!added.ok) return added;
        deps.persistMcpServers({ ...added.next, [added.name]: { ...added.server, enabled: true } });
        deps.healthChanged?.(added.name);
        return { ok: true };
      } finally { deps.endMcpConfigUpdate(); }
    },
  });
  return {
    waits: (threadId: string): boolean => waits.waits(threadId),
    /** The answer while it waits, or why it could not be installed; null when it is installed now. */
    service(from: { botId: string; threadId: string }, person: string | null, name: string, spec: string): ConfinedWriteAnswer | null {
      if (!waits.waits(from.threadId)) return null;
      const could = deps.installService?.(person, name, spec, true);
      if (!could) return { status: 403, body: { error: "No personal account for this connection." } };
      if ("error" in could) return { status: 400, body: could };
      const { address, operations } = could.service!;
      const shown = shownTarget({ url: address });
      return waits.ask({ botId: from.botId, threadId: from.threadId }, { kind: "service", payload: { person, name }, exact: { person, name }, text: `${name} · ${shown.text}`, input: { name, address: shown.text, operations }, secret: { spec }, clear: !shown.keys.length });
    },
    /** For a server the caller has checked. The answer while it waits; "yes" when an Always allow of the person's says so
     * already; null in an ordinary turn. */
    server(from: { botId: string; threadId: string }, person: string | null, whole: object): ConfinedWriteAnswer | "yes" | null {
      if (!waits.waits(from.threadId)) return null;
      const { body, secret } = apart(whole as Body);
      const target = shownTarget(whole as Body), name = String(body.name);
      const keys = [...new Set([...keysOf(whole as Body), ...target.keys])].sort();
      return waits.ask({ botId: from.botId, threadId: from.threadId }, {
        kind: "mcp-server", payload: { person, botId: from.botId, body }, exact: { person, body, keys }, text: `${name} · ${target.text}`,
        input: { name, address: target.text, ...(keys.length ? { keys } : {}) }, secret, clear: !keys.length,
      }) ?? "yes";
    },
  };
}
