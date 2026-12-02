// The tailnet node of one person (#5795, D-20261130-005). A person connects
// their own Tailscale tailnet in Settings > My connections; their bots then
// reach the MCP servers that live on it.
//
// One node per person, never one node for the whole server: the state folder,
// the socket and the local proxy belong to that person's own folder under
// DATA_DIR/principals/<pid>/, and `proxyFor` answers for that person alone.
// Another person's bots cannot ask for it, so another tailnet is never
// reachable from their turn (isolation between persons).
//
// The node runs Tailscale in userspace networking only (no tun device,
// nothing installed on the machine) and exposes a local HTTP proxy on
// loopback. Only that person's personal MCP servers aimed at a tailnet
// address are ever pointed at it (server/mcp/mcp-gate-config.ts), so nothing
// else of theirs changes route.
//
// Secrets: the auth key is sealed with the vault key in the person's folder,
// never returned, never logged. Tailscale's own output can carry a key and a
// node name, so it is only ever read through classifyPersonTailnetOutput,
// which answers with a closed reason and never repeats the line.
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { lstatSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";

import {
  classifyPersonTailnetOutput,
  emptyPersonTailnetView,
  explainPersonTailnetFailure,
  tailnetCredentialHint,
  tailnetHostOf,
  type PersonTailnetDevice,
  type PersonTailnetView,
} from "../../shared/person-tailnet.ts";
import { looksLikeAuthKey, tailscaleHostname } from "../../shared/bot-tailscale.ts";
import { writeFileAtomic } from "../atomic.ts";
import { resolveVaultKey, type VaultKeySource } from "../mcp/mcp-oauth.ts";
import { principalDir } from "./person-connections.ts";
import { startProcessTailnetNode, TailnetNodeFailure, type ProcessTailnetNodeHostOptions } from "./person-tailnet-node.ts";

const AAD = Buffer.from("sagax person-tailnet v1");
const FILE = "tailnet.enc";

/** What a running node gives back: its loopback proxy and the device it is on
 * the tailnet. `stop` leaves the tailnet and ends the node. */
export interface TailnetNodeHandle {
  /** `http://127.0.0.1:<port>`: the proxy this person's tailnet servers use. */
  proxyUrl: string;
  device: PersonTailnetDevice | null;
  stop(): void | Promise<void>;
}

/** Where a node comes from. The real one spawns userspace tailscaled
 * (person-tailnet-node.ts); a test hands in a double. */
export interface TailnetNodeHost {
  start(input: { principalId: string; stateDir: string; authKey: string; hostname: string }): Promise<TailnetNodeHandle>;
}

export class PersonTailnetError extends Error {
  readonly code: "invalid_key" | "not_connected" | "node_failed" | "store_unavailable";
  readonly status: number;

  constructor(message: string, code: PersonTailnetError["code"], status = 400) {
    super(message);
    this.name = "PersonTailnetError";
    this.code = code;
    this.status = status;
  }
}

interface StoredTailnet {
  authKey: string;
  hostname: string;
  device: PersonTailnetDevice | null;
  error: string | null;
  connectedAt: number;
}

export interface PersonTailnetOptions {
  keySource?: () => VaultKeySource;
  host?: TailnetNodeHost;
  /** Why a node died, for the server log: already a closed reason, never a
   * raw Tailscale line. */
  onNodeFailure?: (principalId: string, reason: string) => void;
  processHostOptions?: ProcessTailnetNodeHostOptions;
  now?: () => number;
}

function seal(plaintext: string, key: Buffer): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(AAD);
  const enc = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), enc]).toString("base64");
}

function unseal(blob: string, key: Buffer): string {
  const buf = Buffer.from(blob, "base64");
  if (buf.length < 28) throw new Error("tailnet ciphertext too short");
  const decipher = createDecipheriv("aes-256-gcm", key, buf.subarray(0, 12));
  decipher.setAAD(AAD);
  decipher.setAuthTag(buf.subarray(12, 28));
  return Buffer.concat([decipher.update(buf.subarray(28)), decipher.final()]).toString("utf8");
}

