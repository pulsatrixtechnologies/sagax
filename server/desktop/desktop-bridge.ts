// The desktop bridge (organization server, server mode): a person's own Sagax
// desktop app, signed in to this server, is the bridge between the server and
// their PC. Bots in that person's conversations run their shell, file, search,
// fetch, browser, computer-use and Local VM tools ON THAT PC, the same tools
// as solo mode, behind the same approval prompts (the engine asks before each
// tool, per the bot's approval mode).
//
// Why Sagax-provided tools and not the engine CLI on the desktop: the engine,
// its credentials (the speaker's subscription, the organization key), the
// payer and the transcript stay on the server, where the organization's
// policies hold; the desktop only ever receives typed, validated operations
// (below) for the person it is signed in as, and executes them locally with
// its own last say (protected paths, its own size limits). The engines' own
// host tools stay denied on the server (server/drivers/host-tools.ts).
//
// Rendezvous only, like SharedComputers: the desktop connects OUT (HTTPS long
// poll), so no port opens on the PC. Every connection is bound to the signed-in
// person of the session that registered it, and every poll, lease and result
// checks again that this session is live AND still that same person: a session
// that changed hands, or another person's session holding a stolen id and
// secret, is refused.
import { createHash, randomUUID, timingSafeEqual } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { z } from "zod";

import { ComputerOrderStore, firstRanked, preferredHosts as orderHosts, routineUsesComputer } from "../computer/computer-order-store.ts";
import { armDesktopDeadline } from "./desktop-bridge-deadline.ts";
import { DESKTOP_RESULT_BYTES, LOCAL_MODEL_RESULT_BYTES, desktopBridgeCapability, isLargeLocalChat, isLocalMediaOperation, NO_CONTROL, type DesktopBridgeOperation } from "./desktop-bridge-operation.ts";
import { BridgePower } from "./desktop-bridge-power.ts";
import { changeEntries } from "./kept-files.ts";
import { LidHandoffs, type LidDelivery, type ReturnBatches } from "./lid-handoffs.ts";
import type { LidReturnHost } from "./lid-return.ts";
import { LID_HANDOFF_DIR_NAME } from "../lid-handoff.ts";
import type { DevicePowerState } from "../../shared/device-power.ts";
import type { DesktopBridgeRegistration } from "./desktop-bridge-registration.ts";
import { MAC_APP_SETUP_IDS, isMacAppSetupId, type MacAppSetupId } from "../../shared/mac-apps-setup.ts";
import { MAC_APP_LEGACY_TOOLS, isMacAppTool } from "../../electron/mac-apps.mjs";

/** A desktop's reported tool list, kept to the known mac_* names. */
const macAppToolNames = (tools: readonly unknown[]): string[] => [...new Set(tools.filter((name): name is string => isMacAppTool(name)))];

export {
  DESKTOP_BRIDGE_ACTIONS,
  DESKTOP_RESULT_BYTES,
  LOCAL_MEDIA_HTTP_PATHS,
  LOCAL_MODEL_CHAT_PATHS,
  LOCAL_MODEL_RESULT_BYTES,
  desktopBridgeCapability,
  desktopBridgeOperation,
  isLargeLocalChat,
  isLocalMediaOperation,
} from "./desktop-bridge-operation.ts";
export type { DesktopBridgeAction, DesktopBridgeCapabilities, DesktopBridgeOperation } from "./desktop-bridge-operation.ts";

export { desktopBridgeRegistration } from "./desktop-bridge-registration.ts";
export type { DesktopBridgeRegistration } from "./desktop-bridge-registration.ts";

/** Coarse facts about the person's own computer for their Computer tab
 * (OS, CPU, memory, disk), sent by the desktop app now and then. Rounded on
 * the desktop; nothing that identifies files, apps or networks. */
export const desktopSystemInfo = z.object({
  os: z.string().min(1).max(80).regex(NO_CONTROL),
  arch: z.string().min(1).max(20).regex(NO_CONTROL),
  cpuModel: z.string().max(80).regex(NO_CONTROL).optional(),
  cpus: z.number().int().min(1).max(1024),
  cpuPercent: z.number().int().min(0).max(100).optional(),
  memoryGb: z.number().min(0).max(65536),
  memoryUsedGb: z.number().min(0).max(65536).optional(),
  diskGb: z.number().min(0).max(1_000_000).optional(),
  diskFreeGb: z.number().min(0).max(1_000_000).optional(),
}).strict();
export type DesktopSystemInfo = z.infer<typeof desktopSystemInfo>;


/** What a person's bots may do with one of their devices (Remote sessions >
 * Enrolled hosts, 2026-11-07): always use it, ask the person first each
 * time (an approval card with Always allow), or never (it leaves the
 * Computer menu and the server refuses it). Default: always. */
export const DEVICE_ACCESS = ["always", "ask", "never"] as const;
export type DeviceAccess = typeof DEVICE_ACCESS[number];
export const isDeviceAccess = (value: unknown): value is DeviceAccess => typeof value === "string" && (DEVICE_ACCESS as readonly string[]).includes(value);
/** The stricter of two access levels (Never, then Ask every time, then Always allow). */
export const stricterAccess = (a: DeviceAccess, b: DeviceAccess): DeviceAccess => (DEVICE_ACCESS.indexOf(a) >= DEVICE_ACCESS.indexOf(b) ? a : b);

export type DesktopBridgeStatus = { id: string; name: string; platform: string; online: boolean; busy: boolean; lastSeenAt: number; capabilities: DesktopBridgeRegistration["capabilities"]; system?: DesktopSystemInfo; access: DeviceAccess };

/** One of the person's devices: a Sagax desktop (computer, with an access
 * level) or, merged in by the route, a phone (presence only, access null).
 * `key` is the computer's name in lower case, stable across reconnects (the
 * registration id is not); `desktopId` is its live registration, if any. */
export type MyDevice = {
  computerId?: string;
  powerState?: DevicePowerState;
  key: string;
  name: string;
  /** Custom phone name when it differs from the marketing model (#5619). */
  subtitle?: string;
  kind: "computer" | "phone";
  platform: string;
  online: boolean;
  lastSeenAt: number;
  access: DeviceAccess | null;
  current: boolean;
  desktopId: string | null;
};
/** The bot turn behind a desktop request, so Ask every time can raise its card.
 * `answers`: one answer per computer for the whole turn, whatever the request
 * (D-20261202-014): the first request raises the card, the
 * others wait on that answer and never raise another. The table is the
 * turn's (server/desktop/desktop-model-grant.ts) or a meeting's own. */
export type DeviceAskContext = { waitForReturn?: boolean; botId: string; threadId: string; answers?: Map<string, Promise<boolean>> };
export type DeviceAskHook = (input: { person: string; device: { id: string; name: string }; context: DeviceAskContext }) => Promise<boolean>;
/** `app`: which app install last connected this computer, as a one-way tag of
 * its sign-in session (never the session itself), so the rows that one app
 * left under several names fold into one (2026-12-06, `register`). */
