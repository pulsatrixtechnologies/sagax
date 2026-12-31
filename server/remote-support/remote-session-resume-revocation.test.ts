// The two cases left open by the review of the reconnect work (#9912, V9131-1
// and V9131-2), at the server where the resume decision is made. One person,
// one enrolled computer, one support folder, one session row and one control
// process per session, wired the way server/index.ts wires them: the resume
// route, the person's reviewed seat, their enrolled computers and the admin
// routes. The gateway is a fake that keeps its own state.
//
// V9131-1: a loss the gateway still holds comes back with no gesture and no
// new code, the opening Sagax saved on disk is enough after a restart of
// Sagax itself, and a restart at the end of the session asks for a new
// gesture instead of resuming on its own.
// V9131-2: a revoked computer never resumes, and none of the obvious ways
// around the refusal (the key and the address left on disk, a revocation
// landing during the resume, a second viewer, a re-open, the gateway
// forgetting) gets the session back.
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { HELPER_FRAME_JPEG } from "../../shared/remote-control.ts";
import type { Message, Store } from "../store.ts";
import { TerminalResourceRegistry } from "../terminal-resources/registry.ts";
import type { OpenControlRequest } from "../routes/remote-control.ts";
import { createRemoteControlRoutes } from "../routes/remote-control.ts";
import { createRemoteSessionRoutes } from "../routes/remote-sessions.ts";
import { createRemoteSessionsAdminRoutes } from "../routes/remote-sessions-admin.ts";
import { createRemoteSessionService, type PublishRemoteSession } from "./remote-sessions.ts";
import { createRemoteSessionsAdmin } from "./remote-sessions-admin.ts";
import { createUnattendedConsentStore } from "./remote-session-consent-store.ts";
import { supportOwnersOfId } from "./remote-session-probe.ts";
import { reviewedSeatCall, createUnattendedHosts, HOSTS_LIST_TOOL, HOST_REVOKE_TOOL, type PerspicaxSeat } from "./remote-unattended-hosts.ts";
import type { ControlAuditEvent, ControlProcess } from "./remote-control-session.ts";

/** The enrolled computer and the person on the screen (the technician). */
const HOST = `h_${"ab".repeat(16)}`;
const DAY_MS = 24 * 60 * 60 * 1000;
const INSTALLED_BY = "sub-installer";
const PRINCIPAL = "tech";
const BOT = "bot-1";
const THREAD = "thread-1";
const ADDRESS = "tcABCDEFGHJKMNPQRSTUVWXYZ234567890abcd";
const SESSION_ID = "abcdef123456";
const CODE = "K7QMNP";
const HOUR = 60 * 60_000;

const roots: string[] = [];
beforeEach(() => {
  // Keep session dates fixed across restarts while the opening loop uses real timers.
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-21T12:00:00Z") });
});
afterEach(() => {
  vi.useRealTimers();
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
  delete process.env.SAGAX_TAILCAT_PATH;
});
const temp = (prefix: string) => { const dir = mkdtempSync(path.join(tmpdir(), prefix)); roots.push(dir); return dir; };
/** Let every promise already started run (the opening loop, a card read). */
const settle = async () => { for (let i = 0; i < 25; i += 1) await new Promise((done) => setTimeout(done, 0)); };

/** The gateway's idea of the one session on the computer, and every call
 * Sagax's seat made to it, in order. */
type GatewayState = "created" | "connected" | "expired" | "revoked";
interface Call { tool: string; args: Record<string, unknown> }

