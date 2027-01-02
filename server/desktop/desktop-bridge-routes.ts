// HTTP side of the desktop bridge (organization server, and paired desktops
// on a solo hosted workspace, #4856). The desktop app, signed in to this
// server as a person, connects out:
//
//   POST /api/desktop-bridge/connect                 register this desktop
//   POST /api/desktop-bridge/<id>/poll|lease|progress|result|disconnect
//   GET  /api/desktop-bridge/<id>/tunnel   (WebSocket) network egress
//   GET  /api/me/desktop-bridge            the person's own status + activity
//   POST /api/desktop-bridge/<id>/system   coarse OS, CPU, memory, disk facts
//   POST /api/desktop-bridge/<id>/mac-apps { on: [...], tools?: [...] }: the Apple apps On in
//                                          the desktop's Plugins > This Mac
//   POST /api/me/desktop-bridge/computers/rename|remove|rotate
//                                          { computer: id or name, name? }: the person's
//                                          other computers (remove: offline only;
//                                          rotate: revokes this computer's bridge key)
//   POST /api/me/desktop-bridge/local-vm   the person's own Local VM through
//                                          their desktop: { action: status|start }
//   GET/PUT /api/me/local-models           this person's expose and share switches
//   GET/POST /api/me/local-models/pull     their local model downloads
//                                          (server/desktop/local-model-transfers.ts)
//   POST /api/desktop-bridge/<id>/local-models
//                                          catalog the desktop probed (ids only)
//
// Every call is the session's own person: the person is read from the
// session, never from the body, and a private secret (x-sagax-bridge-secret,
// held by the desktop's main process only) binds poll and results to the
// exact desktop that registered.
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { appendFileSync, existsSync, readFileSync, renameSync, statSync } from "node:fs";
import type { IncomingMessage, Server } from "node:http";
import { z } from "zod";
import { Socket } from "node:net";
import type { Duplex } from "node:stream";

import { localVmDesktopSpec } from "../computer/container-computer.ts";
import { DESKTOP_RESULT_BYTES, desktopBridgeRegistration, desktopSystemInfo, isDeviceAccess, type DesktopBridgeOperation, type DesktopBridges, type MyDevice } from "./desktop-bridge.ts";
import { OWN_MCP_HEADER, OWN_PERSONAL_MCP, type DesktopTunnels } from "./desktop-egress.ts";
import type { DesktopTerminals } from "./desktop-terminal.ts";
import type { DesktopLocalModelView } from "./desktop-local-models.ts";
import { personKey } from "../request-speaker.ts";
import type { RequestAuth } from "../auth/request-auth.ts";
import { PASS, type RouteHandler } from "../routes/table.ts";
import { LocalModelTransfers, type TransferSettings } from "./local-model-transfers.ts";

const connectBody = desktopBridgeRegistration.extend({
  sleepReplay: z.object({ person: z.string(), computerId: z.string(), sequence: z.number().int().positive() }).optional(),
});
const ID_ROUTE = /^\/api\/desktop-bridge\/([0-9a-f-]{36})\/(poll|lease|progress|result|disconnect|system|mac-apps)$/;
const LOCAL_VM_ROUTE = "/api/me/desktop-bridge/local-vm";
/** Settings > Computer > Other computers: rename or remove one of the person's computers. */
const COMPUTER_ROUTE = /^\/api\/me\/desktop-bridge\/computers\/(rename|remove|rotate|access|order)$/;
const LOCAL_MODELS_ROUTE = "/api/me/local-models";
/** GAP-5a (#9211): the person's local model downloads on their own computer
 * (server/desktop/local-model-transfers.ts). GET lists them, POST starts one. */
const LOCAL_MODEL_PULL_ROUTE = "/api/me/local-models/pull";
const LOCAL_MODELS_PUBLISH = /^\/api\/desktop-bridge\/([0-9a-f-]{36})\/local-models$/;
/** What the person's Computer tab may ask of their own Local VM. */
const LOCAL_VM_ACTIONS: Record<string, DesktopBridgeOperation["action"]> = {
  status: "vm_status", start: "vm_start", stop: "vm_stop", pause: "vm_pause", resume: "vm_resume",
  setup: "vm_setup", install: "vm_install", screenshot: "vm_screenshot",
};
const TUNNEL_ROUTE = /^\/api\/desktop-bridge\/([0-9a-f-]{36})\/tunnel$/;
/** The person's app calling back for an in-chat terminal (server/desktop/desktop-terminal.ts). */
const TERMINAL_ROUTE = /^\/api\/desktop-bridge\/([0-9a-f-]{36})\/terminal\/([a-f0-9]{48})$/;