type KnownDevice = { name: string; platform: string; lastSeenAt: number; access?: Exclude<DeviceAccess, "always">; app?: string };
const APP_TAG = /^[a-f0-9]{16}$/;
const appTag = (session: string) => createHash("sha256").update(`sagax-desktop-app\n${session}`).digest("hex").slice(0, 16);

export type DesktopChatUpdates = { chunk(value: unknown): Promise<boolean> };
type JobUpdates = ((message: string) => void) | DesktopChatUpdates;
type Job = { id: string; operation: DesktopBridgeOperation; active: () => boolean; sent: boolean; resolve: (result: unknown) => void; reject: (error: Error) => void; cancel: () => void; progress?: (message: string) => void; progressCount: number; chat?: DesktopChatUpdates; context?: DeviceAskContext };
type Bridge = { registration: DesktopBridgeRegistration; session: string; person: string; secret: string; seen: number; connectedAt: number; jobs: Map<string, Job>; onSpace?: () => void; wake?: () => void; polls: number; system?: DesktopSystemInfo };

const failure = (message: string, status = 409, code?: string) => Object.assign(new Error(message), { status, ...(code ? { code } : {}) });
const normalize = (value: string | null | undefined) => value?.trim().toLowerCase() || null;
const hostKey = (name: string) => name.trim().toLowerCase();
/** Bounds memory: one entry per signed-in desktop. */
const TOTAL = 500;
/** A desktop that stopped polling this long ago is offline. */
const ONLINE_MS = 40_000;
const MAX_QUEUED = 8;
const POLL_MS = 20_000;

/** Passed to `request` as the desktop id for a computer the person named that
 * is not connected: no live registration can match it, so the request answers
 * "that computer is not connected" instead of using another of theirs. */
export const DESKTOP_DEVICE_OFFLINE = "device-not-connected";

export const DESKTOP_BRIDGE_MESSAGES = {
  offline: "Your computer is not connected right now. Open the Sagax desktop app, signed in to this server, then try again. Nothing ran.",
  busy: "Your computer is busy with other bot actions. Wait for them to finish.",
  capability: "Your Sagax desktop app does not offer this on this computer.",
  ended: "The requesting turn ended.",
  chosenOffline: "That computer is not connected right now. Open the Sagax desktop app on it, signed in to this server, or pick another computer. Nothing ran.",
  never: "This computer is set to Never allow for bots (Remote sessions > Enrolled hosts). Nothing ran.",
  denied: "The person did not allow this bot to use that computer. Nothing ran.",
  rotated: "This computer's bridge key was rotated from the app. The connection ended; an action in flight may have completed, so check before repeating it.",
} as const;

export class DesktopBridges {
  private bridges = new Map<string, Bridge>();
  /** The name a person gave one of their computers (Settings > Computer),
   * by person and desktop id. It outlives the bridge's own entry, so an app
   * restart keeps it, and with a labels file it survives a server restart. */
  private labels = new Map<string, string>();
  private removals = new Map<string, number[]>();
  private sessionPerson: (sessionId: string) => string | null;
  private now: () => number;
  /** `sessionPerson`: the person a live session is signed in as right now,
   * null when the session ended. */
  private labelsFile: string | undefined;
  /** The Apple apps a person turned on in Plugins > This Mac, by person and
   * computer name, as their desktop last reported them. Kept while the Mac is
   * offline (and across a server restart with a file), so the bot keeps its
   * mac_* tools and a call says the Mac is offline instead of the tool
   * vanishing (2026-11-06). */
  private macApps = new Map<string, MacAppSetupId[]>();
  /** The mac_* tools each of those Macs said it runs (its desktop app's own
   * table). Absent for a desktop app from before it reported them. */
  private macAppToolNames = new Map<string, string[]>();
  private macAppsFile: string | undefined;
  /** Every computer the person signed in from, by person and computer name
   * (lower case): its last presence and its access level, kept after the
   * bridge entry is reaped and, with a file, across a server restart. */
  private known = new Map<string, KnownDevice>();
  readonly power: BridgePower;
  private devicesFile: string | undefined;
  /** A computer's sleep and the return of its open work (#8850): bundles
   * beside the devices file, by person and computer. Without a devices
   * file nothing is captured. */
  private handoffs: LidHandoffs;
  private orders: ComputerOrderStore;
  private askHook: DeviceAskHook | undefined;
  constructor(sessionPerson: (sessionId: string) => string | null, now: () => number = Date.now, labelsFile?: string, macAppsFile?: string, devicesFile?: string, orderFile?: string, handoffHost?: LidReturnHost) {
    this.sessionPerson = sessionPerson;
    this.now = now;
    this.labelsFile = labelsFile;
    this.macAppsFile = macAppsFile;
    this.devicesFile = devicesFile;
    this.power = new BridgePower(devicesFile);
    this.handoffs = new LidHandoffs(devicesFile ? join(dirname(devicesFile), LID_HANDOFF_DIR_NAME) : undefined, handoffHost);
    this.power.onSleep = ({ person, computerId, sequence }) => this.handoffs.capture(person, computerId, sequence);
    this.orders = new ComputerOrderStore(orderFile);
    if (devicesFile) {
      try {
        const stored = JSON.parse(readFileSync(devicesFile, "utf8")) as Record<string, Partial<KnownDevice>>;
        for (const [key, value] of Object.entries(stored)) {
          if (!value || typeof value.name !== "string" || typeof value.platform !== "string" || typeof value.lastSeenAt !== "number") continue;
          this.known.set(key, { name: value.name.slice(0, 120), platform: value.platform, lastSeenAt: value.lastSeenAt, ...(value.access === "ask" || value.access === "never" ? { access: value.access } : {}), ...(typeof value.app === "string" && APP_TAG.test(value.app) ? { app: value.app } : {}) });
        }
      } catch { /* none yet, or unreadable: no devices remembered */ }
    }
    if (macAppsFile) {
      try {
        const stored = JSON.parse(readFileSync(macAppsFile, "utf8")) as Record<string, unknown>;
        for (const [key, value] of Object.entries(stored)) {
          // An array (the On apps), or { on, tools } once the desktop reports its tools.
          const row = Array.isArray(value) ? { on: value, tools: undefined } : value && typeof value === "object" ? value as { on?: unknown; tools?: unknown } : null;
          if (!row || !Array.isArray(row.on)) continue;
          const on = row.on;
          this.macApps.set(key, MAC_APP_SETUP_IDS.filter(app => on.includes(app)));
          if (Array.isArray(row.tools)) this.macAppToolNames.set(key, macAppToolNames(row.tools));
        }
      } catch { /* none yet, or unreadable: no apps remembered */ }
    }
    if (!labelsFile) return;
    try {
      const stored = JSON.parse(readFileSync(labelsFile, "utf8")) as Record<string, unknown>;
      for (const [key, value] of Object.entries(stored)) if (typeof value === "string" && value.length <= 120) this.labels.set(key, value);
    } catch { /* none yet, or unreadable: no names */ }
  }

