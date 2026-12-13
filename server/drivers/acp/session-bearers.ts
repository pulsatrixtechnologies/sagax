/** The app bearer a native session was opened under, for an engine whose resumed session keeps that bearer. */

/** ACP lists each server's environment as `{ name, value }` entries. A gate's JSON stores the same map as a record. */
export type BearerEnv = Record<string, string> | ReadonlyArray<{ name: string; value: string }>;

export interface BearerServer {
  name: string;
  env: BearerEnv;
}

/** The bearer the turn's agents server carries. Null when that server is absent or carries none. A tool-selection
 * gate keeps it in the gate's upstream, as JSON in the gate's own environment. Other keys are not this bearer. */
export function agentsBearerOf(servers: readonly BearerServer[]): string | null {
  const agents = servers.find((server) => server.name === "agents");
  return agents ? readBearer(agents.env, 2) : null;
}

function envMap(env: BearerEnv | Record<string, unknown>): Record<string, unknown> {
  if (!Array.isArray(env)) return env as Record<string, unknown>;
  const map: Record<string, string> = {};
  for (const entry of env) {
    if (entry && typeof entry.name === "string" && typeof entry.value === "string") map[entry.name] = entry.value;
  }
  return map;
}

function readBearer(env: BearerEnv | Record<string, unknown>, depth: number): string | null {
  const map = envMap(env);
  if (typeof map.SAGAX_COMMS_TOKEN === "string") return map.SAGAX_COMMS_TOKEN;
  if (depth === 0) return null;
  for (const [name, value] of Object.entries(map)) {
    if (typeof value !== "string" || !(name === "SAGAX_GATE_UPSTREAM" || name.startsWith("SAGAX_GATE_CONFIG_"))) continue;
    try {
      const parsed = JSON.parse(value) as Record<string, unknown>;
      const inner = name === "SAGAX_GATE_UPSTREAM" ? parsed.env : parsed;
      const found = inner && typeof inner === "object" ? readBearer(inner as Record<string, unknown>, depth - 1) : null;
      if (found !== null) return found;
    } catch { /* a gate value that is not JSON */ }
  }
  return null;
}

/** Disabled, this never reports a change and remembers nothing. */
export function sessionBearers(enabled: boolean) {
  const held = new Map<string, { sessionId: string; bearer: string | null }>();
  return {
    /** Whether resuming `cursor` would carry an older bearer than this turn's servers. */
    changed(threadId: string, cursor: string | null, servers: readonly BearerServer[]): boolean {
      const last = enabled ? held.get(threadId) : undefined;
      return last !== undefined && last.sessionId === cursor && last.bearer !== agentsBearerOf(servers);
    },
    opened(threadId: string, sessionId: string, servers: readonly BearerServer[]): void {
      if (enabled) held.set(threadId, { sessionId, bearer: agentsBearerOf(servers) });
    },
  };
}

export type SessionBearers = ReturnType<typeof sessionBearers>;
