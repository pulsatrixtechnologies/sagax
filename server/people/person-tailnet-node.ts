// The node of one person, as a process (#5795). Userspace networking only:
// tailscaled runs without a tun device, with its own state folder inside that
// person's own folder, and answers on a loopback HTTP proxy. Nothing is
// installed, nothing is opened on the machine's network, and no other person
// has a way in: their socket, their proxy, their tailnet.
//
// The auth key travels in TS_AUTHKEY, never in argv (a command line is
// readable by every process on the machine), and the few lines tailscaled or
// the CLI write are kept only long enough to be classified into one closed
// reason (shared/person-tailnet.ts), never logged and never shown.
import { createServer } from "node:net";
import { existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";

import { execChildAsync, spawnChild } from "../process/spawn-helper.ts";
import { tailscaleCandidates, tailscaleEnvironment } from "../../companion/src/listener.ts";
import { deviceViewFromStatus, parseTailscaleStatusJson } from "../bots/bot-tailscale-sandbox.ts";
import type { PersonTailnetFailure } from "../../shared/person-tailnet.ts";
import type { TailnetNodeHandle, TailnetNodeHost } from "./person-tailnet.ts";

/** A start that failed for one known reason: the reason travels, the raw
 * line does not. */
export class TailnetNodeFailure extends Error {
  readonly reason: PersonTailnetFailure;

  constructor(reason: PersonTailnetFailure, message: string) {
    super(message);
    this.name = "TailnetNodeFailure";
    this.reason = reason;
  }
}

/** Where tailscaled lives. Absolute paths first, PATH last, like the CLI hunt
 * in companion/src/listener.ts: a server started by a service manager often
 * has no PATH at all. */
export function tailscaledCandidates(): string[] {
  return [
    "/usr/sbin/tailscaled",
    "/usr/bin/tailscaled",
    "/usr/local/bin/tailscaled",
    "/opt/homebrew/bin/tailscaled",
    "/run/current-system/sw/bin/tailscaled",
    "C:\\Program Files\\Tailscale\\tailscaled.exe",
    "tailscaled",
  ];
}

/** A free loopback port to hand tailscaled's proxy: asked for, read, released.
 * A race with another process binding the same port is possible and rare; the
 * node then fails to start and the person retries. */
export async function freeLoopbackPort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const probe = createServer();
    probe.once("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const address = probe.address();
      const port = address && typeof address === "object" ? address.port : 0;
      probe.close(() => resolve(port));
    });
  });
}

/** argv that starts one person's userspace tailscaled: their own state
 * folder, their own socket, a proxy on loopback only. Exported so a test can
 * read the shape and so nothing here can reach the machine's network. */
export function userspaceTailscaledArgv(input: { stateDir: string; socket: string; proxyPort: number }): string[] {
  return [
    "--tun=userspace-networking",
    `--statedir=${input.stateDir}`,
    `--socket=${input.socket}`,
    "--state=sagax",
    `--outbound-http-proxy-listen=127.0.0.1:${input.proxyPort}`,
  ];
}

/** argv that joins the tailnet. The key is never here: `tailscale up` reads
 * TS_AUTHKEY from the environment. */
export function tailnetUpArgv(socket: string, hostname: string): string[] {
  return ["--socket", socket, "up", `--hostname=${hostname}`, "--accept-dns=false", "--accept-routes=false", "--wait=45s", "--json"];
}

export interface ProcessTailnetNodeHostOptions {
  tailscaledPath?: string;
  tailscalePath?: string;
  /** How long to wait for tailscaled's socket and for the join. */
  startTimeoutMs?: number;
  /** Where a redacted word goes (never a raw line, never a key). */
  log?: (line: string) => void;
}