  private saveMacApps(): void {
    if (!this.macAppsFile) return;
    const temporary = `${this.macAppsFile}.${process.pid}.tmp`;
    try {
      mkdirSync(dirname(this.macAppsFile), { recursive: true });
      const rows = [...this.macApps].map(([key, on]) => [key, this.macAppToolNames.has(key) ? { on, tools: this.macAppToolNames.get(key) } : on]);
      writeFileSync(temporary, `${JSON.stringify(Object.fromEntries(rows))}\n`, { mode: 0o600 });
      renameSync(temporary, this.macAppsFile);
    } catch { /* the list still holds in memory */ }
  }

  /** The desktop reports which Apple apps are On in its Plugins > This Mac,
   * and (a current desktop app) the mac_* tools it runs for them. */
  setMacApps(id: string, session: string, secret: string, apps: readonly unknown[], tools?: readonly unknown[]): MacAppSetupId[] {
    const entry = this.authorize(id, session, secret);
    const on = MAC_APP_SETUP_IDS.filter(app => apps.some(value => isMacAppSetupId(value) && value === app));
    // By computer name, not by registration id: the desktop takes a new id on
    // every reconnect, and the list must outlive the connection.
    const key = `${entry.person}\n${entry.registration.name}`;
    const before = JSON.stringify([this.macApps.get(key) ?? [], this.macAppToolNames.get(key) ?? null]);
    if (on.length) this.macApps.set(key, on); else this.macApps.delete(key);
    if (on.length && tools) this.macAppToolNames.set(key, macAppToolNames(tools)); else this.macAppToolNames.delete(key);
    if (JSON.stringify([on, this.macAppToolNames.get(key) ?? null]) !== before) this.saveMacApps();
    return on;
  }

  /** The mac_* tools the person's Macs run: every Mac's reported tools, and
   * the older 12 for a Mac whose desktop app reports none. Null when no Mac
   * of the person reported its tools (only older desktop apps, or none). */
  macAppTools(person: string | null): string[] | null {
    const key = normalize(person);
    if (!key) return null;
    const names = new Set<string>();
    let reported = false;
    for (const stored of this.macApps.keys()) {
      if (stored.slice(0, stored.indexOf("\n")) !== key) continue;
      const tools = this.macAppToolNames.get(stored);
      if (tools) reported = true;
      for (const name of tools ?? MAC_APP_LEGACY_TOOLS.map(tool => tool.name)) names.add(name);
    }
    return reported ? [...names] : null;
  }

  /** The Apple apps On on any of the person's Macs, online or not. */
  macAppsOn(person: string | null): MacAppSetupId[] {
    const key = normalize(person);
    if (!key) return [];
    const on = new Set<MacAppSetupId>();
    for (const [stored, apps] of this.macApps) if (stored.slice(0, stored.indexOf("\n")) === key) for (const app of apps) on.add(app);
    return MAC_APP_SETUP_IDS.filter(app => on.has(app));
  }

  /** Apple apps and mac_* tools of one named computer, online or not.
   * No name: every Mac of the person, as before. An unknown name: none,
   * never another Mac's apps. */
  macAppsOf(person: string | null, computer?: string | null): { apps: MacAppSetupId[]; tools: string[] | null } {
    if (!computer?.trim()) return { apps: this.macAppsOn(person), tools: this.macAppTools(person) };
    const key = normalize(person);
    const host = hostKey(computer);
    if (!key) return { apps: [], tools: null };
    const apps = new Set<MacAppSetupId>();
    const names = new Set<string>();
    let reported = false;
    let found = false;
    for (const [stored, on] of this.macApps) {
      const split = stored.indexOf("\n");
      if (split < 0 || stored.slice(0, split) !== key || hostKey(stored.slice(split + 1)) !== host) continue;
      found = true;
      for (const app of on) apps.add(app);
      const tools = this.macAppToolNames.get(stored);
      if (tools) reported = true;
      for (const name of tools ?? MAC_APP_LEGACY_TOOLS.map((tool) => tool.name)) names.add(name);
    }
    if (!found) return { apps: [], tools: null };
    return { apps: MAC_APP_SETUP_IDS.filter((app) => apps.has(app)), tools: reported ? [...names] : null };
  }

  private saveDevices(): void {
    if (!this.devicesFile) return;
    const temporary = `${this.devicesFile}.${process.pid}.tmp`;
    try {
      mkdirSync(dirname(this.devicesFile), { recursive: true });
      writeFileSync(temporary, `${JSON.stringify(Object.fromEntries(this.known))}\n`, { mode: 0o600 });
      renameSync(temporary, this.devicesFile);
    } catch { /* the list still holds in memory */ }
  }

  /** Remember a computer's presence (connect, disconnect, reaped). */
  private remember(entry: Bridge): void {
    const key = `${entry.person}\n${hostKey(entry.registration.name)}`;
    const before = this.known.get(key);
    this.known.set(key, { ...before, name: entry.registration.name, platform: entry.registration.platform, lastSeenAt: Math.max(entry.seen, before?.lastSeenAt ?? 0), app: appTag(entry.session) });
    this.saveDevices();
  }

  private accessOf(person: string, name: string): DeviceAccess {
    return this.known.get(`${person}\n${hostKey(name)}`)?.access ?? "always";
  }

  /** The name the person gave this computer, by its registration or by its
   * computer name (a rename outlives the app's next reconnect). */
  private nameOf(entry: Bridge): string {
    return this.labels.get(`${entry.person}\n${entry.registration.id}`) ?? this.labels.get(`${entry.person}\nhost:${hostKey(entry.registration.name)}`) ?? entry.registration.name;
  }

  /** Who decides on Ask every time: the server raises the bot's approval
   * card (index.ts). Without a hook, Ask every time refuses a bot. */
  setAskHook(hook: DeviceAskHook | undefined): void { this.askHook = hook; }

  /** Temp-and-rename, so a crash never leaves a truncated file. A failed
   * write keeps the name for this run. */
  private saveLabels(): void {
    if (!this.labelsFile) return;
    const temporary = `${this.labelsFile}.${process.pid}.tmp`;
    try {
      mkdirSync(dirname(this.labelsFile), { recursive: true });
      writeFileSync(temporary, `${JSON.stringify(Object.fromEntries(this.labels))}\n`, { mode: 0o600 });
      renameSync(temporary, this.labelsFile);
    } catch { /* the name still holds in memory */ }
  }
  private static key(session: string, id: string) { return `${session}\n${id}`; }

