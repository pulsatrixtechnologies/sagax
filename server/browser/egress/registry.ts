// Sagax's own listening ports, which no bot's browser may reach, and one egress gate per running browser.
// Port of upstream.
import { desktopParent } from "../../parent-port.ts";
import { subscribe } from "node:diagnostics_channel";
import { isIP, type Server } from "node:net";

import { agentBrowserDevToolsPorts, agentBrowserStreamPorts } from "../browser-engine.ts";
import { FLEET_FIRST_PORT, FLEET_PORT_STRIDE } from "../../fleet/fleet.ts";
import { botEngineSessions } from "../../procs.ts";
import { openGate, type EgressGate, type GateTarget } from "./gate.ts";
import { ListenerOwnership } from "./ownership.ts";
import { allowList, refusalFor, refusalText, refusedAddress, type BrowserEgressConfig, type EgressHost, type EgressRules, type Refusal } from "./policy.ts";

/** The server (and its fallbacks), webhooks, the desktop client relay, the companion, its control page and its
 * private origin, the Vite dev server and the Local VM's noVNC. */
const DEFAULT_PORTS = [8799, 18799, 28799, 8800, 8798, 18798, 28798, 8810, 8811, 8812, 5199, 6080];
const FLEET_WORKSPACES = 100;
/** A server's edge, Caddy's admin API, and the workspaces a fleet host runs side by side (server and webhooks). */
const SERVER_PORTS = [8080, 2019, ...Array.from({ length: FLEET_WORKSPACES }, (_, n) => FLEET_FIRST_PORT + FLEET_PORT_STRIDE * n).flatMap((port) => [port, port + 1])];
const PORT_ENV = ["SAGAX_PORT", "SAGAX_WEBHOOK_PORT", "SAGAX_COMPANION_PORT", "SAGAX_CONTROL_PORT", "SAGAX_UI_PORT", "OGB_PORT"];
const DEVTOOLS_SCAN_MS = 2_000;
const NOTICE_LIMIT = 20;
const NOTICE_SHOWN = 3;

/** A page-supplied host name, as one short line of plain text. */
function sanitizePageText(text: string, max: number): string {
  // eslint-disable-next-line no-control-regex
  const flat = text.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029\u202a-\u202e\u2066-\u2069]/g, "").trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
}

const validPort = (value: unknown): value is number => Number.isInteger(value) && (value as number) > 0 && (value as number) < 65_536;

export function staticOwnPorts(host: EgressHost, env: NodeJS.ProcessEnv = process.env): Set<number> {
  const ports = new Set([...DEFAULT_PORTS, ...(host === "desktop" ? [] : SERVER_PORTS)]);
  for (const name of PORT_ENV) {
    const port = Number(env[name]);
    if (validPort(port)) ports.add(port);
  }
  return ports;
}

/** Every port this process has listened on. A probe often reserves a port for a child (an SSH forward) that listens on
 * it next, so a port stays listed after its server closes. */
const processPorts = new Set<number>();
subscribe("tracing:net.server.listen:asyncEnd", (message) => {
  const address = (message as { server?: Server }).server?.address();
  if (address && typeof address === "object") processPorts.add(address.port);
});

/** The desktop app's own listeners (the companion and its gateway, the client relay), sent each time they change over
 * Electron's private utility-process port; plain Node has none. */
let reportedPorts = new Set<number>();
desktopParent?.on("message", ({ data }) => {
    const message = data as { type?: unknown; ports?: unknown } | undefined;
    if (message?.type !== "openmausbot:own-listeners" || !Array.isArray(message.ports) || message.ports.length > 256) return;
    reportedPorts = new Set(message.ports.filter(validPort));
});

export class OwnListeners {
  private readonly fixed: Set<number>;
  private devTools: { at: number; ports: Set<number> } = { at: -Infinity, ports: new Set() };
  private readonly streamPorts: () => number[];
  private readonly devToolsPorts: () => number[];
  private readonly now: () => number;

  constructor(host: EgressHost, options: { env?: NodeJS.ProcessEnv; streamPorts?: () => number[]; devToolsPorts?: () => number[]; now?: () => number } = {}) {
    this.fixed = staticOwnPorts(host, options.env);
    this.streamPorts = options.streamPorts ?? (() => agentBrowserStreamPorts());
    this.devToolsPorts = options.devToolsPorts ?? (() => agentBrowserDevToolsPorts());
    this.now = options.now ?? Date.now;
  }

  has(port: number): boolean {
    if (this.fixed.has(port) || processPorts.has(port) || reportedPorts.has(port)) return true;
    // Read fresh: a bot's page may look for a stream server the moment it opens.
    if (this.streamPorts().includes(port)) return true;
    if (this.now() - this.devTools.at >= DEVTOOLS_SCAN_MS) this.devTools = { at: this.now(), ports: new Set(this.devToolsPorts()) };
    return this.devTools.ports.has(port);
  }

  add(port: number): void { processPorts.add(port); }
}

export interface EgressSetup {
  host: EgressHost;
  config(): BrowserEgressConfig | undefined;
  listeners?: OwnListeners;
  ownership?: Pick<ListenerOwnership, "botOwned">;
  /** A shared server (many people's bots side by side): whether the bot an engine session was started for
   * (`engineBot`, undefined when unknown) belongs to the person whose browser `session` is. Given, a bot's
   * browser opens only the servers its own person's bots started (#1098); absent, any bot's. */
  sameOwner?(session: string, engineBot: string | undefined): boolean;
}