/** The node host that really starts a process. */
export function startProcessTailnetNode(options: ProcessTailnetNodeHostOptions = {}): TailnetNodeHost {
  const startTimeoutMs = options.startTimeoutMs ?? 60_000;
  const log = options.log ?? (() => undefined);
  return {
    async start({ principalId, stateDir, authKey, hostname }): Promise<TailnetNodeHandle> {
      mkdirSync(stateDir, { recursive: true, mode: 0o700 });
      const socket = join(stateDir, "tailscaled.sock");
      const proxyPort = await freeLoopbackPort();
      const tailscaled = options.tailscaledPath ?? tailscaledCandidates().find((candidate) => candidate.includes("/") && existsSync(candidate)) ?? "tailscaled";
      const tailscale = options.tailscalePath ?? tailscaleCandidates().find((candidate) => candidate.includes("/") && existsSync(candidate)) ?? "tailscale";
      // A short buffer of what the daemon wrote, kept only to be classified:
      // it can hold the node name, and a key when the join was refused.
      let daemonTail = "";
      const daemon = spawnChild(tailscaled, userspaceTailscaledArgv({ stateDir, socket, proxyPort }), {
        stdio: ["ignore", "pipe", "pipe"],
        env: { ...tailscaleEnvironment(), TMPDIR: stateDir },
      });
      const note = (chunk: Buffer): void => {
        daemonTail = `${daemonTail}${chunk.toString("utf8")}`.slice(-4_000);
      };
      daemon.stdout?.on("data", note);
      daemon.stderr?.on("data", note);
      const stopDaemon = (): void => {
        if (daemon.exitCode === null && !daemon.killed) daemon.kill("SIGTERM");
      };
      process.once("exit", stopDaemon);
      try {
        await waitForSocket(socket, startTimeoutMs, daemon);
        const up = await runTailscaleUp(tailscale, tailnetUpArgv(socket, hostname), authKey, startTimeoutMs);
        const status = await readStatus(tailscale, socket);
        if (!status) {
          if (!up.ok) throw new TailnetNodeFailure("unknown", `${principalId}: the tailnet join did not answer`);
          throw new TailnetNodeFailure("no-tailnet", `${principalId}: the node has no tailnet address`);
        }
        if (status.pendingApproval && !up.ok) {
          log(`${principalId}: waiting for a tailnet admin`);
        }
        if (!up.ok && !status.pendingApproval) {
          throw new TailnetNodeFailure("bad-key", `${principalId}: the join was refused`);
        }
        const device = deviceViewFromStatus(status);
        log(`${principalId}: tailnet node ${device.name}`);
        return {
          proxyUrl: `http://127.0.0.1:${proxyPort}`,
          device,
          stop: () => {
            process.removeListener("exit", stopDaemon);
            stopDaemon();
          },
        };
      } catch (error) {
        stopDaemon();
        process.removeListener("exit", stopDaemon);
        if (error instanceof TailnetNodeFailure) throw error;
        const raw = `${error instanceof Error ? error.message : String(error)} ${daemonTail}`;
        if (/ENOENT|no such file/i.test(raw)) throw new TailnetNodeFailure("not-installed", `${principalId}: tailscaled was not found`);
        throw new TailnetNodeFailure("not-running", `${principalId}: the tailnet node could not start`);
      }
    },
  };
}

/** Wait until tailscaled answers on its socket. */
async function waitForSocket(socket: string, timeoutMs: number, daemon: { exitCode: number | null }): Promise<void> {
  const deadline = Date.now() + Math.min(timeoutMs, 20_000);
  while (Date.now() < deadline) {
    if (existsSync(socket)) return;
    if (daemon.exitCode !== null) throw new Error("tailscaled stopped before it was ready");
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error("tailscaled did not open its socket in time");
}

/** `tailscale up`, with the key in the environment only. */
async function runTailscaleUp(tailscale: string, argv: string[], authKey: string, timeoutMs: number): Promise<{ ok: boolean }> {
  try {
    await execChildAsync(tailscale, argv, {
      timeout: timeoutMs,
      env: { ...tailscaleEnvironment(), TS_AUTHKEY: authKey },
      maxBuffer: 1024 * 1024,
      windowsHide: true,
    });
    return { ok: true };
  } catch {
    return { ok: false };
  }
}

/** `tailscale status --json`, read into the same compact view the sandbox
 * join uses. Null when the node has nothing to say yet. */
async function readStatus(tailscale: string, socket: string): Promise<ReturnType<typeof parseTailscaleStatusJson>> {
  try {
    const { stdout } = await execChildAsync(tailscale, ["--socket", socket, "status", "--json"], {
      timeout: 15_000,
      env: tailscaleEnvironment(),
      maxBuffer: 4 * 1024 * 1024,
      windowsHide: true,
    });
    return parseTailscaleStatusJson(stdout);
  } catch {
    return null;
  }
}