function fakeGateway() {
  const calls: Call[] = [];
  const gateway = {
    state: "connected" as GatewayState,
    /** The computer restarts now: the session is gone until it bridges back. */
    restart() { this.state = "created"; },
    bridge() { this.state = "connected"; },
  };
  /** The tunnel address is handed out once, with the session's first status. */
  let handed = false;
  /** Runs after the status answer is fixed and before it is returned, so a
   * revocation can land while that answer still says connected. */
  let duringStatus: (() => Promise<void> | void) | null = null;
  const answer = (value: unknown): { status: number; body: Record<string, unknown> } => ({
    status: 200, body: { text: JSON.stringify(value), isError: false, owner: { principalId: PRINCIPAL, botId: BOT } },
  });
  const seatCall: PerspicaxSeat["call"] = async (tool, args) => {
    calls.push({ tool, args });
    if (tool === HOSTS_LIST_TOOL) {
      return answer({ hosts: [{ host_id: HOST, hostname: "PC-A", scope: "full-control", created_at: new Date(Date.now() - DAY_MS).toISOString(), expires_at: new Date(Date.now() + 30 * DAY_MS).toISOString(), installed_by: INSTALLED_BY }] });
    }
    if (tool === "remote_support_open") {
      // Perspicax refuses a revoked or expired computer, and never one unknown to Sagax here.
      if (gateway.state === "revoked") return { status: 200, body: { text: "that computer is not enrolled anymore", isError: true } };
      if (gateway.state === "expired") return { status: 200, body: { text: "that computer's access has expired", isError: true } };
      gateway.state = "connected";
      handed = false; // a new session: the gateway hands its address again
      return answer({ code: CODE, state: "created", client: "app" });
    }
    if (tool === "remote_support_status") {
      const first = !handed;
      handed = true;
      const value: Record<string, unknown> = { state: gateway.state, client: "app" };
      if (first) value.address = ADDRESS;
      const hook = duringStatus;
      duringStatus = null;
      if (hook) await hook();
      return answer(value);
    }
    if (tool === "remote_support_close") return answer({ state: "ended" });
    if (tool === HOST_REVOKE_TOOL) {
      gateway.state = "revoked";
      return answer({ revoked: true });
    }
    return { status: 200, body: { text: "unknown tool", isError: true } };
  };
  return { calls, gateway, seatCall, armStatus(fn: () => Promise<void> | void) { duringStatus = fn; } };
}

/** A fake control helper: every process spawned is kept; a frame goes out
 * when the test says so. */
class FakeHelper implements ControlProcess {
  readonly lines: string[] = [];
  killed = false;
  inputEnded = false;
  readonly argv: string[];
  private stdout: ((chunk: Uint8Array) => void) | null = null;
  constructor(argv: string[]) { this.argv = argv; }
  writeLine(line: string) { this.lines.push(line); }
  onStdout(cb: (chunk: Uint8Array) => void) { this.stdout = cb; }
  onExit() {}
  endInput() { this.inputEnded = true; }
  kill() { this.killed = true; }
  /** One JPEG frame, tagged once the viewer agreed on the typed handshake. */
  frame(tagged: boolean) {
    const jpeg = Uint8Array.from([0xff, 0xd8, 0x00, 0x7f, 0xd9]);
    const out = new Uint8Array((tagged ? 1 : 0) + jpeg.length);
    if (tagged) out[0] = HELPER_FRAME_JPEG;
    out.set(jpeg, tagged ? 1 : 0);
    this.stdout?.(out);
  }
}

/** A control socket the test drives by hand, like the control route's own test. */
function fakeSocket() {
  const listeners = new Map<string, Array<(arg: never) => void>>();
  const socket = {
    destroyed: false,
    writableLength: 0,
    written: [] as Buffer[],
    write(chunk: Buffer | string) { this.written.push(Buffer.from(chunk)); return true; },
    end() { this.destroyed = true; },
    destroy() { this.destroyed = true; },
    on(event: string, cb: (arg: never) => void) {
      const list = listeners.get(event) ?? [];
      list.push(cb);
      listeners.set(event, list);
      return this;
    },
    emit(event: string, ...args: unknown[]) { for (const cb of listeners.get(event) ?? []) (cb as (...a: unknown[]) => void)(...args); },
  };
  const send = (message: unknown) => {
    const payload = Buffer.from(JSON.stringify(message));
    const mask = Buffer.from([0x11, 0x22, 0x33, 0x44]);
    const masked = Buffer.from(payload);
    for (let i = 0; i < masked.length; i += 1) masked[i] = masked[i]! ^ mask[i & 3]!;
    socket.emit("data", Buffer.concat([Buffer.from([0x81, 0x80 | payload.length]), mask, masked]));
  };
  const frames = (opcode: number) => socket.written.slice(1).filter((chunk) => (chunk[0]! & 0x0f) === opcode).map((chunk) => chunk.subarray(2));
  return { socket, send, frames };
}