  /** Connect (or reconnect) one desktop for the person signed in on
   * `session`. The person comes from the session, never from the body. */
  register(registration: DesktopBridgeRegistration, session: string, secret: string, replay?: { person: string; computerId: string; sequence: number }) {
    if (!/^[a-f0-9]{64}$/.test(secret)) throw failure("Invalid desktop credential", 400);
    const person = normalize(this.sessionPerson(session));
    if (!person) throw failure("Sign in to this server first", 401);
    const tag = appTag(session);
    const sequence = replay && normalize(replay.person) === person && replay.computerId === tag ? replay.sequence : undefined;
    const wake = () => this.power.update(person, tag, sequence);
    const key = DesktopBridges.key(session, registration.id);
    const old = this.bridges.get(key);
    if (old) {
      const seen = old.seen;
      this.authorize(registration.id, session, secret);
      this.handoffs.offline(person, tag, seen);
      old.registration = registration; old.seen = this.now();
      const power = wake();
      this.returnSleepWork(old, tag);
      return power;
    }
    this.reap();
    // The other names of this computer (2026-12-06): the ones its app says it
    // had, and the ones its own app install connected under before (an older
    // app sends no aliases: its rows are known by the session that left them).
    const others = new Set((registration.aliases ?? []).map(hostKey));
    for (const [stored, device] of this.known) if (device.app === tag && stored.startsWith(`${person}\n`)) others.add(stored.slice(person.length + 1));
    // One bridge per desktop session: a new id from the same session
    // replaces its earlier one (an app restart), never another session's.
    for (const [stale, entry] of this.bridges) {
      if (entry.session !== session) continue;
      if (entry.person === person) others.add(hostKey(entry.registration.name));
      this.drop(stale, entry, "Your desktop app reconnected. An action in flight may have completed; check before repeating it.");
    }
    others.delete(hostKey(registration.name));
    // A computer of theirs connected right now under one of those names, from
    // another session, is another computer: its row stays its own.
    for (const entry of this.bridges.values()) {
      if (entry.person === person && this.online(entry)) others.delete(hostKey(entry.registration.name));
    }
    // What is left is this computer under an older name: its leftover
    // registrations go, and its row folds into this one (one computer, one row).
    for (const [stale, entry] of this.bridges) {
      if (entry.person === person && others.has(hostKey(entry.registration.name))) this.drop(stale, entry, DESKTOP_BRIDGE_MESSAGES.offline);
    }
    for (const other of others) this.fold(person, other, registration.name);
    if (this.bridges.size >= TOTAL) throw failure("Too many connected desktops", 503);
    const at = this.now();
    const bridge: Bridge = { registration, session, person, secret, seen: at, connectedAt: at, jobs: new Map(), polls: 0 };
    this.bridges.set(key, bridge);
    this.remember(bridge);
    // The edge a replay brings is accepted first: its bundle returns at once.
    const power = wake();
    this.returnSleepWork(bridge, tag);
    return power;
  }

  /** #8850: return only this person's files for this computer through
   * ordinary access checks. Older apps get an update notice in chat. */
  private returnSleepWork(bridge: Bridge, computerId: string): void {
    const person = bridge.person;
    this.handoffs.connected(person, computerId, bridge.session, (session) => normalize(this.sessionPerson(session)) !== person);
    this.handoffs.deliver(this.delivery(bridge, computerId));
  }

  private delivery(bridge: Bridge, computerId: string): LidDelivery {
    const person = bridge.person;
    return {
      chunked: bridge.registration.capabilities.chunkedReturn === true,
      updateRequired: bridge.registration.capabilities.exclusiveWrite !== true,
      wakeId: this.handoffs.wakeId(person, computerId, this.now(), ONLINE_MS),
      person, computerId, computer: this.nameOf(bridge), platform: bridge.registration.platform,
      access: () => this.accessOf(person, bridge.registration.name),
      send: async (operation, context) => {
        // Returns are serialized per computer. Ordinary jobs can still occupy every slot.
        while (bridge.jobs.size >= MAX_QUEUED) {
          await new Promise<void>(resolve => { bridge.onSpace = resolve; });
        }
        if (operation.action === "read_file" && bridge.registration.capabilities.returnRead) operation = { ...operation, returnRead: true };
        return this.request(person, operation, () => true, undefined, bridge.registration.id, context);
      },
    };
  }

  private kept(person: string, threadId: string) {
    const devices = this.devices(person);
    return this.handoffs.entries(person, threadId, id => {
      const device = devices.find(d => d.computerId === id);
      const bridge = this.returnBridge(person, id);
      return device && { ...device, legacy: !!bridge && !bridge.registration.capabilities.exclusiveWrite, blocked: device.access === "never" };
    });
  }

  private returnBridge(person: string, id: string) {
    return [...this.bridges.values()].find(b => b.person === person && appTag(b.session) === id && this.online(b));
  }

  keptFiles(person: string, threadId: string) {
    return this.kept(person, threadId).map(entry => entry.view);
  }

  keptContent(person: string, threadId: string, id: string) {
    return this.kept(person, threadId).find(entry => entry.view.id === id)?.content();
  }

  changeKept(person: string, threadId: string, ids: string[], action: "retry" | "saved" | "remove") {
    const batches: ReturnBatches = new Map();
    return changeEntries(this.kept(person, threadId), ids, action, this.handoffs.returnHost, (directory, computerId, paths) => {
      const bridge = this.returnBridge(person, computerId);
      if (bridge?.registration.capabilities.exclusiveWrite) this.handoffs.retry(this.delivery(bridge, computerId), directory, paths, batches);
    });
  }

  /** One computer, one row (2026-12-06): the row a computer had under another
   * name (`from`, a host key) becomes part of its row under `into`. macOS
   * renames a computer on the network ("name.localdomain", "name.local"), and
   * each name used to be a computer of its own, back at Always allow. The
   * stricter access level of the two rows stays, so folding never opens a
   * computer the person closed on either (D-20261129-009); the name they gave
   * it follows it; the old name's Apple apps go (the app reports its own). */
  private fold(person: string, from: string, into: string): void {
    const target = hostKey(into);
    if (!from || from === target) return;
    const old = this.known.get(`${person}\n${from}`);
    if (old) {
      const before = this.known.get(`${person}\n${target}`);
      const access = stricterAccess(old.access ?? "always", before?.access ?? "always");
      const { access: _previous, ...rest } = before ?? { name: into, platform: old.platform, lastSeenAt: old.lastSeenAt };
      this.known.set(`${person}\n${target}`, { ...rest, lastSeenAt: Math.max(rest.lastSeenAt, old.lastSeenAt), ...(access === "always" ? {} : { access }) });
      this.known.delete(`${person}\n${from}`);
      this.saveDevices();
    }
    const label = this.labels.get(`${person}\nhost:${from}`);
    if (label !== undefined) {
      if (!this.labels.has(`${person}\nhost:${target}`)) this.labels.set(`${person}\nhost:${target}`, label);
      this.labels.delete(`${person}\nhost:${from}`);
      this.saveLabels();
    }
    let apps = false;
    for (const table of [this.macApps, this.macAppToolNames] as Map<string, unknown>[]) {
      for (const stored of table.keys()) {
        if (stored.startsWith(`${person}\n`) && hostKey(stored.slice(person.length + 1)) === from) apps = table.delete(stored) || apps;
      }
    }
    if (apps) this.saveMacApps();
    this.orders.fold(person, from, target);
  }

  private drop(key: string, entry: Bridge, message: string) {
    this.handoffs.offline(entry.person, appTag(entry.session), entry.seen);
    this.bridges.delete(key); entry.wake?.();
    if (this.known.has(`${entry.person}\n${hostKey(entry.registration.name)}`)) this.remember(entry);
    for (const job of entry.jobs.values()) this.finish(entry, job, failure(message));
  }