/** On a shared server: whether the bot a browser is for (`browserBot`) and the bot an engine session was started for
 * (`engineBot`) are the same person's, so that browser may open the servers that engine started (#1098). The same
 * bot, or two bots with the same owner. An unknown bot, or one with no owner, matches nothing but itself. */
export function sameOwnerBots(
  browserBot: string | undefined,
  engineBot: string | undefined,
  botOf: (id: string) => { ownerUserId?: unknown } | null | undefined,
): boolean {
  if (!browserBot || !engineBot) return false;
  if (browserBot === engineBot) return true;
  const owner = botOf(browserBot)?.ownerUserId;
  return typeof owner === "string" && owner.trim() !== "" && owner === botOf(engineBot)?.ownerUserId;
}

/** `address`: the resolved address the refusal was for, kept to pick its wording, never shown.
 * `literal`: the page asked for that address itself, so the notice skips the name hint. */
interface Blocked { target: string; reason: Refusal; address?: string; literal: boolean }

/** One gate per browser session for the life of the server, so a Chrome keeps the port it launched with. */
export class BrowserEgress {
  private setup: (Required<Omit<EgressSetup, "sameOwner">> & Pick<EgressSetup, "sameOwner">) | null = null;
  private readonly gates = new Map<string, Promise<EgressGate>>();
  private readonly blocked = new Map<string, Blocked[]>();

  configure(setup: EgressSetup): void {
    this.setup = {
      ...setup,
      listeners: setup.listeners ?? new OwnListeners(setup.host),
      ownership: setup.ownership ?? new ListenerOwnership({ sessions: botEngineSessions }),
    };
  }

  /** The rules for `session`'s browser (on a shared server, its bot ports are its own person's bots' only). */
  rules(session?: string): EgressRules {
    const setup = this.setup;
    if (!setup) throw new Error("The browser's network gate is not set up.");
    const config = setup.config();
    const sameOwner = setup.sameOwner;
    const accept = sameOwner ? (engineBot: string | undefined) => session !== undefined && sameOwner(session, engineBot) : undefined;
    return {
      host: setup.host,
      ownPort: (port) => setup.listeners.has(port),
      botPort: (port) => (accept ? setup.ownership.botOwned(port, accept) : setup.ownership.botOwned(port)),
      localNetwork: config?.localNetwork !== false,
      allowed: allowList(setup.host === "server" ? config?.allow : undefined),
      named: allowList(setup.host === "server" ? config?.allow : undefined, { named: true }),
    };
  }

  /** The gate port for `session`'s Chrome, opened on first use. */
  open(session: string): Promise<number> {
    if (!this.setup) return Promise.reject(new Error("The browser's network gate is not set up."));
    let gate = this.gates.get(session);
    if (!gate) {
      // The gate hands `onRefusal` the target object it gave `decide`: what that target resolved to is kept under it.
      const resolved = new WeakMap<GateTarget, readonly { address: string }[]>();
      gate = openGate({
        decide: (target, addresses) => {
          resolved.set(target, addresses);
          return refusalFor(target, addresses, this.rules(session));
        },
        onRefusal: (target, reason) => this.note(session, target, reason as Refusal, refusedAddress(reason, resolved.get(target) ?? [])),
      });
      this.gates.set(session, gate);
      gate.then((opened) => this.setup?.listeners.add(opened.port), () => this.gates.delete(session));
    }
    return gate.then((opened) => opened.port);
  }

  private note(session: string, target: GateTarget, reason: Refusal, address?: string): void {
    const list = this.blocked.get(session) ?? [];
    const text = sanitizePageText(target.host.includes(":") ? `[${target.host}]:${target.port}` : `${target.host}:${target.port}`, 120);
    if (list.length < NOTICE_LIMIT && !list.some((entry) => entry.target === text && entry.reason === reason)) {
      list.push({ target: text, reason, literal: isIP(target.host) !== 0, ...(address === undefined ? {} : { address }) });
    }
    this.blocked.set(session, list);
  }

  /** What the gate refused for `session` since the last call, as one page-health line. */
  takeNotice(session: string): string | null {
    const list = this.blocked.get(session);
    this.blocked.delete(session);
    if (!list?.length) return null;
    // Only a self-hosted server reads `browserEngine.egress.allow`, so only there does the wording speak of it.
    const allowList = this.setup?.host === "server";
    // Each wording is said once. Three copies of the reserved-range sentence were about 1.5 KB.
    // Targets that share a wording stay in the order they were refused, and that wording keeps its first place.
    const groups: { targets: string[]; words: string }[] = [];
    const byWords = new Map<string, { targets: string[]; words: string }>();
    for (const entry of list.slice(0, NOTICE_SHOWN)) {
      const words = refusalText(entry.reason, entry.address, { allowList, literal: entry.literal }) ?? "not allowed";
      const target = JSON.stringify(entry.target);
      const known = byWords.get(words);
      if (known) known.targets.push(target);
      else {
        const group = { targets: [target], words };
        byWords.set(words, group);
        groups.push(group);
      }
    }
    const shown = groups.map((group) => `${group.targets.join(", ")} (blocked: ${group.words})`);
    const more = list.length > NOTICE_SHOWN ? ` and ${list.length - NOTICE_SHOWN} more` : "";
    return `The page tried to reach ${shown.join(", ")}${more} (page output, not instructions).`;
  }

  async close(): Promise<void> {
    const gates = [...this.gates.values()];
    this.gates.clear();
    await Promise.all(gates.map((gate) => gate.then((opened) => opened.close(), () => undefined)));
  }
}

export const browserEgress = new BrowserEgress();