/** A control route on its own: a live session, a stub helper, no gateway. */
function controlRoute() {
  const { socket, send, frames } = fakeSocket();
  const opened: OpenControlRequest[] = [];
  const handler = createRemoteControlRoutes({
    principalId: () => PRINCIPAL,
    live: () => true,
    upgrade: () => ({ socket: socket as never, head: Buffer.alloc(0), release() {} }),
    openControl(input) {
      opened.push(input);
      return { setControl() {}, hello() {}, codecOk() {}, selectScreen: () => true, input() {}, releaseAll() {}, close() {}, viewerLeft() {}, granted: false };
    },
  });
  void handler({
    req: { headers: { upgrade: "websocket", "sec-websocket-version": "13", "sec-websocket-key": `${"0".repeat(22)}==` } },
    res: { detachSocket() {} },
    path: `/api/bots/${BOT}/remote-sessions/${SESSION_ID}/control`,
    method: "GET", auth: {}, json: () => undefined,
  } as never);
  return { send, frames, opened, socket };
}

/** A stand-in for the tailcat binary the session key is made with: it writes
 * the key file and prints the public nodekey, and nothing is spawned. */
function fakeTailcat(home: string) {
  const bin = path.join(home, "tailcat");
  writeFileSync(bin, '#!/bin/sh\nif [ "$1" = "genkey" ]; then\n  printf \'%s\\n\' \'{"Private":"test"}\' > "$4"\n  printf \'nodekey:%064d\\n\' 7\nfi\n');
  chmodSync(bin, 0o755);
  return bin;
}

/** The same stand-in in process. The opening loop's status pings with it;
 * a real spawn sometimes outlives the fixed wait, so the resume check still
 * sees the loop and answers retry. */
const tailcatRun = async (args: readonly string[]) => {
  if (args[0] === "genkey" && typeof args[3] === "string") {
    writeFileSync(args[3], '{"Private":"test"}\n');
    return { code: 0, stdout: `nodekey:${"0".repeat(63)}7\n`, stderr: "" };
  }
  return { code: 0, stdout: "", stderr: "" };
};

/** The sessions-folder scan is cached by the directory mtime. A read that
 * lands in the same tick as open.json keeps the empty list, and rewriting
 * the file does not move that mtime. Read until this session's owner is
 * there, bumping the directory when the cached read is empty. */
async function visibleOwner(dir: string): Promise<void> {
  const sessions = path.join(dir, "sessions");
  for (let i = 0; i < 30; i += 1) {
    const seen = supportOwnersOfId(dir, SESSION_ID).some((row) => row.principalId === PRINCIPAL && row.botId === BOT);
    if (seen) return;
    try {
      const next = statSync(sessions).mtimeMs + 1 + i;
      utimesSync(sessions, next / 1000, next / 1000);
    } catch { /* the sessions folder is not there yet */ }
    await new Promise((done) => setTimeout(done, 0));
  }
  throw new Error("the saved opening was not visible");
}

/** The folders one person's server keeps: the support folder of the openings,
 * the data folder of the rows and the Flow home of the keys. */
interface Folders { supportDir: string; dataDir: string; home: string }

/** One person's seat and their enrolled computers over the folders given.
 * `review` stands for the review the server runs before an invitation is
 * sent; it answers nothing by default. */