  private reap() {
    for (const [key, entry] of this.bridges) {
      if (normalize(this.sessionPerson(entry.session)) !== entry.person) this.drop(key, entry, DESKTOP_BRIDGE_MESSAGES.offline);
      else if (entry.jobs.size === 0 && this.now() - entry.seen > 24 * 60 * 60_000) { this.handoffs.offline(entry.person, appTag(entry.session), entry.seen); this.bridges.delete(key); this.remember(entry); }
    }
  }

  /** Live, authenticated and still the same person. */
  private online(entry: Bridge) {
    return normalize(this.sessionPerson(entry.session)) === entry.person && this.now() - entry.seen < ONLINE_MS;
  }

  private authorize(id: string, session: string, secret: string) {
    const key = DesktopBridges.key(session, id);
    const entry = this.bridges.get(key);
    const ok = entry && /^[a-f0-9]{64}$/.test(secret) && timingSafeEqual(Buffer.from(secret), Buffer.from(entry.secret));
    if (!entry || !ok) throw failure("This desktop is not connected or not authorized", 403);
    // The session must still be signed in as the person who connected: a
    // relay for anyone else is refused, and the bridge is closed.
    if (normalize(this.sessionPerson(session)) !== entry.person) {
      this.drop(key, entry, DESKTOP_BRIDGE_MESSAGES.offline);
      throw failure("This desktop is signed in as someone else now; connect again", 403);
    }
    return entry;
  }

  /** Whether `id` is registered by this session with this secret, and the
   * session is still that person (the tunnel's check). */
  owns(id: string, session: string, secret: string): boolean {
    try { this.authorize(id, session, secret); return true; } catch { return false; }
  }

  /** The desktop a person's bots use right now: their most recently
   * connected online desktop. */
  private preferredHosts(person: string): string[] | null {
    return orderHosts(this.orders.get(person), this.devices(person));
  }

  /** The order the person saved, or null until they move a row. */
  orderOf(person: string | null): string[] | null {
    const key = normalize(person);
    return key ? this.orders.get(key) : null;
  }

  /** Save the person's order. A computer they do not own is refused. */
  setOrder(person: string | null, order: readonly string[]): string[] {
    const key = normalize(person);
    if (!key) throw failure("Sign in to this server first", 401);
    return this.orders.set(key, order, new Set(this.devices(key).filter((device) => device.kind === "computer").map((device) => device.key)));
  }

  current(person: string | null): DesktopBridgeRegistration | null {
    const key = normalize(person);
    if (!key) return null;
    const ranked = firstRanked(this.preferredHosts(key), this.bridges.values(), (entry, host) => entry.person === key && this.online(entry) && hostKey(entry.registration.name) === host && this.accessOf(key, entry.registration.name) !== "never");
    if (ranked !== undefined) return ranked?.registration ?? null;
    let best: Bridge | null = null;
    for (const entry of this.bridges.values()) {
      if (entry.person !== key || !this.online(entry) || this.accessOf(key, entry.registration.name) === "never") continue;
      if (!best || entry.connectedAt > best.connectedAt) best = entry;
    }
    return best?.registration ?? null;
  }

  connected(person: string | null): boolean { return this.current(person) !== null; }

  /** M-20261207-063: the desktop the person's bots use right now may be used
   * with nobody there to answer a card (Always allow): a routine starts there. */
  unattended(person: string | null): boolean {
    const key = normalize(person);
    if (!key) return false;
    const order = this.orders.get(key);
    if (order) return routineUsesComputer(order, this.devices(key).flatMap((device) => device.access ? [{ key: device.key, online: device.online, access: device.access, lastSeenAt: device.lastSeenAt }] : []));
    const desktop = this.current(person);
    return desktop !== null && this.accessOf(key, desktop.name) === "always";
  }

  /** The desktop a turn works on when it picked one of the person's computers
   * by name (M-20261129-036): their live desktop id for that computer. No
   * `key`, or a computer they dropped from their list: their usual desktop, as
   * before. A computer they named that is not connected gives the offline
   * token, so `request` answers "that computer is not connected" rather than
   * running the work on another of theirs: "on my Mac" means that Mac. */
  deviceIdFor(person: string | null, key: string | null | undefined): string | undefined {
    if (!key) return undefined;
    const device = this.devices(person).find((entry) => entry.key === hostKey(key));
    if (!device) return undefined;
    return device.online && device.desktopId ? device.desktopId : DESKTOP_DEVICE_OFFLINE;
  }

  localVmKeys(person: string | null): Set<string> { // keys only, never a wake
    const key = normalize(person);
    const keys = new Set<string>();
    if (key) for (const entry of this.bridges.values()) if (entry.person === key && entry.registration.capabilities.localVm) keys.add(hostKey(entry.registration.name));
    return keys;
  }
  /** What a person sees about their own desktops. No secret, no session. */
  status(person: string | null): DesktopBridgeStatus[] {
    const key = normalize(person);
    if (!key) return [];
    this.reap();
    return [...this.bridges.values()].filter(entry => entry.person === key).map(entry => ({
      id: entry.registration.id, name: this.nameOf(entry), platform: entry.registration.platform,
      online: this.online(entry), busy: entry.jobs.size > 0, lastSeenAt: entry.seen, capabilities: { ...entry.registration.capabilities },
      ...(entry.system ? { system: { ...entry.system } } : {}),
      access: this.accessOf(key, entry.registration.name),
    }));
  }

  /** The person's computers, live or remembered, one per computer name:
   * the one this session runs on first, then online ones, then the most
   * recently seen. `session`: the asking app's session (this PC). */
  devices(person: string | null, session?: string): MyDevice[] {
    const key = normalize(person);
    if (!key) return [];
    this.reap();
    const byHost = new Map<string, MyDevice>();
    for (const entry of this.bridges.values()) {
      if (entry.person !== key) continue;
      const host = hostKey(entry.registration.name);
      const online = this.online(entry);
      const current = session !== undefined && entry.session === session;
      const before = byHost.get(host);
      // the live registration wins over a stale one of the same computer
      if (before && !current && (before.current || (before.online && !online) || (before.online === online && before.lastSeenAt >= entry.seen))) continue;
      byHost.set(host, {
        computerId: appTag(entry.session), powerState: this.power.state(key, appTag(entry.session), online, this.now()),
        key: host, name: this.nameOf(entry), kind: "computer", platform: entry.registration.platform, online, lastSeenAt: entry.seen,
        access: this.accessOf(key, entry.registration.name), current: current || Boolean(before?.current), desktopId: entry.registration.id,
      });
    }
    for (const [stored, device] of this.known) {
      if (!stored.startsWith(`${key}\n`)) continue;
      const host = stored.slice(key.length + 1);
      if (byHost.has(host)) continue;
      byHost.set(host, {
        computerId: device.app, powerState: this.power.state(key, device.app, false, this.now()),
        key: host, name: this.labels.get(`${key}\nhost:${host}`) ?? device.name, kind: "computer", platform: device.platform, online: false,
        lastSeenAt: device.lastSeenAt, access: device.access ?? "always", current: false, desktopId: null,
      });
    }
    return [...byHost.values()].sort((a, b) => Number(b.current) - Number(a.current) || Number(b.online) - Number(a.online) || b.lastSeenAt - a.lastSeenAt);
  }