/** A person who has a node running, plus the URL they want to reach: does
 * this address go through their tailnet? Pure, so the mount decision is
 * testable without a node. */
export function personalUrlUsesTailnet(url: string, proxyFor: string | undefined): string | null {
  if (!proxyFor) return null;
  return tailnetHostOf(url) ? proxyFor : null;
}

export class PersonTailnet {
  private readonly dataDir: string;
  private readonly keySource: () => VaultKeySource;
  private readonly host: TailnetNodeHost;
  private readonly onNodeFailure: (principalId: string, reason: string) => void;
  private readonly now: () => number;
  private readonly nodes = new Map<string, TailnetNodeHandle>();
  private readonly connecting = new Map<string, Promise<PersonTailnetView>>();

  constructor(dataDir: string, options: PersonTailnetOptions = {}) {
    this.dataDir = dataDir;
    this.keySource = options.keySource ?? (() => resolveVaultKey(dataDir));
    this.host = options.host ?? startProcessTailnetNode(options.processHostOptions ?? {});
    this.onNodeFailure = options.onNodeFailure ?? (() => undefined);
    this.now = options.now ?? Date.now;
  }

  private file(principalId: string): string {
    return join(principalDir(this.dataDir, principalId), FILE);
  }

  private stateDir(principalId: string): string {
    return join(principalDir(this.dataDir, principalId), "tailnet");
  }

  private vaultKey(): Buffer {
    const source = this.keySource();
    if (source.kind !== "key") throw new PersonTailnetError(source.reason, "store_unavailable", 503);
    return source.key;
  }

  private read(principalId: string): StoredTailnet | null {
    const file = this.file(principalId);
    try {
      if (lstatSync(file).isSymbolicLink()) throw new Error("tailnet store is a link");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw new PersonTailnetError("Your tailnet settings could not be read.", "store_unavailable", 503);
    }
    let raw: string;
    try {
      raw = readFileSync(file, "utf8").trim();
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
      throw new PersonTailnetError("Your tailnet settings could not be read.", "store_unavailable", 503);
    }
    try {
      const stored = JSON.parse(unseal(raw, this.vaultKey())) as StoredTailnet;
      if (typeof stored.authKey !== "string" || !stored.authKey) return null;
      return {
        authKey: stored.authKey,
        hostname: typeof stored.hostname === "string" ? stored.hostname : "sagax",
        device: stored.device ?? null,
        error: typeof stored.error === "string" ? stored.error : null,
        connectedAt: typeof stored.connectedAt === "number" ? stored.connectedAt : this.now(),
      };
    } catch {
      throw new PersonTailnetError("Your saved tailnet could not be decrypted on this launch.", "store_unavailable", 503);
    }
  }

  private write(principalId: string, stored: StoredTailnet | null): void {
    if (!stored) {
      rmSync(this.file(principalId), { force: true });
      return;
    }
    const dir = principalDir(this.dataDir, principalId);
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    writeFileAtomic(this.file(principalId), seal(JSON.stringify(stored), this.vaultKey()), { mode: 0o600 });
  }

  /** The loopback proxy of this person's node, or undefined. Only ever their
   * own: another person's id answers undefined even when one node runs. */
  proxyFor(principalId: string): string | undefined {
    const node = this.nodes.get(principalId);
    if (!node || node.device?.pendingApproval === true) return undefined;
    return node.proxyUrl;
  }

  /** True when this person's node is on their tailnet right now. */
  connected(principalId: string): boolean {
    return this.proxyFor(principalId) !== undefined;
  }