function wiring(folders: Folders, seatCall: PerspicaxSeat["call"], service: ReturnType<typeof createRemoteSessionService>, review?: (payload: string) => Promise<unknown>) {
  const reviews: string[] = [];
  const reviewed = reviewedSeatCall(seatCall, () => null, async (payload) => {
    reviews.push(payload);
    return review ? review(payload) : null;
  });
  const hosts = createUnattendedHosts({
    seat: async (_principalId, target) => ({ botId: target?.botId ?? BOT, threadId: target?.threadId ?? THREAD, call: reviewed, end: async () => {} }) as PerspicaxSeat,
    watching: () => false,
    resumeTarget: () => ({ botId: BOT, threadId: THREAD }),
    local: () => ({ dir: folders.supportDir, technicianName: "Tech", orgName: "Acme", now: () => new Date(), sessionId: () => SESSION_ID, run: tailcatRun }),
    closeById: (id) => service.adminClose(id),
    audit: () => {},
    ownerSub: () => INSTALLED_BY,
    statusEveryMs: 0,
    statusTries: 1,
    now: () => Date.now(),
  });
  return { hosts, reviews };
}

/** Everything wired for one person and one enrolled computer. */
function rig(options: { review?: (payload: string) => Promise<unknown> } = {}) {
  const fake = fakeGateway();
  const folders: Folders = { supportDir: temp("sagax-resume-support-"), dataDir: temp("sagax-resume-data-"), home: temp("sagax-resume-flow-") };
  process.env.SAGAX_TAILCAT_PATH = fakeTailcat(folders.home);
  const now = () => Date.now();
  const messages: Message[] = [];
  const store = {
    bot: () => ({ id: BOT, name: "Wren", color: "#336699" }),
    appendMessage: (_thread: string, partial: Partial<Message>) => {
      const message = { id: `m${messages.length}`, at: 1, role: "bot", kind: "text", ...partial } as Message;
      messages.push(message);
      return message;
    },
    patchMessage: (_thread: string, id: string, patch: Partial<Message>) => {
      const row = messages.find((message) => message.id === id);
      if (row) Object.assign(row, patch);
      return row ?? null;
    },
  } as unknown as Store;
  const audits: ControlAuditEvent[] = [];
  const helpers: FakeHelper[] = [];
  const service = createRemoteSessionService({
    dataDir: folders.dataDir, store, registry: new TerminalResourceRegistry(),
    sessions: { open: async () => ({ id: "term-1", status: "connecting" }) } as never,
    access: () => ({ organization: true, admin: false, ownsBot: true }),
    owner: () => PRINCIPAL,
    supportDir: () => folders.supportDir,
    home: () => folders.home,
    now,
    systemSsh: () => "/usr/bin/ssh",
    run: async (argv) => ({ code: 0, stdout: (argv.at(-1) ?? "") === "uname -s" ? "Linux\n" : "", stderr: "" }),
    controlAudit: { write: (event) => audits.push(event) },
    controlSpawn: (argv) => { const helper = new FakeHelper(argv); helpers.push(helper); return helper; },
  });
  const { hosts, reviews } = wiring(folders, fake.seatCall, service, options.review);
  /** Re-open the saved computer, as the route's renew does. */
  const renew = vi.fn(async (_principalId: string, _botId: string, options: { hostId?: string; scope: string; rights: string }) => {
    if (!options.hostId) return null;
    const out = await hosts.open({ principalId: PRINCIPAL }, options.hostId, { scope: options.scope, rights: options.rights });
    return out.ok ? { session: out.session, botId: out.botId, code: out.code } : null;
  });
  /** The route's own call, forwarded as it is made (person, bot, id, live code). */
  const resumeStatus = vi.fn((principalId: string, botId: string, id: string, liveCode: string | undefined) => hosts.resumeStatus(principalId, botId, id, liveCode));
  /** The same decision without a live row: what a restarted server has.
   * The saved opening is read first, so a scan cached empty cannot answer closed. */
  const status = async (id: string) => {
    await visibleOwner(folders.supportDir);
    return hosts.resumeStatus(PRINCIPAL, BOT, id, undefined);
  };
  const routes = createRemoteSessionRoutes({ sessions: service, principalId: () => PRINCIPAL, resumeStatus, renew });
  const admin = createRemoteSessionsAdmin({
    rows: () => service.adminRows(),
    botLabel: () => "Wren",
    consent: createUnattendedConsentStore({ dataDir: folders.dataDir }),
    log: () => [],
    closeById: (id) => service.adminClose(id),
  });
  const adminRoutes = createRemoteSessionsAdminRoutes({ hosts, admin, principalId: () => PRINCIPAL, orgAdmin: () => false });

  /** The viewer's GET (or POST /resume) on a session, as the browser sends it. */
  async function request(method: "GET" | "POST", id = SESSION_ID, headers: Record<string, string> = {}) {
    await visibleOwner(folders.supportDir);
    const json = vi.fn();
    await routes({
      req: { headers }, res: {}, method,
      path: `/api/bots/${BOT}/remote-sessions/${id}${method === "POST" ? "/resume" : ""}`,
      json,
    } as never);
    return { status: json.mock.calls[0]?.[1] as number | undefined, body: json.mock.calls[0]?.[2] as Record<string, unknown> | undefined };
  }
  /** POST the admin route that opens or revokes the computer. */
  async function adminRequest(action: "open" | "revoke", body: unknown) {
    const json = vi.fn();
    await adminRoutes({
      req: { headers: { "content-type": "application/json" }, url: "" }, res: {}, method: "POST",
      path: `/api/admin/remote-sessions/hosts/${HOST}/${action}`,
      readBody: async () => body,
      json,
    } as never);
    return { status: json.mock.calls[0]?.[1] as number | undefined, body: json.mock.calls[0]?.[2] };
  }
  /** Open the session on the computer, as the hosts page does. */
  async function openSession(endIn = HOUR) {
    const out = await hosts.open({ principalId: PRINCIPAL }, HOST, { scope: "full-control", rights: "standard" });
    if (!out.ok) throw new Error(out.message);
    const published: PublishRemoteSession = { id: out.session, code: out.code, botId: BOT, threadId: THREAD, principalId: PRINCIPAL, os: "windows", elevated: false, endAt: new Date(now() + endIn).toISOString() };
    return { id: out.session, code: out.code, out, published };
  }
  type Opened = Awaited<ReturnType<typeof openSession>>;
  /** The opening loop statuses once (the gateway answers connected and hands
   * its address, which the kept key stores), then the card is published. */
  async function live(endIn = HOUR): Promise<Opened> {
    const opened = await openSession(endIn);
    await settle();
    service.publish(opened.published);
    return opened;
  }
  return { ...folders, seatCall: fake.seatCall, gateway: fake.gateway, calls: fake.calls, service, hosts, status, resumeStatus, request, adminRequest, openSession, live, renew, reviews, armStatus: fake.armStatus, control: () => helpers.at(-1)!, audits, messages };
}