  /** Set what the person's bots may do with one of their computers, named by
   * its id, its name or its computer name (online or remembered). */
  setAccess(person: string | null, which: string, access: DeviceAccess): { key: string; access: DeviceAccess } {
    const key = normalize(person);
    if (!key) throw failure("Sign in to this server first", 401);
    if (!isDeviceAccess(access)) throw failure("access is always, ask or never", 400, "device_access");
    const wanted = which.trim().toLowerCase();
    const device = this.devices(key).find((entry) => entry.desktopId === which.trim() || entry.key === wanted || entry.name.toLowerCase() === wanted);
    if (!device) throw failure("That computer is not in your list", 404, "computer_unknown");
    const stored = `${key}\n${device.key}`;
    const before = this.known.get(stored) ?? { name: device.name, platform: device.platform, lastSeenAt: device.lastSeenAt };
    const { access: _previous, ...rest } = before;
    this.known.set(stored, access === "always" ? rest : { ...rest, access });
    this.saveDevices();
    return { key: device.key, access };
  }

  /** The person's computer named by `which` (its id, or its name, upper or
   * lower case), among the ones this server knows. */
  private pick(person: string, which: string): Bridge[] {
    const wanted = which.trim();
    if (!wanted) throw failure("Name the computer", 400, "computer_missing");
    const mine = [...this.bridges.values()].filter(entry => entry.person === person);
    const byId = mine.filter(entry => entry.registration.id === wanted);
    const found = byId.length ? byId : mine.filter(entry => [this.nameOf(entry), entry.registration.name].some(name => name?.toLowerCase() === wanted.toLowerCase()));
    if (found.length === 0) throw failure("That computer is not in your list", 404, "computer_unknown");
    if (new Set(found.map(entry => entry.registration.id)).size > 1) throw failure("Several computers have that name; use another name or its id", 409, "computer_ambiguous");
    return found;
  }

  /** Give a computer of the person's another name (1 to 120 characters). */
  rename(person: string | null, which: string, name: string): { id: string; name: string } {
    const key = normalize(person);
    if (!key) throw failure("Sign in to this server first", 401);
    const label = name.trim();
    if (label.length < 1 || label.length > 120 || !NO_CONTROL.test(label)) throw failure("A computer's name is 1 to 120 characters", 400, "computer_name");
    this.reap();
    const picked = this.pick(key, which)[0]!;
    const id = picked.registration.id;
    this.labels.set(`${key}\n${id}`, label);
    this.labels.set(`${key}\nhost:${hostKey(picked.registration.name)}`, label);
    this.saveLabels();
    return { id, name: label };
  }

  /** Account deletion: every computer remembered for this person, its names,
   * apps, power record and order. A live bridge of theirs is dropped. */
  forgetPerson(person: string): void {
    const who = normalize(person);
    if (!who) return;
    for (const [bridgeKey, entry] of this.bridges) if (entry.person === who) this.drop(bridgeKey, entry, DESKTOP_BRIDGE_MESSAGES.offline);
    const prefix = `${who}\n`;
    for (const map of [this.labels, this.known, this.macApps, this.macAppToolNames]) {
      for (const key of map.keys()) if (key.startsWith(prefix)) map.delete(key);
    }
    this.removals.delete(who);
    this.saveLabels();
    this.saveDevices();
    this.saveMacApps();
    this.power.forgetPerson(who);
    this.orders.forgetPerson(who);
    this.handoffs.forgetPerson(who);
  }

  /** A conversation is deleted: the work a sleep left for it goes with it. */
  forgetThread(threadId: string): void {
    this.handoffs.forgetThread(threadId);
  }

  /** Take a computer off the person's list. Refused while it is online (it
   * would be back on its next poll), and at most 10 a minute. */
  remove(person: string | null, which: string): { id: string } {
    const key = normalize(person);
    if (!key) throw failure("Sign in to this server first", 401);
    this.reap();
    let found: Bridge[];
    try { found = this.pick(key, which); } catch (error) {
      // a computer only remembered (app closed past the reap, or a restart)
      const wanted = which.trim().toLowerCase();
      const remembered = (error as { code?: string }).code === "computer_unknown"
        ? this.devices(key).find((device) => device.desktopId === null && (device.key === wanted || device.name.toLowerCase() === wanted)) : undefined;
      if (!remembered) throw error;
      this.known.delete(`${key}\n${remembered.key}`); this.saveDevices();
      if (this.labels.delete(`${key}\nhost:${remembered.key}`)) this.saveLabels();
      this.orders.remove(key, remembered.key);
      return { id: remembered.key };
    }
    if (found.some(entry => this.online(entry))) throw failure("A computer cannot be removed while it is online", 409, "computer_online");
    const at = this.now();
    const recent = (this.removals.get(key) ?? []).filter(time => at - time < 60_000);
    if (recent.length >= 10) throw failure("Too many removals; try again in a minute", 429, "computer_rate");
    this.removals.set(key, [...recent, at]);
    const id = found[0]!.registration.id;
    for (const [bridgeKey, entry] of this.bridges) if (entry.person === key && entry.registration.id === id) this.drop(bridgeKey, entry, DESKTOP_BRIDGE_MESSAGES.offline);
    const removedHost = hostKey(found[0]!.registration.name);
    if ([this.labels.delete(`${key}\n${id}`), this.labels.delete(`${key}\nhost:${removedHost}`)].some(Boolean)) this.saveLabels();
    if (this.known.delete(`${key}\n${removedHost}`)) this.saveDevices();
    this.orders.remove(key, removedHost);
    this.macAppToolNames.delete(`${key}\n${found[0]!.registration.name}`);
    if (this.macApps.delete(`${key}\n${found[0]!.registration.name}`)) this.saveMacApps();
    return { id };
  }

  /** Rotate one computer's bridge secret (#8610): the secret it uses now
   * stops working at once, the bridge drops with its jobs (the next call from
   * that computer is refused), and its desktop app reconnects on its own with
   * a fresh secret of its own. Other computers are untouched. */
  rotate(person: string | null, which: string): { id: string; session: string } {
    const key = normalize(person);
    if (!key) throw failure("Sign in to this server first", 401);
    this.reap();
    const picked = this.pick(key, which)[0]!;
    for (const [bridgeKey, entry] of this.bridges) {
      if (entry.person === key && entry.registration.id === picked.registration.id) {
        this.drop(bridgeKey, entry, DESKTOP_BRIDGE_MESSAGES.rotated);
      }
    }
    return { id: picked.registration.id, session: picked.session };
  }

  /** Every connected desktop and its person, for the organization admin
   * API's Computers (2026-10-11): what a desktop is called, its platform,
   * whether it is online and when it was last seen. No secret, no session,
   * no system facts. */
  inventory(): Array<{ person: string; id: string; name: string; platform: string; online: boolean; lastSeenAt: number; localVm: boolean; version: string | null }> {
    this.reap();
    return [...this.bridges.values()].map(entry => ({
      person: entry.person, id: entry.registration.id, name: this.nameOf(entry), platform: entry.registration.platform,
      online: this.online(entry), lastSeenAt: entry.seen, localVm: entry.registration.capabilities.localVm, version: entry.registration.version ?? null,
    }));
  }