  /** What this person's screen shows. Never a key: a hint and a plain reason. */
  status(principalId: string): PersonTailnetView {
    let stored: StoredTailnet | null;
    try {
      stored = this.read(principalId);
    } catch (error) {
      if (error instanceof PersonTailnetError && error.code === "store_unavailable") {
        return { ...emptyPersonTailnetView(), phase: "error", error: error.message };
      }
      throw error;
    }
    if (!stored) return emptyPersonTailnetView();
    const node = this.nodes.get(principalId);
    const device = node?.device ?? stored.device;
    const pending = node?.device?.pendingApproval === true;
    const view: PersonTailnetView = {
      phase: this.connecting.has(principalId) ? "starting"
        : node && !pending ? "connected"
          : node || pending ? "starting"
            : stored.error ? "error" : "disconnected",
      device: device ? { name: device.name, addresses: [...device.addresses] } : null,
      hint: tailnetCredentialHint(stored.authKey),
      error: node && !pending ? null : stored.error,
      proxied: this.proxyFor(principalId) !== undefined,
    };
    return view;
  }

  /** Join this person's tailnet with their key. One node per person: a new
   * connect stops the node already running for them. A second call while one
   * is starting answers the same start. */
  async connect(principalId: string, input: { authKey: string; hostname?: string }): Promise<PersonTailnetView> {
    const authKey = input.authKey?.trim() ?? "";
    if (!looksLikeAuthKey(authKey)) {
      throw new PersonTailnetError("Paste an auth key that starts with tskey-auth- (an ephemeral, tagged key is safest).", "invalid_key");
    }
    const running = this.connecting.get(principalId);
    if (running) return running;
    const stored = this.read(principalId);
    const hostname = tailscaleHostname(input.hostname?.trim() || stored?.hostname || `sagax-${principalId}`);
    const run = async (): Promise<PersonTailnetView> => {
      try {
        await this.stopNode(principalId);
        const next: StoredTailnet = { authKey, hostname, device: null, error: null, connectedAt: this.now() };
        this.write(principalId, next);
        let handle: TailnetNodeHandle;
        try {
          handle = await this.host.start({ principalId, stateDir: this.stateDir(principalId), authKey, hostname });
        } catch (error) {
          // Never Tailscale's own words: they carry the key and the node name.
          // A node that failed says which reason it was; anything else is read
          // out of its words through the same closed set.
          const reason = explainPersonTailnetFailure(
            error instanceof TailnetNodeFailure ? error.reason : classifyPersonTailnetOutput(error instanceof Error ? error.message : String(error)),
          );
          next.error = reason;
          this.write(principalId, next);
          this.onNodeFailure(principalId, reason);
          throw new PersonTailnetError(reason, "node_failed", 502);
        }
        this.nodes.set(principalId, handle);
        const device = handle.device ?? null;
        if (device?.pendingApproval === true) next.error = explainPersonTailnetFailure("needs-approval");
        this.write(principalId, { ...next, device });
        // The start is over: the person's screen reads what the node answered,
        // not "starting".
        this.connecting.delete(principalId);
        return this.status(principalId);
      } finally {
        this.connecting.delete(principalId);
      }
    };
    const work = run();
    // A second call while this one runs answers the same start (one node per
    // person), and the screen reads "starting" until it ends.
    this.connecting.set(principalId, work);
    return work;
  }

  /** Leave the tailnet and forget the key. */
  async disconnect(principalId: string): Promise<PersonTailnetView> {
    await this.stopNode(principalId);
    this.write(principalId, null);
    return emptyPersonTailnetView();
  }

  /** Stop this person's node (their key stays, they can reconnect). */
  async stop(principalId: string): Promise<void> {
    await this.stopNode(principalId);
  }

  /** Every node this process started, at shutdown. */
  async stopAll(): Promise<void> {
    // a snapshot: stopNode deletes from the map while this loop runs
    for (const principalId of Array.from(this.nodes.keys())) await this.stopNode(principalId);
  }

  private async stopNode(principalId: string): Promise<void> {
    const node = this.nodes.get(principalId);
    if (!node) return;
    this.nodes.delete(principalId);
    try {
      await node.stop();
    } catch {
      // The node is gone from the map either way: no proxy is offered after this.
    }
  }
}