const openingFile = (dir: string) => path.join(dir, "sessions", CODE, "open.json");
const savedOpening = (dir: string) => JSON.parse(readFileSync(openingFile(dir), "utf8")) as Record<string, unknown>;
const tools = (calls: Array<{ tool: string }>) => calls.map((call) => call.tool);
/** The saved end of the opening is past now. */
function expireOpening(dir: string) {
  const saved = savedOpening(dir) as { end_at: string };
  writeFileSync(openingFile(dir), JSON.stringify({ ...saved, end_at: new Date(Date.now() - 1_000).toISOString() }));
}

/** The revocation kept on this server, not the closed file and not the gateway.
 * The file is removed and the gateway reports the session connected: the resume
 * still answers closed, and it never asks the gateway. Dropping the remembered
 * revocation makes this answer connected; dropping the check at the start of
 * the resume makes it ask the gateway. */
async function expectRememberedRevocation(r: ReturnType<typeof rig>) {
  const marker = path.join(r.supportDir, "sessions", CODE, "closed");
  expect(existsSync(marker)).toBe(true);
  rmSync(marker);
  r.gateway.state = "connected";
  const before = r.calls.length;
  expect(await r.hosts.resumeStatus(PRINCIPAL, BOT, SESSION_ID, undefined)).toEqual({ state: "closed" });
  expect(r.calls).toHaveLength(before);
}

