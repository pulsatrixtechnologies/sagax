// A throwaway server process for the restart trial of #9912 (server/remote-session-restart.e2e.test.ts):
// the real remote session service and its real routes on a real HTTP port,
// with a fake gateway answer and a fake control helper. The test SIGKILLs it
// and starts it again on the same data folder; anything the session needs to
// come back after that must already be on disk.
//
//   SAGAX_RESTART_DATA    the data folder (remote-sessions.json lives here)
//   SAGAX_RESTART_HOME    the Flow home (tailcat/<id>/ carries the tunnel)
//   SAGAX_RESTART_PUBLISH the 12-hex session id to publish before READY (else empty)
//   SAGAX_RESTART_GATEWAY the answer the fake gateway gives (default "connected")
//
// Prints "READY <port> <sessionId>" on stdout once it serves.
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { Socket } from "node:net";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";

import { HELPER_FRAME_JPEG, HELPER_FRAME_META } from "../../shared/remote-control.ts";
import { json, readBody } from "../harness/http.ts";
import { createRemoteControlRoutes, isRemoteControlPath } from "../routes/remote-control.ts";
import { createRemoteSessionRoutes } from "../routes/remote-sessions.ts";
import type { RouteContext } from "../routes/table.ts";
import { createRemoteSessionService } from "../remote-support/remote-sessions.ts";
import type { ControlProcess } from "../remote-support/remote-control-session.ts";
import { TerminalResourceRegistry } from "../terminal-resources/registry.ts";

const PRINCIPAL = "viewer";

/** One frame on the helper's stdout: a type byte, a big-endian length, the payload. */
function frame(type: number, payload: Buffer): Buffer {
  const head = Buffer.alloc(5);
  head[0] = type;
  head.writeUInt32BE(payload.length, 1);
  return Buffer.concat([head, payload]);
}

/** The fake control helper: a screen size once, then a small frame every
 * 100 ms, until the server closes it. It never runs a real command. */
function fakeControlHelper(): ControlProcess {
  let emit: ((chunk: Buffer) => void) | null = null;
  const timer = setInterval(() => {
    emit?.(frame(HELPER_FRAME_JPEG, Buffer.from([0xff, 0xd8, 0xff, 0xd9])));
  }, 100);
  timer.unref();
  return {
    writeLine() { /* the preamble and the viewer's events go nowhere */ },
    onStdout(cb) {
      emit = cb;
      cb(frame(HELPER_FRAME_META, Buffer.from(JSON.stringify({ w: 1280, h: 800 }))));
    },
    onExit() { /* the helper never exits on its own */ },
    endInput() {},
    kill() { clearInterval(timer); },
  };
}

async function main(): Promise<void> {
  const dataDir = process.env.SAGAX_RESTART_DATA!;
  const home = process.env.SAGAX_RESTART_HOME!;
  const publishId = process.env.SAGAX_RESTART_PUBLISH?.trim() ?? "";
  const gatewayState = process.env.SAGAX_RESTART_GATEWAY?.trim() || "connected";

  const sessions = createRemoteSessionService({
    dataDir,
    home: () => home,
    store: { bot: () => ({ name: "Wren" }), appendMessage: () => ({ id: "card" }), patchMessage: () => {} } as never,
    registry: new TerminalResourceRegistry(),
    sessions: {} as never,
    access: () => ({ organization: true, admin: false, ownsBot: true }),
    owner: () => PRINCIPAL,
    // the tunnel never leads anywhere: every probe fails fast
    run: async () => ({ code: 255, stdout: "", stderr: "" }),
    controlSpawn: fakeControlHelper,
  });

  const sessionRoutes = createRemoteSessionRoutes({
    sessions,
    principalId: () => PRINCIPAL,
    resumeStatus: async () => ({ state: gatewayState }),
  });
  const upgrades = new Map<IncomingMessage, { socket: Socket; head: Buffer; release(): void }>();
  const controlRoutes = createRemoteControlRoutes({
    principalId: () => PRINCIPAL,
    live: () => true,
    upgrade: (req) => upgrades.get(req),
    openControl: (input) => sessions.openControl(input),
  });

  // The route only writes to res before the handshake; on the socket path it
  // detaches it and answers on the raw socket, so a stand-in is enough there.
  const socketRes = { detachSocket() {}, writeHead() {}, end() {}, headersSent: true } as unknown as ServerResponse;

  async function dispatch(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    const ctx: RouteContext = {
      req, res, url, path: url.pathname, method: req.method ?? "GET",
      auth: {} as never, json, readBody,
    };
    const out = isRemoteControlPath(url.pathname) ? await controlRoutes(ctx) : await sessionRoutes(ctx);
    if (out === undefined && !res.headersSent) { res.writeHead(404, { "content-type": "application/json" }); res.end("{}"); }
  }

  const server = createServer((req, res) => { void dispatch(req, res); });
  // An upgrade request never reaches the request handler: Node emits
  // "upgrade" for it, so the control route is served from here.
  server.on("upgrade", (req, socket, head) => {
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    if (!isRemoteControlPath(url.pathname)) { socket.destroy(); return; }
    upgrades.set(req, { socket: socket as Socket, head, release() {} });
    void dispatch(req, socketRes);
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  const port = typeof address === "object" && address ? address.port : 0;

  if (publishId) {
    const dir = path.join(home, "tailcat", publishId);
    mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(dir, "address"), "tcrestarttest0000000000001");
    writeFileSync(path.join(dir, "client.private.json"), "{}");
    await sessions.publish({
      id: publishId, botId: "bot", threadId: "thread-1", principalId: PRINCIPAL,
      code: "ABCDEF", os: "windows", elevated: false,
      endAt: new Date(Date.now() + 3_600_000).toISOString(),
    });
  }
  console.log(`READY ${port} ${publishId}`);
}

void main();