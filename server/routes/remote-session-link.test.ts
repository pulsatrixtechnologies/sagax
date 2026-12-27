// #9646: a one-time link opens one remote session, from a script, with no
// browser. Over real HTTP and a real WebSocket: the request gate, the pairing
// exchange, the remote session service and its live control. Only the tunnel
// and the helper on the other computer are fakes.
import { createServer, ServerResponse, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo, Socket } from "node:net";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";

import { HELPER_FRAME_META } from "../../shared/remote-control.ts";
import { resolveRequestAuth } from "../auth/request-auth.ts";
import { PAIRING_CODE_TTL_MS, SESSION_TTL_MS, SessionRegistry } from "../auth/sessions.ts";
import { json, readBody } from "../harness/http.ts";
import type { ControlProcess } from "../remote-support/remote-control-session.ts";
import { createRemoteSessionService, type RemoteSessionService } from "../remote-support/remote-sessions.ts";
import { TerminalResourceRegistry } from "../terminal-resources/registry.ts";
import { createAuthPublicRoutes, type AuthPublicRouteDeps } from "./auth-http.ts";
import { createRemoteControlRoutes, isRemoteControlPath } from "./remote-control.ts";
import { createRemoteSessionRoutes } from "./remote-sessions.ts";
import { PASS } from "./table.ts";

const ADA = "pr_ada";
const BOT = "bot-1";
const FIRST = "ab12cd34ef56";
const SECOND = "0123456789ab";
const HOUR = 3_600_000;

let dir = "";
let base = "";
let clock = 0;
let http: Server;
let registry: SessionRegistry;
let remote: RemoteSessionService;
let person = "";
let members: Set<string>;

function fakeHelper(): ControlProcess {
  return {
    writeLine() {},
    onStdout(emit) {
      const meta = Buffer.from(JSON.stringify({ w: 1280, h: 800 }));
      const head = Buffer.alloc(5);
      head[0] = HELPER_FRAME_META;
      head.writeUInt32BE(meta.length, 1);
      emit(Buffer.concat([head, meta]));
    },
    onExit() {},
    endInput() {},
    kill() {},
  };
}

const open = (id: string, code: string) => {
  const tunnel = join(dir, "flow", "tailcat", id);
  mkdirSync(tunnel, { recursive: true });
  writeFileSync(join(tunnel, "address"), `tclinktest00000000000000${id}`);
  writeFileSync(join(tunnel, "client.private.json"), "{}");
  return remote.publish({ id, botId: BOT, threadId: "thread-1", principalId: ADA, code, os: "windows", elevated: false, endAt: new Date(clock + HOUR).toISOString() });
};

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), "remote-session-link-"));
  clock = Date.now();
  members = new Set(["ada@example.com"]);
  registry = new SessionRegistry({ file: join(dir, "sessions.json"), now: () => clock, emailScopes: (email) => members.has(email) ? ["client"] : null });
  remote = createRemoteSessionService({
    dataDir: dir,
    home: () => join(dir, "flow"),
    store: { bot: () => ({ name: "Wren" }), appendMessage: () => ({ id: "card" }), patchMessage: () => {} } as never,
    registry: new TerminalResourceRegistry(),
    sessions: {} as never,
    access: () => ({ organization: true, admin: false, ownsBot: true }),
    owner: () => ADA,
    run: async () => ({ code: 255, stdout: "", stderr: "" }),
    controlSpawn: fakeHelper,
    onEnded: (id) => registry.endRemoteSession(id),
  });
  const principalId = (auth: { kind: string; session?: { principalId?: string } }) => auth.session?.principalId;
  const pair = createAuthPublicRoutes({ sessions: registry, environmentForPair: () => ({}), sessionPersonFields: () => ({}) } as unknown as AuthPublicRouteDeps);
  const sessionRoutes = createRemoteSessionRoutes({
    sessions: remote,
    principalId,
    links: { openPairing: (input) => registry.openPairing(input), isLive: (id) => registry.isLive(id), publicUrl: () => null },
  });
  const upgrades = new Map<IncomingMessage, { socket: Socket; head: Buffer; release(): void }>();
  const control = createRemoteControlRoutes({
    principalId,
    live: (auth) => auth.kind === "session" && registry.isLive(auth.session.id),
    openControl: (input) => remote.openControl(input),
    upgrade: (req) => upgrades.get(req),
  });
  const answer = async (req: IncomingMessage, res: ServerResponse) => {
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    const ctx = { req, res, url, path: url.pathname, method: req.method ?? "GET", json, readBody };
    if (await pair({ ...ctx, auth: null }) !== PASS) return;
    // as on a shared server: no credential, no owner
    const gate = resolveRequestAuth(req, { sessions: registry, cookieName: "c", streamPath: "/api/events", url, loopbackTrust: "service" });
    if (!gate.auth) return json(res, gate.status, { error: gate.error, code: gate.code });
    const route = isRemoteControlPath(url.pathname) ? control : sessionRoutes;
    if (await route({ ...ctx, auth: gate.auth }) === PASS) json(res, 404, {});
  };
  http = createServer((req, res) => { void answer(req, res); });
  http.on("upgrade", (req, socket, head) => {
    upgrades.set(req, { socket: socket as Socket, head, release() {} });
    const res = new ServerResponse(req);
    res.assignSocket(socket as Socket);
    res.on("finish", () => socket.end());
    void answer(req, res);
  });
  await new Promise<void>((done) => http.listen(0, "127.0.0.1", done));
  base = `http://127.0.0.1:${(http.address() as AddressInfo).port}`;
  person = registry.issue({ label: "Ada's browser", scopes: ["client"], principalId: ADA }).token;
  await open(FIRST, "ABCDEF");
  await open(SECOND, "GHJKMN");
});
afterEach(async () => {
  http.closeAllConnections();
  await new Promise((done) => http.close(done));
  rmSync(dir, { recursive: true, force: true });
});