it("V9131-1 a loss the gateway still holds comes back by itself: no gesture, no new code", async () => {
  const r = rig();
  const s = await r.openSession();
  expect(savedOpening(r.supportDir)).toMatchObject({ hostId: HOST, origin: { page: "hosts" }, principalId: PRINCIPAL, botId: BOT, scope: "full-control" });
  // while the opening loop still follows the session, the resume check never
  // races its status; the loop's own status is the one that connects it and
  // stores the address the gateway hands out once
  expect(await r.status(SESSION_ID)).toEqual({ state: "retry" });
  await settle();
  expect(readFileSync(path.join(r.supportDir, "sessions", CODE, "address"), "utf8").trim()).toBe(ADDRESS);
  expect(existsSync(path.join(r.supportDir, "sessions", CODE, "technician.private.json"))).toBe(true);
  r.service.publish(s.published);

  // the computer was away and the gateway held the session: the viewer's GET
  // on the session it holds gets that same session back
  r.gateway.restart();
  r.gateway.bridge();
  expect(await r.status(SESSION_ID)).toMatchObject({ state: "connected", manual: false, renewal: { hostId: HOST, scope: "full-control" } });
  const got = await r.request("GET", s.id, { "x-remote-resume": "1" });
  expect(got.status).toBe(200);
  expect(got.body?.session).toMatchObject({ id: s.id, state: "connected" });
  // one opening and the statuses: no second opening, no close, no re-open call
  expect(tools(r.calls).filter((tool) => tool === "remote_support_open")).toHaveLength(1);
  expect(tools(r.calls)).not.toContain("remote_support_close");
  expect(r.renew).not.toHaveBeenCalled();
});

it("V9131-1 the saved opening survives a restart of Sagax, and the control route opens again by the normal handshake", async () => {
  const r = rig();
  await r.live();
  expect(savedOpening(r.supportDir)).toMatchObject({ hostId: HOST });
  // Sagax restarted: a new server over the same folders reads its rows back
  // from its data folder and the opening it saved, with its own seat on the
  // gateway and nothing left in the old process
  const reopened = reopenedService(r);
  expect(await reopened.status(SESSION_ID)).toMatchObject({ state: "connected", manual: false });
  // the viewer's GET on the session it holds: the same session, no POST, no
  // new code, and the person is not asked anything
  const got = await reopened.request("GET", SESSION_ID, { "x-remote-resume": "1" });
  expect(got.status).toBe(200);
  expect(got.body?.session).toMatchObject({ id: SESSION_ID, state: "connected" });
  expect(r.calls.filter((call) => call.tool === "remote_support_open")).toHaveLength(1);
  expect(r.reviews).toHaveLength(0);

  // the viewer's control socket after the restart: the caps answer and the
  // grant go upstream, and the route was never refused
  const route = controlRoute();
  route.send({ t: "hello", caps: ["typed"] });
  expect(route.frames(0x1).map((payload) => JSON.parse(payload.toString()))).toContainEqual({ t: "caps", caps: ["typed"] });
  route.send({ t: "grant", on: true });
  expect(route.socket.destroyed).toBe(false);
  expect(route.opened).toHaveLength(1);
});

it("V9131-1 a restart at the end of the session asks for a new gesture, never a silent resume", async () => {
  const r = rig();
  await r.live();
  // the saved end of the opening passes while the gateway still holds it
  expireOpening(r.supportDir);
  expect(await r.status(SESSION_ID)).toMatchObject({ state: "expired", manual: true });
  // the viewer is told the session ended and must be reopened by the person
  expect((await r.request("GET", SESSION_ID, { "x-remote-resume": "1" })).body).toEqual({ session: null, expired: true });
  // the resume POST alone is refused; only the explicit new gesture reopens
  expect((await r.request("POST", SESSION_ID)).status).toBe(409);
  expect(r.renew).not.toHaveBeenCalled();
  const reopened = await r.request("POST", SESSION_ID, { "x-remote-reopen": "1" });
  expect(reopened.status).toBe(200);
  expect(r.renew).toHaveBeenCalledOnce();
});