/** The desktop bridge answers these upgrades itself (tunnel, terminal). */
export function isDesktopTunnelPath(path: string): boolean {
  return TUNNEL_ROUTE.test(path) || TERMINAL_ROUTE.test(path);
}

export interface BridgeAuditEntry {
  at: number;
  person: string;
  botId?: string;
  threadId?: string;
  /** Where it ran: "user-desktop" (their computer) or "direct". */
  target: string;
  /** Which of the person's computers (#8611): a desktop id. Absent on rows
   * written before this, and on "direct" and "user-sandbox" rows. */
  computer?: string;
  kind: "tool" | "network" | "connect";
  /** A tool's action, or "host:port" for the network (never content). */
  detail: string;
  ok: boolean;
  error?: string;
}

/** Append-only audit of what bots did on, and through, people's computers.
 * Bounded: rotates once at 5 MB (one previous file kept). */
export function createBridgeAudit(file: string) {
  const MAX = 5 * 1024 * 1024;
  return {
    record(entry: Omit<BridgeAuditEntry, "at">): void {
      try {
        if (existsSync(file) && statSync(file).size > MAX) renameSync(file, `${file}.1`);
        appendFileSync(file, `${JSON.stringify({ at: Date.now(), ...entry, error: entry.error?.slice(0, 300) })}\n`, { mode: 0o600 });
      } catch { /* the audit never stops a tool */ }
    },
    recent(person: string, limit = 25): BridgeAuditEntry[] {
      const key = person.trim().toLowerCase();
      try {
        const lines = readFileSync(file, "utf8").trimEnd().split("\n").slice(-2000);
        const out: BridgeAuditEntry[] = [];
        for (let index = lines.length - 1; index >= 0 && out.length < limit; index--) {
          try {
            const entry = JSON.parse(lines[index]!) as BridgeAuditEntry;
            if (entry.person === key) out.push(entry);
          } catch { /* skip */ }
        }
        return out;
      } catch {
        return [];
      }
    },
  };
}
export type BridgeAudit = ReturnType<typeof createBridgeAudit>;

/** #8611: a row about the person's desktop that does not name a computer of
 * its own is tagged with the desktop the person has connected now, so the
 * journal can be shown per computer. A row that already names one, and every
 * other target, passes through untouched. */
export function withCurrentComputer(entry: Omit<BridgeAuditEntry, "at">, currentDesktopId: string | undefined): Omit<BridgeAuditEntry, "at"> {
  if (entry.computer || entry.target !== "user-desktop" || !currentDesktopId) return entry;
  return { ...entry, computer: currentDesktopId };
}

type PhonesOf = (person: string) => Array<{ name: string; subtitle?: string; platform: string; lastSeenAt: number; online: boolean }>;

/** Whose computers a request reads: an organization server's Pulsatrix
 * principal, a solo paired workspace's person key; undefined for anything
 * that is not a signed-in session. */
export function bridgePerson(auth: RequestAuth, organization: boolean): string | undefined {
  if (auth.kind !== "session") return undefined;
  return organization ? auth.session.principalId?.trim().toLowerCase() : personKey(auth.session);
}

/** The person's devices: their computers, this session's first, then their
 * phones (presence only, access null). One list for GET /api/me/desktop-bridge
 * and the profile summary. */
export function listMyDevices(bridges: DesktopBridges, phones: PhonesOf | undefined, person: string, session: string): MyDevice[] {
  return [
    ...bridges.devices(person, session),
    ...(phones?.(person) ?? []).map((phone, index): MyDevice => ({
      key: `phone-${index}`,
      name: phone.name,
      ...(phone.subtitle ? { subtitle: phone.subtitle } : {}),
      kind: "phone",
      platform: phone.platform,
      online: phone.online,
      lastSeenAt: phone.lastSeenAt,
      access: null,
      current: false,
      desktopId: null,
    })).sort((a, b) => Number(b.online) - Number(a.online) || b.lastSeenAt - a.lastSeenAt),
  ];
}

