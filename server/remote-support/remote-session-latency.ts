// The two bounded answers a session's tunnel gives about the path, both one
// `tailcat ping` in the tunnel's queue (#3430): reachable, a yes/no behind a
// 255 (#3492, giving up after its short wait #3505), and the card's
// measurement (direct or relay, and the round trip in ms). A ping waits only
// a few seconds, never runs continuous, and nothing crosses but the answer:
// the relay's name and the peer's address never reach a view.
import type { RemoteSessionLatency } from "../../shared/remote-session.ts";
import { TUNNEL_PROBE_TIME_MS, isTunnelRefusal, type TunnelRefusal } from "./tunnel-queue.ts";
import { normPrincipal, tailcatPingArgv, type CommandResult } from "./remote-session-probe.ts";
import type { StoredSession } from "./remote-session-view.ts";

// "pong in 42.1ms via DERP(sfo)" or "pong in 1.2ms via 203.0.113.7:41641"
const PONG = /^pong in (\d{1,6}(?:\.\d{1,3})?)ms via (\S.*)$/;

/** The first pong `tailcat ping` reported: direct or relay, and the round
 * trip in ms. Anything else (no pong, a timeout, other output) is not a
 * measurement: null. */
export function parsePingPongs(stdout: string): RemoteSessionLatency | null {
  for (const line of stdout.split("\n")) {
    const match = PONG.exec(line.trim());
    if (!match) continue;
    const ms = Number(match[1]);
    if (!Number.isFinite(ms)) continue;
    return { path: match[2]!.startsWith("DERP") ? "relay" : "direct", ms };
  }
  return null;
}

export function createTunnelPings(env: {
  owned: (principalId: string, botId: string, id: string) => StoredSession | null;
  tunnelRun: (session: StoredSession, argv: (tunnel: { keyPath: string; address: string }) => string[], timeoutMs: number, force?: boolean, ownWaitMs?: number) => Promise<CommandResult | TunnelRefusal | null>;
  bin: () => string;
  probeWaitMaxMs: number;
  /** Keep a measurement on the row and send it to the card. */
  keep: (session: StoredSession, latency: RemoteSessionLatency) => void;
}) {
  const ask = (session: StoredSession): (() => Promise<CommandResult | null>) => async () => {
    const out = await env.tunnelRun(session, (tunnel) => tailcatPingArgv(env.bin(), tunnel.keyPath, tunnel.address), TUNNEL_PROBE_TIME_MS, false, env.probeWaitMaxMs);
    return out && !isTunnelRefusal(out) ? out : null;
  };
  const connected = (input: { principalId: string; botId: string; id: string }) => {
    const session = env.owned(normPrincipal(input.principalId), input.botId, input.id);
    return session && session.state === "connected" ? session : null;
  };
  return {
    async reachable(input: { principalId: string; botId: string; id: string }): Promise<boolean | null> {
      const session = connected(input);
      if (!session) return null;
      const out = await ask(session)();
      return out ? out.code === 0 : null;
    },
    async latency(input: { principalId: string; botId: string; id: string }): Promise<{ session: StoredSession; latency: RemoteSessionLatency } | null> {
      const session = connected(input);
      if (!session) return null;
      const out = await ask(session)();
      if (!out || out.code !== 0) return null;
      const latency = parsePingPongs(out.stdout);
      if (!latency) return null;
      env.keep(session, latency);
      return { session, latency };
    },
  };
}