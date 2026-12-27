// One byte stream to a port of the computer of a remote session (#9928): the
// session's own tunnel, taken in turn like a command and held until the stream
// closes. The forwarder itself is remote-port-stream.ts.
import type { Duplex } from "node:stream";

import type { RemoteSessionOs } from "../../shared/remote-session.ts";
import { spawnChild } from "../process/spawn-helper.ts";
import { openPortStream, portForwardCommand, type SpawnPortStream } from "./remote-port-stream.ts";
import type { RemoteSessionActionEvent } from "./remote-session-actions-audit.ts";
import { tailcatEnv, tailcatSshArgv } from "./remote-session-probe.ts";
import { isTunnelRefusal, type createTunnelQueue, type TunnelRefusal } from "./tunnel-queue.ts";

/** How long a computer may take to open one of its ports: the tunnel's
 * handshake, its shell and the port itself. */
const PORT_OPEN_MS = 30_000;

type PortSession = { id: string; principalId: string; botId: string; os: RemoteSessionOs; osGuessed?: boolean };
type PortEnv<S extends PortSession> = {
  now: () => number;
  systemSsh: () => string | null;
  tailcatBin: () => string;
  tunnelOf: (session: S) => { keyPath: string; address: string } | null;
  holdTunnel: (session: S, keyPath: string) => ReturnType<ReturnType<typeof createTunnelQueue>["hold"]>;
  actionsAudit?: { write(event: RemoteSessionActionEvent): void };
};

export async function connectSessionPort<S extends PortSession>(env: PortEnv<S>, session: S | null, input: {
  port: number;
  actor?: string;
  /** Reads an OS not known yet, bounded. */
  readOs: (session: S) => Promise<unknown>;
  refusal: (refusal: TunnelRefusal) => string;
  spawn?: SpawnPortStream;
}): Promise<Duplex | { error: string }> {
  if (!session) return { error: "No remote session is connected in this conversation." };
  const tunnel = env.tunnelOf(session);
  if (!tunnel) return { error: "This server does not have the tunnel of that session." };
  if (!env.systemSsh()) return { error: "This Sagax server has no ssh client (openssh-client), so it cannot reach that computer. An administrator installs it on the server." };
  if (session.osGuessed) await input.readOs(session);
  if (session.osGuessed) return { error: "The OS of that computer is not known yet. Try again in a moment." };
  const held = await env.holdTunnel(session, tunnel.keyPath);
  if (isTunnelRefusal(held)) return { error: input.refusal(held) };
  const argv = tailcatSshArgv(env.tailcatBin(), tunnel.keyPath, tunnel.address, portForwardCommand(session.os, input.port));
  const spawn = input.spawn ?? ((line: string[]) => spawnChild(line[0]!, line.slice(1), { stdio: ["pipe", "pipe", "ignore"], windowsHide: true, env: tailcatEnv() }));
  env.actionsAudit?.write({ at: env.now(), sessionId: session.id, principalId: session.principalId, botId: input.actor?.trim() || session.botId, kind: "exec", command: `connect 127.0.0.1:${input.port}` });
  try {
    return await openPortStream({ spawn: () => spawn(argv), openMs: PORT_OPEN_MS, signal: held.signal, onGone: held.release });
  } catch (error) {
    return { error: error instanceof Error ? error.message : "That computer did not open a path to its MCP server." };
  }
}