export function createDesktopBridgeRoutes(deps: {
  organization: () => boolean;
  bridges: DesktopBridges;
  tunnels: DesktopTunnels;
  audit: BridgeAudit;
  /** The person's workplace preference as the server applies it. */
  workplace: (person: string) => unknown;
  /** This person's Mac models. Absent in tests that only exercise the Local VM. */
  localModels?: {
    read(person: string): TransferSettings;
    update(person: string, body: unknown): { ok: true; value: unknown } | { ok: false; error: string } | Promise<{ ok: true; value: unknown } | { ok: false; error: string }>;
    prepare?(person: string): unknown | Promise<unknown>;
    publish(person: string, body: unknown, desktopId?: string): { ok: true } | { ok: false; error: string };
  };
  /** The person's phones with Sagax (push registrations): listed among their
   * devices for presence only, bots never use them. */
  phones?: PhonesOf;
}): RouteHandler {
  const { localModels } = deps;
  const localModelTransfers = localModels
    ? new LocalModelTransfers(deps.bridges, (person) => localModels.read(person))
    : undefined;
  // A pull POST waits on the endpoint's next probe (the desktop's tick, or a
  // solo server's own, up to PROBE_WAIT_MS) so the download starts against a
  // catalog that is there, then refreshes the transfer view it reads.
  const PROBE_WAIT_MS = 30_000;
  const probeWait = async (person: string): Promise<DesktopLocalModelView | undefined> => {
    if (!localModelTransfers) return undefined;
    for (let elapsed = 0; elapsed < PROBE_WAIT_MS; elapsed += 250) {
      const view: DesktopLocalModelView | undefined = (await localModels?.prepare?.(person)) as DesktopLocalModelView | undefined ?? localModels?.read(person) as DesktopLocalModelView | undefined;
      if (!view) return undefined;
      if (view.transport === "desktop" && !view.connected) return undefined;
      if (view.endpoints.some((endpoint) => !view.probes.some((probe) => probe.id === endpoint.id && probe.status === "offline"))) return view;
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
    return undefined;
  };
  return async ({ req, res, path, method, auth, json, readBody }) => {
    // Organization and solo hosted workspaces both offer the bridge (#4856).
    // The org probe still gets a quiet 200 so the web app can tell solo from org.
    // Keep this GET check away from LOCAL_MODELS_PUBLISH.exec: the route
    // inventory binds nearby method === guards to that constant (#5585).
    if (!deps.organization() && method === "GET" && path === "/api/me/desktop-bridge" && req.headers["x-sagax-org-probe"] === "1") {
      res.setHeader("cache-control", "no-store");
      return json(res, 200, { offered: true });
    }
    const publishMatch = LOCAL_MODELS_PUBLISH.exec(path);
    const kept = /^\/api\/me\/kept-files\/([a-zA-Z0-9._-]+)(?:\/([a-f0-9]{64}))?$/.exec(path);
    if (!kept && path !== "/api/me/desktop-bridge" && path !== "/api/desktop-bridge/connect" && path !== LOCAL_VM_ROUTE && !COMPUTER_ROUTE.test(path) && path !== LOCAL_MODELS_ROUTE && path !== LOCAL_MODEL_PULL_ROUTE && !publishMatch && !ID_ROUTE.test(path)) return PASS;
    res.setHeader("cache-control", "no-store");
    // Organization: Pulsatrix principal required, same key as before (#4856 review).
    // Solo paired workspace: personKey (principal or legacy hashed session/email).
    const person = bridgePerson(auth, deps.organization());
    if (!person || auth.kind !== "session") {
      return json(res, 403, {
        error: deps.organization() ? "Sign in with Pulsatrix to connect your computer." : "Pair this desktop first.",
        code: deps.organization() ? "identity_perspicax" : "identity_session",
      });
    }
    if (kept) {
      const thread = kept[1]!;
      if (method === "GET") {
        if (!kept[2]) return json(res, 200, { files: deps.bridges.keptFiles(person, thread) });
        const content = deps.bridges.keptContent(person, thread, kept[2]);
        if (!content) return json(res, 404, { error: "File unavailable" });
        res.setHeader("Content-Type", "application/octet-stream");
        res.setHeader("Content-Disposition", "attachment");
        res.setHeader("X-Content-Type-Options", "nosniff");
        await pipeline(Readable.from(content), res);
        return;
      }
      if (method !== "POST" || kept[2]) return json(res, 405, { error: "method not allowed" });
      if (!/^application\/json\b/i.test(String(req.headers["content-type"]))) return json(res, 415, { error: "JSON required" });
      const parsed = z.object({ ids: z.array(z.string()), action: z.enum(["retry", "saved", "remove"]) }).safeParse(await readBody(req));
      if (!parsed.success) return json(res, 400, { error: "Invalid selection" });
      const ok = deps.bridges.changeKept(person, thread, parsed.data.ids, parsed.data.action);
      return json(res, ok ? 200 : 409, { ok });
    }
    if (path === "/api/me/desktop-bridge") {
      if (method !== "GET") return json(res, 405, { error: "method not allowed" });
      return json(res, 200, {
        connected: deps.bridges.connected(person),
        tunnel: deps.tunnels.connected(person),
        networkDesktopId: deps.tunnels.selectedBridge(person),
        routedThisSession: deps.tunnels.routedThisSession(person, auth.session.id),
        desktops: deps.bridges.status(person),
        devices: listMyDevices(deps.bridges, deps.phones, person, auth.session.id),
        order: deps.bridges.orderOf(person),
        workplace: deps.workplace(person),
        // #8611: enough rows for the journal to read per computer
        activity: deps.audit.recent(person, 100),
      });
    }
    if (path === LOCAL_MODELS_ROUTE) {
      if (!deps.localModels) return json(res, 404, { error: `no route: ${method} ${path}` });
      if (method === "GET") {
        const value = deps.localModels.prepare ? await deps.localModels.prepare(person) : deps.localModels.read(person);
        return json(res, 200, value);
      }
      if (method !== "PUT") return json(res, 405, { error: "method not allowed" });
      if (!/^application\/json\b/i.test(String(req.headers["content-type"] ?? ""))) return json(res, 415, { error: "JSON required" });
      const updated = await deps.localModels.update(person, await readBody(req, 64_000));
      if (!updated.ok) return json(res, 400, { error: updated.error });
      const value = deps.localModels.prepare ? await deps.localModels.prepare(person) : updated.value;
      return json(res, 200, value);
    }
    if (path === LOCAL_MODEL_PULL_ROUTE) {
      // GAP-5a (#9211): the person's own downloads only, never a bot's.
      if (!localModelTransfers) return json(res, 404, { error: `no route: ${method} ${path}` });
      if (method === "GET") return json(res, 200, { transfers: localModelTransfers.view(person) });
      if (method !== "POST") return json(res, 405, { error: "method not allowed" });
      if (!/^application\/json\b/i.test(String(req.headers["content-type"] ?? ""))) return json(res, 415, { error: "JSON required" });
      const body = await readBody(req, 8_000);
      const viewed = await probeWait(person);
      if (viewed) localModelTransfers.refresh(person, viewed);
      const started = localModelTransfers.start(person, body);
      if ("error" in started) return json(res, 400, { error: started.error });
      return json(res, 200, { transfer: started.state });
    }
    if (method !== "POST") return json(res, 405, { error: "method not allowed" });
    if (!/^application\/json\b/i.test(String(req.headers["content-type"] ?? ""))) return json(res, 415, { error: "JSON required" });
    const secret = String(req.headers["x-sagax-bridge-secret"] ?? "");
    // A result's size depends on its job, named in a header before the body
    // (a local model's image or speech is larger than any other result).
    const idRoute = ID_ROUTE.exec(path);
    const resultJob = idRoute?.[2] === "result" && typeof req.headers["x-sagax-bridge-job"] === "string" ? req.headers["x-sagax-bridge-job"] : undefined;
    const limit = idRoute?.[2] === "result" ? deps.bridges.resultLimit(idRoute[1]!, auth.session.id, secret, resultJob) : DESKTOP_RESULT_BYTES;
    const body = await readBody(req, limit) as Record<string, unknown> | null;
    const computerRoute = COMPUTER_ROUTE.exec(path);
    if (computerRoute?.[1] === "order") {
      if (!Array.isArray(body?.order) || body.order.some((item) => typeof item !== "string")) return json(res, 400, { error: "order is a list of computer:<name> or cloud", code: "computer_order" });
      try {
        return json(res, 200, { ok: true, order: deps.bridges.setOrder(person, body.order as string[]) });
      } catch (error) {
        const status = Number((error as { status?: number }).status) || 400;
        return json(res, status, { error: (error as Error).message, ...((error as { code?: string }).code ? { code: (error as { code: string }).code } : {}) });
      }
    }
    if (computerRoute) {
      if (typeof body?.computer !== "string") return json(res, 400, { error: "computer must be the id or the name of one of your computers", code: "computer_missing" });
      try {
        if (computerRoute[1] === "rename") {
          if (typeof body.name !== "string") return json(res, 400, { error: "name must be text", code: "computer_name" });
          return json(res, 200, { ok: true, ...deps.bridges.rename(person, body.computer, body.name) });
        }
        if (computerRoute[1] === "access") {
          if (!isDeviceAccess(body.access)) return json(res, 400, { error: "access is always, ask or never", code: "device_access" });
          return json(res, 200, { ok: true, ...deps.bridges.setAccess(person, body.computer, body.access) });
        }
        if (computerRoute[1] === "rotate") {
          const rotated = deps.bridges.rotate(person, body.computer);
          deps.tunnels.closeBridge(rotated.session, rotated.id);
          return json(res, 200, { ok: true, id: rotated.id });
        }
        return json(res, 200, { ok: true, ...deps.bridges.remove(person, body.computer) });
      } catch (error) {
        const status = Number((error as { status?: number }).status) || 400;
        return json(res, status, { error: (error as Error).message, ...((error as { code?: string }).code ? { code: (error as { code: string }).code } : {}) });
      }
    }
    if (path === LOCAL_VM_ROUTE) {
      // The person's own Local VM on their own connected computer, asked by
      // that person from their Computer tab (never a bot, never another's).
      const action = typeof body?.action === "string" && Object.hasOwn(LOCAL_VM_ACTIONS, body.action) ? LOCAL_VM_ACTIONS[body.action] : undefined;
      if (!action) return json(res, 400, { error: `action must be one of ${Object.keys(LOCAL_VM_ACTIONS).join(", ")}` });
      const operation: DesktopBridgeOperation = action === "vm_setup"
        // The server's own hardened recipe (one source of truth); the
        // desktop checks it and fills in its own folder and password.
        ? { action, arguments: { spec: localVmDesktopSpec() } }
        : action === "vm_install"
          ? { action, arguments: { choice: typeof body?.choice === "string" ? body.choice.slice(0, 40) : "" } }
          : { action };
      // A person with several computers names the one they are looking at
      // (its id from GET /api/me/desktop-bridge); without it, the current one.
      const desktopId = typeof body?.desktopId === "string" && /^[0-9a-f-]{36}$/.test(body.desktopId) ? body.desktopId : undefined;
      if (body?.desktopId !== undefined && desktopId === undefined) return json(res, 400, { error: "desktopId must be a desktop id from GET /api/me/desktop-bridge" });
      try {
        return json(res, 200, { result: await deps.bridges.request(person, operation, () => true, undefined, desktopId) });
      } catch (error) {
        const status = (error as { status?: number }).status;
        return json(res, typeof status === "number" && status >= 400 && status < 600 ? status : 502, { error: (error as Error).message, code: (error as { code?: string }).code });
      }
    }
    try {
      if (publishMatch) {
        if (!deps.localModels) return json(res, 404, { error: `no route: ${method} ${path}` });
        if (!deps.bridges.owns(publishMatch[1]!, auth.session.id, secret)) return json(res, 403, { error: "This desktop is not connected as you." });
        const published = deps.localModels.publish(person, body, publishMatch[1]);
        if (!published.ok) return json(res, 400, { error: published.error });
        // GAP-5a (#9211): the catalog a pull verifies against.
        localModelTransfers?.published(person, body);
        return json(res, 200, { ok: true });
      }
      if (path === "/api/desktop-bridge/connect") {
        const parsed = connectBody.safeParse(body);
        if (!parsed.success) return json(res, 400, { error: "Invalid desktop registration" });
        const { sleepReplay, ...registration } = parsed.data;
        if (req.headers["x-sagax-return-read"] === "1") registration.capabilities.returnRead = true;
        if (req.headers["x-sagax-chunked-return"] === "1") registration.capabilities.chunkedReturn = true;
        const power = deps.bridges.register(registration, auth.session.id, secret, sleepReplay);
        deps.audit.record({ person, target: "user-desktop", kind: "connect", detail: `${parsed.data.platform} ${parsed.data.name}`.slice(0, 160), ok: true });
        return json(res, 200, { ok: true, person, ...power });
      }
      const [, id, action] = ID_ROUTE.exec(path)!;
      if (action === "poll") {
        let open = true;
        res.once("close", () => { open = false; });
        req.once("aborted", () => { open = false; });
        const job = await deps.bridges.poll(id!, auth.session.id, secret, undefined, () => open && !res.destroyed);
        if (!open || res.destroyed) {
          // Nobody is listening: a job taken now would be lost, so put it back.
          if (job) deps.bridges.requeue(id!, auth.session.id, secret, job.id);
          return;
        }
        return json(res, 200, { job });
      }
      if (action === "lease") return json(res, 200, { active: deps.bridges.liveJob(id!, auth.session.id, secret, String(body?.jobId)) });
      if (action === "progress" && body?.localModelChunk !== undefined) {
        return json(res, 200, { ok: await deps.bridges.localModelChunk(id!, auth.session.id, secret, String(body.jobId), body.localModelChunk) });
      }
      if (action === "progress") return json(res, 200, { ok: deps.bridges.progress(id!, auth.session.id, secret, String(body?.jobId), body?.message) });
      if (action === "result") {
        // The size was granted to the job the header named: the body answers that job.
        if (resultJob !== undefined && body?.jobId !== resultJob) return json(res, 400, { error: "Invalid result" });
        deps.bridges.complete(id!, auth.session.id, secret, String(body?.jobId), body?.result);
      }
      if (action === "disconnect") {
        const sequence = body?.powerHint === "sleep" ? body.sleepSequence : undefined;
        if (sequence !== undefined && (typeof sequence !== "number" || !Number.isSafeInteger(sequence) || sequence < 1)) {
          return json(res, 400, { error: "Invalid sleep sequence" });
        }
        const power = deps.bridges.disconnect(id!, auth.session.id, secret, sequence);
        return json(res, 200, { ok: true, ...power });
      }
      if (action === "system") {
        const parsed = desktopSystemInfo.safeParse(body);
        if (!parsed.success) return json(res, 400, { error: "Invalid system information" });
        deps.bridges.setSystem(id!, auth.session.id, secret, parsed.data);
      }
      if (action === "mac-apps") {
        const on = body && typeof body === "object" && Array.isArray((body as { on?: unknown }).on) ? (body as { on: unknown[] }).on : null;
        if (!on || on.length > 20) return json(res, 400, { error: "Invalid Apple apps list" });
        // A current desktop app also says which mac_* tools it runs; an older one sends none.
        const tools = (body as { tools?: unknown }).tools;
        if (tools !== undefined && (!Array.isArray(tools) || tools.length > 500)) return json(res, 400, { error: "Invalid Apple apps list" });
        return json(res, 200, { ok: true, on: deps.bridges.setMacApps(id!, auth.session.id, secret, on, tools as unknown[] | undefined) });
      }
      return json(res, 200, { ok: true });
    } catch (error) {
      const status = (error as { status?: number }).status;
      return json(res, typeof status === "number" && status >= 400 && status < 600 ? status : 500, { error: (error as Error).message });
    }
  };
}

/** The tunnel WebSocket. Authenticated here, before any byte is relayed:
 * the session cookie must be live and signed in as the person whose desktop
 * registered `id` with this secret. */
export function attachDesktopTunnel(server: Server, deps: {
  organization: () => boolean;
  /** The live session behind the request's cookie, or null. */
  session: (req: IncomingMessage) => { id: string; person: string } | null;
  /** The request comes from this server's own origin (or carries none). */
  sameOrigin: (req: IncomingMessage) => boolean;
  /** The desktop `id` is registered by this session with this secret. */
  bridgeOwner: (id: string, session: string, secret: string) => boolean;
  tunnels: DesktopTunnels;
}): void {
  server.on("upgrade", (req: IncomingMessage, socket: Duplex, head: Buffer) => {
    let path: string;
    try { path = new URL(req.url ?? "", "http://localhost").pathname; } catch { return; }
    const match = TUNNEL_ROUTE.exec(path);
    if (!match) return;
    const refuse = (status: number, text: string) => {
      socket.end(`HTTP/1.1 ${status} ${text}\r\nconnection: close\r\ncontent-length: 0\r\n\r\n`);
      socket.destroy();
    };
    if (!(socket instanceof Socket)) { socket.destroy(); return; }
    socket.on("error", () => socket.destroy());
    if (!deps.organization()) return refuse(404, "Not Found");
    const key = req.headers["sec-websocket-key"];
    if (req.method !== "GET" || req.headers.upgrade?.toLowerCase() !== "websocket" || req.headers["sec-websocket-version"] !== "13"
      || typeof key !== "string" || !/^[A-Za-z0-9+/]{22}==$/.test(key)) return refuse(400, "Bad Request");
    if (!deps.sameOrigin(req)) return refuse(403, "Forbidden");
    const session = deps.session(req);
    if (!session) return refuse(401, "Unauthorized");
    const secret = String(req.headers["x-sagax-bridge-secret"] ?? "");
    if (!deps.bridgeOwner(match[1]!, session.id, secret)) return refuse(403, "Forbidden");
    // an app that reads the mark of a personal MCP port says so here (OWN_MCP_HEADER)
    const ownMcp = String(req.headers[OWN_MCP_HEADER] ?? "").split(",").some((opens) => opens.trim() === OWN_PERSONAL_MCP);
    deps.tunnels.accept(socket, head, key, { person: session.person, session: session.id, bridgeId: match[1]!, ownMcp });
  });
}

/** The app's callback socket for an in-chat terminal: authenticated exactly
 * like the tunnel (live session cookie of the person whose desktop
 * registered `id` with this secret), then matched to a ticket this server
 * issued for that same person. Anything else is refused before a byte. */
export function attachDesktopTerminal(server: Server, deps: {
  organization: () => boolean;
  session: (req: IncomingMessage) => { id: string; person: string } | null;
  sameOrigin: (req: IncomingMessage) => boolean;
  bridgeOwner: (id: string, session: string, secret: string) => boolean;
  terminals: DesktopTerminals;
}): void {
  server.on("upgrade", (req: IncomingMessage, socket: Duplex, head: Buffer) => {
    let path: string;
    try { path = new URL(req.url ?? "", "http://localhost").pathname; } catch { return; }
    const match = TERMINAL_ROUTE.exec(path);
    if (!match) return;
    const refuse = (status: number, text: string) => {
      socket.end(`HTTP/1.1 ${status} ${text}\r\nconnection: close\r\ncontent-length: 0\r\n\r\n`);
      socket.destroy();
    };
    if (!(socket instanceof Socket)) { socket.destroy(); return; }
    socket.on("error", () => socket.destroy());
    if (!deps.organization()) return refuse(404, "Not Found");
    const key = req.headers["sec-websocket-key"];
    if (req.method !== "GET" || req.headers.upgrade?.toLowerCase() !== "websocket" || req.headers["sec-websocket-version"] !== "13"
      || typeof key !== "string" || !/^[A-Za-z0-9+/]{22}==$/.test(key)) return refuse(400, "Bad Request");
    if (!deps.sameOrigin(req)) return refuse(403, "Forbidden");
    const session = deps.session(req);
    if (!session) return refuse(401, "Unauthorized");
    const secret = String(req.headers["x-sagax-bridge-secret"] ?? "");
    if (!deps.bridgeOwner(match[1]!, session.id, secret)) return refuse(403, "Forbidden");
    if (!deps.terminals.accept(socket, head, key, { person: session.person, ticket: match[2]! })) return refuse(404, "Not Found");
  });
}