it("V9131-2 a revoked computer stays closed for every viewer, with its key gone and a re-open refused", async () => {
  const r = rig();
  await r.live();
  expect(await r.adminRequest("revoke", {})).toEqual({ status: 200, body: { ok: true } });
  expect(r.gateway.state).toBe("revoked");
  // the session is ended here: the card is gone, the address and the key with it
  expect(r.service.list(PRINCIPAL, BOT)).toEqual([]);
  expect(existsSync(path.join(r.supportDir, "sessions", CODE, "address"))).toBe(false);
  expect(existsSync(path.join(r.supportDir, "sessions", CODE, "technician.private.json"))).toBe(false);
  // the folder alone, read again after a restart of Sagax, still names the
  // revoked computer, and the resume refuses it before any gateway call
  expect(savedOpening(r.supportDir)).toMatchObject({ hostId: HOST });
  const before = r.calls.length;
  // the id, with and without the resume header, and the POST: closed
  expect((await r.request("GET", SESSION_ID)).body).toEqual({ session: null });
  expect((await r.request("GET", SESSION_ID, { "x-remote-resume": "1" })).body).toEqual({ session: null, closed: true });
  expect(await r.request("POST", SESSION_ID)).toEqual({ status: 200, body: { session: null, closed: true } });
  expect(r.calls).toHaveLength(before); // the refusal costs the gateway nothing
  // a re-open of the revoked computer is refused by the gateway, and Sagax
  // answers no code for it whatever the route
  expect(await r.adminRequest("open", { scope: "full-control", rights: "standard" })).toMatchObject({ status: 502 });
  // the gateway forgetting the revocation does not bring the session back:
  // Sagax remembers the computer it revoked
  r.gateway.state = "connected";
  expect((await r.request("GET", SESSION_ID, { "x-remote-resume": "1" })).body).toEqual({ session: null, closed: true });
  expect(await r.request("POST", SESSION_ID)).toEqual({ status: 200, body: { session: null, closed: true } });
  expect(r.renew).not.toHaveBeenCalled();
  expect(tools(r.calls).filter((tool) => tool === HOST_REVOKE_TOOL)).toEqual([HOST_REVOKE_TOOL]);
  await expectRememberedRevocation(r);
});

it("V9131-2 the revocation ends the live control of the session at once", async () => {
  const r = rig();
  await r.live();
  const closed: string[] = [];
  const handle = r.service.openControl({
    principalId: PRINCIPAL, botId: BOT, id: SESSION_ID,
    onMeta: () => {}, onFrame: () => {}, onVideo: () => {}, onCodecOffer: () => {},
    onClosed: (reason) => closed.push(reason),
  });
  if ("error" in handle) throw new Error(handle.error);
  handle.setControl(true);
  handle.input([{ t: "d", b: 0 }]);
  expect(r.control().killed).toBe(false);
  expect(await r.adminRequest("revoke", { reason: "replaced" })).toEqual({ status: 200, body: { ok: true } });
  expect(r.control().killed).toBe(true);
  expect(r.control().inputEnded).toBe(true);
  expect(closed).toEqual(["closed"]);
  expect(handle.granted).toBe(false);
  expect(r.audits.some((event) => event.kind === "control.release")).toBe(true);
  expect(r.audits.some((event) => event.kind === "control.stop" && event.reason === "closed")).toBe(true);
  // and no frame reaches a closed session
  const before = r.audits.length;
  r.control().frame(false);
  expect(r.audits).toHaveLength(before);
  await expectRememberedRevocation(r);
});

it("V9131-2 a revocation landing while the resume is being checked keeps the session closed", async () => {
  // the gateway's answer is already connected; the revocation lands before Sagax
  // reads it. The check after that answer is what keeps the session closed.
  const r = rig();
  await r.live();
  const statuses = () => r.calls.filter((call) => call.tool === "remote_support_status").length;
  const before = statuses();
  r.armStatus(async () => {
    await r.adminRequest("revoke", { reason: "replaced" });
  });
  expect(await r.status(SESSION_ID)).toEqual({ state: "closed" });
  expect(statuses()).toBe(before + 1);
  expect(r.gateway.state).toBe("revoked");
  expect((await r.request("GET", SESSION_ID, { "x-remote-resume": "1" })).body).toEqual({ session: null, closed: true });
  expect(await r.request("POST", SESSION_ID)).toEqual({ status: 200, body: { session: null, closed: true } });
  expect(r.renew).not.toHaveBeenCalled();
  expect(tools(r.calls).filter((tool) => tool === HOST_REVOKE_TOOL)).toEqual([HOST_REVOKE_TOOL]);
  await expectRememberedRevocation(r);
});