  /** The desktop's coarse system facts, for its own person only. */
  setSystem(id: string, session: string, secret: string, system: DesktopSystemInfo): void {
    const entry = this.authorize(id, session, secret);
    entry.system = system;
  }

  /** `listening`: the desktop's request is still open. A poll the desktop
   * gave up on (app closed, network gone) does not count as seen. */
  async poll(id: string, session: string, secret: string, wait = POLL_MS, listening: () => boolean = () => true) {
    const entry = this.authorize(id, session, secret);
    if (entry.wake) throw failure("A poll is already running for this desktop");
    entry.seen = this.now();
    const next = () => {
      for (const job of entry.jobs.values()) {
        if (!job.active()) { this.finish(entry, job, failure(DESKTOP_BRIDGE_MESSAGES.ended)); continue; }
        if (!job.sent && this.accessOf(entry.person, entry.registration.name) === "never") { this.finish(entry, job, failure(DESKTOP_BRIDGE_MESSAGES.never, 403, "access_never")); continue; } // set while it waited
        if (!job.sent) { job.sent = true; return { id: job.id, operation: job.operation }; }
      }
      return null;
    };
    const queued = next(); if (queued) return queued;
    // A parked poll counts while it waits: an unsent call is not "not taken"
    // while one waits for a job of this computer (D-20261207-056).
    entry.polls++;
    try { await new Promise<void>(r => { const t = setTimeout(() => { entry.wake = undefined; r(); }, wait); entry.wake = () => { clearTimeout(t); entry.wake = undefined; r(); }; }); } finally { entry.polls--; }
    this.authorize(id, session, secret);
    if (!listening()) return null;
    entry.seen = this.now();
    return next();
  }

  /** A job handed to a poll whose desktop was gone before the answer left:
   * it was never seen, so it may be handed out again. */
  requeue(id: string, session: string, secret: string, jobId: string) {
    try {
      const entry = this.authorize(id, session, secret);
      const job = entry.jobs.get(jobId);
      if (job) job.sent = false;
    } catch { /* the bridge is gone; its jobs fail with it */ }
  }

  /** The most the result route reads for `jobId`, which the desktop names in
   * a header before its body: a local model's result (an image, a spoken
   * answer) for a local_model job this desktop is running, else what any
   * result may weigh (an older desktop names none). */
  resultLimit(id: string, session: string, secret: string, jobId: string | undefined): number {
    if (!jobId) return DESKTOP_RESULT_BYTES;
    try {
      const job = this.authorize(id, session, secret).jobs.get(jobId);
      return job?.sent && job.operation.action === "local_model" ? LOCAL_MODEL_RESULT_BYTES : DESKTOP_RESULT_BYTES;
    } catch {
      return DESKTOP_RESULT_BYTES;
    }
  }

  liveJob(id: string, session: string, secret: string, jobId: string) {
    const entry = this.authorize(id, session, secret);
    entry.seen = this.now();
    const job = entry.jobs.get(jobId);
    return job?.sent === true && job.active();
  }

  /** A step of a running job (Local VM creation), for the turn. Bounded,
   * plain text; a job that is not this desktop's, not handed out or no
   * longer wanted is ignored. */
  progress(id: string, session: string, secret: string, jobId: string, message: unknown): boolean {
    const entry = this.authorize(id, session, secret);
    entry.seen = this.now();
    const job = entry.jobs.get(jobId);
    if (!job?.sent || !job.active() || !job.progress || typeof message !== "string") return false;
    // oxlint-disable-next-line no-control-regex
    const clean = message.replace(/[\u0000-\u001f\u007f]+/g, " ").trim().slice(0, 300);
    if (!clean || job.progressCount >= 50) return false;
    job.progressCount++;
    try { job.progress(clean); } catch { /* the turn's display only */ }
    return true;
  }

  async localModelChunk(id: string, session: string, secret: string, jobId: string, value: unknown): Promise<boolean> {
    const entry = this.authorize(id, session, secret);
    const job = entry.jobs.get(jobId);
    if (!job?.sent || !job.active() || job.operation.action !== "local_model" || !job.chat) return false;
    entry.seen = this.now();
    return job.chat.chunk(value);
  }

  complete(id: string, session: string, secret: string, jobId: string, result: unknown) {
    const entry = this.authorize(id, session, secret);
    entry.seen = this.now();
    const job = entry.jobs.get(jobId);
    if (!job || !job.sent) throw failure("This action expired; it will not be replayed");
    this.finish(entry, job, job.active() ? null : failure(DESKTOP_BRIDGE_MESSAGES.ended), result);
  }

  disconnect(id: string, session: string, secret: string, sleepSequence?: number) {
    const entry = this.authorize(id, session, secret);
    entry.seen = this.now();
    // #8850: the drop rejects the open jobs before power.update confirms the
    // sleep edge, so they are held for that edge of this person and computer.
    // Exclude returns and jobs whose turn has already ended.
    if (sleepSequence !== undefined) {
      this.handoffs.hold(entry.person, appTag(session), sleepSequence, [...entry.jobs.values()].filter(job => job.active() && !this.handoffs.isReturn(job.context))
        .map(job => ({ id: job.id, operation: job.operation, platform: entry.registration.platform, sent: job.sent, ...(job.context ? { threadId: job.context.threadId, botId: job.context.botId } : {}) })));
    }
    this.drop(DesktopBridges.key(session, id), entry, "Your desktop app disconnected. An action in flight may have completed; check before repeating it.");
    return this.power.update(entry.person, appTag(session), sleepSequence, entry.seen);
  }

  /** The person signed out or their session ended: close their bridges. */
  closeSession(session: string) {
    for (const [key, entry] of this.bridges) if (entry.session === session) this.drop(key, entry, DESKTOP_BRIDGE_MESSAGES.offline);
  }