const call = async (method: string, path: string, token?: string, body?: unknown, headers: Record<string, string> = {}) => {
  const response = await fetch(path.startsWith("http") ? path : `${base}${path}`, {
    method,
    headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(body === undefined ? {} : { "content-type": "application/json" }), ...headers },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return { status: response.status, body: await response.json().catch(() => null) as any };
};
const path = (id = FIRST, action = "") => `/api/bots/${BOT}/remote-sessions/${id}${action}`;
const makeLink = async () => {
  const made = await call("POST", path(FIRST, "/link"), person);
  expect(made.status, JSON.stringify(made.body)).toBe(201);
  return made.body as { link: string; expiresAt: number };
};
/** What a script does with nothing but the link. */
const redeem = (link: string, more: Record<string, unknown> = {}) => {
  const url = new URL(link);
  return call("POST", `${url.origin}/api/auth/pair`, undefined, { code: url.hash.slice("#code=".length), remoteSession: true, ...more });
};
const firstMessage = (id: string, token: string) => new Promise<string>((done) => {
  const socket = new WebSocket(`${base.replace("http", "ws")}${path(id, "/control")}`, { headers: { authorization: `Bearer ${token}` } } as never);
  socket.onmessage = (event) => { done(String(event.data)); socket.close(); };
  socket.onclose = () => done("closed");
  socket.onerror = () => done("closed");
});

it("opens the remote session from the link without a browser, and refuses the same link the second time", async () => {
  const { link, expiresAt } = await makeLink();
  expect(link).toMatch(new RegExp(`^${base}${path()}#code=omb_pair_[\\w-]{43}$`));
  expect(expiresAt).toBe(clock + PAIRING_CODE_TTL_MS);

  const opened = await redeem(link);
  expect(opened.status).toBe(200);
  const { token } = opened.body;
  // the link, without its spent code, is the session's own address
  expect(await call("GET", link.split("#")[0]!, token)).toMatchObject({ status: 200, body: { session: { id: FIRST, state: "connected" } } });
  expect(JSON.parse(await firstMessage(FIRST, token))).toMatchObject({ t: "meta", w: 1280, h: 800 });

  const again = await redeem(link);
  expect(again.status).toBe(401);
  expect(again.body.token).toBeUndefined();
  // the session the first use opened goes on
  expect((await call("GET", path(), token)).status).toBe(200);
});

it("opens that one session and nothing else of the person", async () => {
  const { token, session } = (await redeem((await makeLink()).link)).body;
  expect(session).toMatchObject({ label: "ABCDEF", scopes: ["client"], remoteSession: { botId: BOT, id: FIRST } });
  for (const [method, target] of [
    ["GET", path(SECOND)], ["GET", `/api/bots/${BOT}/remote-sessions`], ["GET", `/api/bots/bot-2/remote-sessions/${FIRST}`],
    ["POST", path(FIRST, "/link")], ["POST", path(FIRST, "/resume")], ["POST", path(FIRST, "/shell")],
    ["GET", "/api/bots"], ["GET", "/api/auth/session"], ["POST", "/api/auth/stream-ticket"], ["GET", "/api/me/sessions"], ["GET", "/api/config"],
  ] as const) {
    expect(await call(method, target, token), `${method} ${target}`).toMatchObject({ status: 403, body: { code: "remote_session_scope" } });
  }
  expect(await firstMessage(SECOND, token)).toBe("closed");
  // no reader takes it for the person's own session
  expect(registry.authenticate(token)).toBeNull();
  expect(registry.forPrincipal(ADA).map((row) => row.label)).toEqual(["Ada's browser"]);
  expect(registry.delegate(session.id)).toBeNull();
  // listed with the person's sessions, and ended there
  expect(registry.list().map((row) => row.id)).toContain(session.id);
  registry.revoke(session.id);
  expect(await call("GET", path(), token)).toMatchObject({ status: 401, body: { code: "session_revoked" } });
});

it("is made by the person whose session it is, for a session that is open", async () => {
  const other = registry.issue({ label: "Other", scopes: ["client"], principalId: "pr_other" }).token;
  expect((await call("POST", path(FIRST, "/link"), other)).status).toBe(404);
  expect((await call("POST", path("ffffffffffff", "/link"), person)).status).toBe(404);
  expect((await call("POST", path(FIRST, "/link"))).status).toBe(403);
  const bot = registry.actAs({ principalId: ADA, scopes: ["client"], label: "Bot act" })!.token;
  expect(await call("POST", path(FIRST, "/link"), bot)).toMatchObject({ status: 403, body: { code: "person_required" } });
  await remote.close(ADA, BOT, FIRST);
  expect((await call("POST", path(FIRST, "/link"), person)).status).toBe(404);
});

it("is redeemed only as a remote session link, and leaves an ordinary pairing code alone", async () => {
  const { link } = await makeLink();
  const code = new URL(link).hash.slice("#code=".length);
  expect((await call("POST", "/api/auth/pair", undefined, { code })).status).toBe(401);
  expect((await call("POST", "/api/auth/pair", undefined, { code, cookie: true })).status).toBe(401);
  expect((await call("POST", "/api/auth/pair", undefined, { code, preview: true })).status).toBe(401);
  expect((await redeem(link, { cookie: true })).status).toBe(400);
  const device = registry.openPairing({ label: "Phone" });
  expect((await redeem(`${base}/#code=${device.credential}`)).status).toBe(401);
  expect((await call("POST", "/api/auth/pair", undefined, { code: device.code })).status).toBe(200);
  // none of these spent the link
  expect((await redeem(link)).status).toBe(200);
});

it("expires unused like a pairing code, and ends with the remote session", async () => {
  const unused = (await makeLink()).link;
  clock += PAIRING_CODE_TTL_MS + 1;
  expect((await redeem(unused)).status).toBe(401);

  const { token, session } = (await redeem((await makeLink()).link)).body;
  expect(session.expiresAt).toBeLessThan(clock + HOUR);
  expect((await call("GET", path(), token)).status).toBe(200);
  // use never renews it past the end of the remote session
  clock = session.expiresAt + 1;
  expect(session.expiresAt).toBeLessThan(clock + SESSION_TTL_MS);
  expect(await call("GET", path(), token)).toMatchObject({ status: 401, body: { code: "session_expired" } });
});

it.each([
  ["by its support code", () => remote.endByCode(ADA, BOT, "ABCDEF")],
  ["by an administrator", () => remote.adminClose(FIRST)],
  ["with its person's data", () => remote.forgetPerson(ADA)],
])("ends when the remote session is ended %s", async (_how, end) => {
  const { token } = (await redeem((await makeLink()).link)).body;
  await end();
  expect(await call("GET", path(), token)).toMatchObject({ status: 401, body: { code: "session_revoked" } });
});

it("ends with the remote session when it is closed early, used or not", async () => {
  const used = (await redeem((await makeLink()).link)).body;
  const unused = (await makeLink()).link;
  await remote.close(ADA, BOT, SECOND);
  expect((await call("GET", path(), used.token)).status).toBe(200);
  await remote.close(ADA, BOT, FIRST);
  expect(await call("GET", path(), used.token)).toMatchObject({ status: 401, body: { code: "session_revoked" } });
  expect(registry.list().map((row) => row.id)).not.toContain(used.session.id);
  expect((await redeem(unused)).status).toBe(401);
  // the person's own session is untouched
  expect(registry.authenticate(person)).not.toBeNull();
});

it("ends with the account of the session that made it, used or not", async () => {
  person = registry.issue({ label: "Ada by email", scopes: ["client"], principalId: ADA, userId: "u-1", email: "ada@example.com" }).token;
  const used = (await redeem((await makeLink()).link)).body;
  const unused = (await makeLink()).link;
  expect((await call("GET", path(), used.token)).status).toBe(200);
  members.clear();
  expect(await call("GET", path(), used.token)).toMatchObject({ status: 401, body: { code: "session_revoked" } });
  const late = await redeem(unused);
  expect((await call("GET", path(), late.body.token)).status).toBe(401);
});

it("carries the provider account of its maker, never the grant", async () => {
  person = registry.issue({ label: "Ada signed in", scopes: ["client"], principalId: ADA, idp: { iss: "https://id.example.com", sub: "ada", role: "admin", grantRef: "g-1" } }).token;
  const { session } = (await redeem((await makeLink()).link)).body;
  expect(registry.byId(session.id)?.idp).toEqual({ iss: "https://id.example.com", sub: "ada" });
});

it("survives a restart as that one session, kept apart from the sessions an older version reads", async () => {
  const { link } = await makeLink();
  const { token } = (await redeem(link)).body;
  const stored = readFileSync(join(dir, "sessions.json"), "utf8");
  expect(stored).not.toContain(token);
  expect(stored).not.toContain(new URL(link).hash.slice("#code=".length));
  expect(JSON.parse(stored)).toMatchObject({ sessions: [{ label: "Ada's browser" }], remoteSessions: [{ remoteSession: { id: FIRST } }] });
  registry.close();
  const again = new SessionRegistry({ file: join(dir, "sessions.json"), now: () => clock });
  expect(again.authenticate(token)).toBeNull();
  expect(again.authenticate(token, { narrowed: true })?.remoteSession).toMatchObject({ botId: BOT, id: FIRST });
});