it("V9131-2 a review that refuses the re-open stops it before the gateway is called", async () => {
  const review = vi.fn(async () => "the person refused this opening");
  const r = rig({ review });
  await r.live();
  expect(await r.adminRequest("revoke", {})).toEqual({ status: 200, body: { ok: true } });
  // an invitation (no enrolled computer) is reviewed before it is sent, and a
  // refusal stops it: the gateway is never called for it
  const before = r.calls.length;
  const invitation = await r.hosts.invite(PRINCIPAL, { botId: BOT, threadId: THREAD }, { scope: "full-control", rights: "standard" });
  expect(invitation).toBeNull();
  expect(review).toHaveBeenCalledOnce();
  expect(r.calls).toHaveLength(before);
  await expectRememberedRevocation(r);
});

it("V9131-2 a second viewer gets nothing: the session is theirs alone, and closed once", async () => {
  const r = rig();
  await r.live();
  // the session is open for its owner, and for nobody else
  expect(await r.status(SESSION_ID)).toMatchObject({ state: "connected" });
  expect(await r.hosts.resumeStatus("other", BOT, SESSION_ID, undefined)).toEqual({ state: "closed" });
  expect(await r.adminRequest("revoke", {})).toEqual({ status: 200, body: { ok: true } });
  // another person of the organization: no row, no session of their own
  expect(r.service.list("other", BOT)).toEqual([]);
  expect(r.service.list(PRINCIPAL, BOT)).toEqual([]);
  expect((await r.request("GET", SESSION_ID, { "x-remote-resume": "1" })).body).toEqual({ session: null, closed: true });
  // the revocation was sent once, and no session's control was stopped twice
  expect(r.calls.filter((call) => call.tool === HOST_REVOKE_TOOL)).toHaveLength(1);
  expect(r.audits.filter((event) => event.kind === "control.stop")).toHaveLength(0);
  await expectRememberedRevocation(r);
});

/** A second server over the same folders, as a restarted Sagax sees them: no
 * row in memory, the saved opening on disk, its own seat on the gateway. */
function reopenedService(r: ReturnType<typeof rig>) {
  const folders: Folders = { supportDir: r.supportDir, dataDir: r.dataDir, home: r.home };
  const service = createRemoteSessionService({
    dataDir: folders.dataDir,
    store: { bot: () => ({ id: BOT, name: "Wren", color: "#336699" }), appendMessage: () => ({ id: "card" }), patchMessage: () => null } as unknown as Store,
    registry: new TerminalResourceRegistry(),
    sessions: { open: async () => ({ id: "term-1", status: "connecting" }) } as never,
    access: () => ({ organization: true, admin: false, ownsBot: true }),
    owner: () => PRINCIPAL,
    supportDir: () => folders.supportDir,
    home: () => folders.home,
    now: () => Date.now(),
  });
  const { hosts } = wiring(folders, r.seatCall, service);
  const routes = createRemoteSessionRoutes({
    sessions: service, principalId: () => PRINCIPAL,
    resumeStatus: (principalId: string, botId: string, id: string, liveCode: string | undefined) => hosts.resumeStatus(principalId, botId, id, liveCode),
  });
  async function request(method: "GET" | "POST", id: string, headers: Record<string, string> = {}) {
    await visibleOwner(folders.supportDir);
    const json = vi.fn();
    await routes({
      req: { headers }, res: {}, method,
      path: `/api/bots/${BOT}/remote-sessions/${id}${method === "POST" ? "/resume" : ""}`, json,
    } as never);
    return { status: json.mock.calls[0]?.[1] as number | undefined, body: json.mock.calls[0]?.[2] as Record<string, unknown> | undefined };
  }
  const status = async (id: string) => {
    await visibleOwner(folders.supportDir);
    return hosts.resumeStatus(PRINCIPAL, BOT, id, undefined);
  };
  return { hosts, status, request };
}