  /** One operation on `person`'s own connected desktop. Another person's
   * desktop is never reachable from here: the lookup is by person. With
   * `desktopId` (a person with several computers picking one by its name,
   * from their Computer tab) it is that desktop of theirs or nothing;
   * without it, their most recently connected online desktop. */
  request(person: string | null, operation: DesktopBridgeOperation, active: () => boolean, onProgress?: JobUpdates, desktopId?: string, context?: DeviceAskContext): Promise<unknown> {
    const key = normalize(person);
    if (!key) return Promise.reject(failure("No person asked in this turn, so no one's computer can be used.", 403, "no_person"));
    const ranked = firstRanked(desktopId === undefined ? this.preferredHosts(key) : null, this.bridges.values(), (candidate, host) => candidate.person === key && this.online(candidate) && hostKey(candidate.registration.name) === host && this.accessOf(key, candidate.registration.name) !== "never");
    let entry: Bridge | null = ranked === undefined ? null : ranked;
    if (ranked === undefined) for (const candidate of this.bridges.values()) {
      if (candidate.person !== key || !this.online(candidate)) continue;
      if (desktopId !== undefined && candidate.registration.id !== desktopId) continue;
      // Never allow: not the bots' default computer, and refused when named
      if (desktopId === undefined && this.accessOf(key, candidate.registration.name) === "never") continue;
      if (!entry || candidate.connectedAt > entry.connectedAt) entry = candidate;
    }
    if (!entry && desktopId !== undefined) return Promise.reject(failure(DESKTOP_BRIDGE_MESSAGES.chosenOffline, 409, "not_connected"));
    if (!entry) return Promise.reject(failure(DESKTOP_BRIDGE_MESSAGES.offline, 409, "not_connected"));
    const access = this.accessOf(key, entry.registration.name);
    if (access === "never") return Promise.reject(failure(DESKTOP_BRIDGE_MESSAGES.never, 403, "access_never"));
    if (!entry.registration.capabilities[desktopBridgeCapability(operation.action)]) return Promise.reject(failure(DESKTOP_BRIDGE_MESSAGES.capability, 403, "capability"));
    // A desktop from before the media paths would refuse the request as malformed.
    if (isLocalMediaOperation(operation) && entry.registration.capabilities.localMedia !== true) return Promise.reject(failure(DESKTOP_BRIDGE_MESSAGES.capability, 403, "capability"));
    // A desktop from before the large local chat would refuse it as malformed.
    if (isLargeLocalChat(operation) && entry.registration.capabilities.localChatStream !== true) return Promise.reject(failure(DESKTOP_BRIDGE_MESSAGES.capability, 413, "chat_too_large"));
    if (entry.jobs.size >= MAX_QUEUED) return Promise.reject(failure(DESKTOP_BRIDGE_MESSAGES.busy, 429, "busy"));
    if (!active()) return Promise.reject(failure(DESKTOP_BRIDGE_MESSAGES.ended, 401));
    const chosen = entry;
    // Ask every time: a bot's request waits on the person's card; the
    // person's own request (their Computer tab, no bot) is theirs to make.
    if (access === "ask" && context) {
      return this.askPerson(key, chosen, context).then((allowed) => {
        if (!allowed) throw failure(DESKTOP_BRIDGE_MESSAGES.denied, 403, "access_denied");
        if (!this.online(chosen) || this.bridges.get(DesktopBridges.key(chosen.session, chosen.registration.id)) !== chosen) throw failure(DESKTOP_BRIDGE_MESSAGES.chosenOffline, 409, "not_connected");
        if (this.accessOf(key, chosen.registration.name) === "never") throw failure(DESKTOP_BRIDGE_MESSAGES.never, 403, "access_never");
        if (!active()) throw failure(DESKTOP_BRIDGE_MESSAGES.ended, 401);
        return this.enqueue(chosen, operation, active, onProgress, context);
      });
    }
    return this.enqueue(chosen, operation, active, onProgress, context);
  }

  /** The person's card for a computer on Ask every time. */
  private askPerson(person: string, chosen: Bridge, context: DeviceAskContext): Promise<boolean> {
    const hook = this.askHook;
    if (!hook) return Promise.resolve(false);
    const device = { id: `${person}/${hostKey(chosen.registration.name)}`, name: this.nameOf(chosen) };
    let answer = context.answers?.get(device.id);
    if (!answer) {
      answer = hook({ person, device, context: { botId: context.botId, threadId: context.threadId } });
      context.answers?.set(device.id, answer);
    }
    return answer;
  }

  /** The rule of that computer of the person's; "never" for one that is not
   * theirs or not connected. */
  accessFor(person: string | null, desktopId: string | null): DeviceAccess {
    const key = normalize(person);
    const entry = key && desktopId ? this.onlineDesktop(key, desktopId) : undefined;
    return key && entry ? this.accessOf(key, entry.registration.name) : "never";
  }

  private onlineDesktop(person: string, desktopId: string): Bridge | undefined {
    return [...this.bridges.values()].find((one) => one.person === person && one.registration.id === desktopId && this.online(one));
  }

  /** May this bot open a connection through that computer of the person's: the
   * same rule and the same card as an action on it. */
  allows(person: string | null, desktopId: string | null, context: DeviceAskContext): Promise<boolean> {
    const key = normalize(person);
    const entry = key && desktopId ? this.onlineDesktop(key, desktopId) : undefined;
    if (!key || !entry) return Promise.resolve(false);
    const access = this.accessFor(key, desktopId);
    return access === "ask" ? this.askPerson(key, entry, context) : Promise.resolve(access === "always");
  }

  private enqueue(bridge: Bridge, operation: DesktopBridgeOperation, active: () => boolean, onProgress?: JobUpdates, context?: DeviceAskContext): Promise<unknown> {
    // The app may have changed while the person answered a return card.
    const caps = bridge.registration.capabilities;
    if ((operation.exclusive && !caps.exclusiveWrite) || (operation.transfer && !caps.chunkedReturn)) {
      return Promise.reject(failure(DESKTOP_BRIDGE_MESSAGES.capability, 403, "capability"));
    }
    const timeoutMs = Math.min(660_000, ((operation.timeout_seconds ?? 120) + 60) * 1000);
    const unknown = "Your computer did not answer in time. The action's outcome is unknown; check before repeating it.";
    const id = randomUUID();
    const request = new Promise<unknown>((resolve, reject) => {
      const job: Job = { id, operation, active, sent: false, resolve, reject, progress: typeof onProgress === "function" ? onProgress : undefined, chat: typeof onProgress === "object" ? onProgress : undefined, progressCount: 0, cancel: () => {}, ...(context ? { context } : {}) };
      job.cancel = armDesktopDeadline({ timeoutMs, sent: () => job.sent, watching: () => bridge.jobs.has(job.id) && (bridge.polls > 0 || bridge.jobs.size > 1), onNotTaken: () => this.finish(bridge, job, this.accessOf(bridge.person, bridge.registration.name) === "never" ? failure(DESKTOP_BRIDGE_MESSAGES.never, 403, "access_never") : failure("Your computer did not take this action. It looks offline. Nothing ran.", 409, "not_taken")), onUnknown: () => this.finish(bridge, job, failure(unknown)) });
      bridge.jobs.set(id, job); bridge.wake?.();
    });
    return context?.waitForReturn && operation.action === "write_file" ? this.handoffs.turns.track(id, bridge.person, context.threadId, active, request) : request;
  }

  close() {
    this.handoffs.turns.cancel(() => true);
    for (const [key, entry] of this.bridges) this.drop(key, entry, "The server is stopping. Check any action in flight before repeating it.");
  }

  private finish(entry: Bridge, job: Job, error: Error | null, result?: unknown) {
    job.cancel();
    if (!entry.jobs.delete(job.id)) return;
    entry.onSpace?.();
    delete entry.onSpace;
    if (error) job.reject(error); else job.resolve(result);
  }
}

export { resolveBotWorkplace, type WorkplaceDecision, type WorkplaceReason, type WorkplaceTarget } from "./workplace-decision.ts";
export { createLidReturnHost } from "./lid-return-host.ts";
