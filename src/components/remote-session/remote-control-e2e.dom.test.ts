// @vitest-environment happy-dom
// Set SAGAX_REMOTE_AGENT_SOURCE to a sagax-remote-access checkout to run
// the production app stream with a generated desktop. Without it the original
// Windows script protocol fixture still runs on machines without Go.
import { buildControlAgent } from "../../../server/testing/build-control-agent.ts";
import { tmpdir } from "node:os";
import { createInterface } from "node:readline";
import { spawn } from "node:child_process";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { Socket as NetSocket } from "node:net";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { WebSocket as NodeWebSocket } from "ws";

import { createElement, useState, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterAll, beforeAll, expect, it, vi } from "vitest";

import { HELPER_FRAME_JPEG, HELPER_FRAME_META } from "../../../shared/remote-control.ts";
import { createRemoteControlRoutes } from "../../../server/routes/remote-control.ts";
import type { RequestAuth } from "../../../server/auth/request-auth.ts";
import { createRemoteControlSessions, type ControlAuditEvent, type ControlProcess } from "../../../server/remote-support/remote-control-session.ts";
import { useRemoteControl } from "./use-remote-control";

const api = vi.hoisted(() => vi.fn());
vi.mock("@/state/store", () => ({ api, ApiError: class extends Error {} }));

// The DOM environment gives import.meta.url an http scheme, so the agent is
// found from the run's folder (vitest runs from the repository root).
const AGENT = resolve(process.cwd(), "server/testing/synthetic-control-agent.mjs");
const source = process.env.SAGAX_REMOTE_AGENT_SOURCE;
const os = process.platform === "win32" ? "windows" : process.platform === "darwin" ? "macos" : "linux";
let buildDir: string | undefined;
let binary: string | undefined;
let exited: Promise<number | null> | undefined;
const SESSION = "a1b2c3d4e5f6";
const BOT = "bot-e2e";
const PATH = `/api/bots/${BOT}/remote-sessions/${SESSION}/control`;
const SIZE = { w: 320, h: 200 };

type Entry = { dir: string; kind: string; detail: string };
const transcript: Entry[] = [];
const record = (dir: string, kind: string, detail: string) => { transcript.push({ dir, kind, detail: detail.length > 80 ? `${detail.slice(0, 60)}... (${detail.length} bytes)` : detail }); };
/** What the agent was told to do: its lines, without the protocol handshakes. */
const agentLines = () => transcript.filter((entry) => entry.dir === "server->agent" && entry.kind === "line" && !entry.detail.startsWith("{")).map((entry) => entry.detail);

/** The remote computer: a real process on real pipes, started where the
 * session would start tailcat. Its bytes are watched on the way in and out. */
function spawnAgent(): ControlProcess {
  const child = spawn(binary ?? process.execPath, binary ? [] : [AGENT], {
    windowsHide: true,
    stdio: "pipe",
    env: { ...process.env, SYNTHETIC_AGENT_WIDTH: String(SIZE.w), SYNTHETIC_AGENT_HEIGHT: String(SIZE.h), SYNTHETIC_AGENT_FRAME_MS: "120" },
  });
  exited = new Promise((done) => child.once("close", done));
  createInterface({ input: child.stderr }).on("line", (line) => {
    const [kind, ...detail] = line.split(" ");
    record("agent", kind!, detail.join(" "));
  });
  let buffered = Buffer.alloc(0);
  return {
    writeLine(line) { record("server->agent", "line", line); child.stdin.write(`${line}\n`); },
    onStdout(cb) {
      child.stdout.on("data", (chunk: Buffer) => {
        buffered = Buffer.concat([buffered, chunk]);
        let at = 0;
        while (buffered.length - at >= 5) {
          const type = buffered[at]!;
          const length = buffered.readUInt32BE(at + 1);
          if (buffered.length - at - 5 < length) break;
          const kind = type === HELPER_FRAME_META ? "meta" : type === HELPER_FRAME_JPEG ? "frame" : `type-0x${type.toString(16)}`;
          record("agent->server", kind, `${length} bytes`);
          at += 5 + length;
        }
        buffered = buffered.subarray(at);
        cb(chunk);
      });
    },
    onExit(cb) { child.on("close", cb); child.on("error", cb); },
    endInput() { child.stdin.end(); },
    kill() { child.kill("SIGTERM"); },
  };
}

const audit: ControlAuditEvent[] = [];
const closed: string[] = [];
const sessions = createRemoteControlSessions({
  audit: { write: (event) => audit.push(event) },
  spawn: () => spawnAgent(),
});

/** The raw connection of the upgrade in flight, handed to the route as the
 * server hands it. */
let upgrading: { socket: NetSocket; head: Buffer } | undefined;

/** The real route on a real socket: no fake socket, no fake session. */
const route = createRemoteControlRoutes({
  principalId: () => "person-1",
  live: () => true,
  upgrade: () => (upgrading ? { ...upgrading, release() {} } : undefined),
  openControl(input) {
    record("viewer<->server", "open", `session ${input.id}`);
    return sessions.open({
      session: { id: input.id, ...(binary ? { client: "app" as const, os } : { os: "windows" as const }), endAt: new Date(Date.now() + 600_000).toISOString() },
      tunnel: { keyPath: "/unused-key", address: "unused" },
      bin: "tailcat",
      principalId: input.principalId,
      botId: input.botId,
      technician: "A. Tremblay",
      onMeta: input.onMeta,
      onFrame: input.onFrame,
      onVideo: input.onVideo,
      onCodecOffer: input.onCodecOffer,
      onClosed: (reason) => { closed.push(reason); input.onClosed(reason); },
    });
  },
});

const server = createServer((_req, res) => { res.writeHead(404).end(); });
server.on("upgrade", (req: IncomingMessage, socket: NetSocket, head: Buffer) => {
  upgrading = { socket, head };
  void route({
    req,
    res: { detachSocket() {} } as unknown as ServerResponse,
    path: PATH,
    method: req.method ?? "GET",
    auth: {} as RequestAuth,
    json: () => undefined,
  } as never);
});

/** The viewer's WebSocket over the real one: same events, bytes as buffers. */
class Socket {
  static CONNECTING = 0;
  static OPEN = 1;
  static CLOSING = 2;
  static CLOSED = 3;
  binaryType = "arraybuffer" as const;
  readyState = 0;
  onopen: ((event: unknown) => void) | null = null;
  onmessage: ((event: { data: unknown }) => void) | null = null;
  onclose: ((event: { code?: number; reason?: string }) => void) | null = null;
  private ws: InstanceType<typeof NodeWebSocket>;
  constructor(url: string) {
    this.ws = new NodeWebSocket(url);
    this.ws.binaryType = "nodebuffer";
    this.ws.on("open", () => { this.readyState = 1; this.onopen?.({}); });
    this.ws.on("message", (data: Buffer, isBinary: boolean) => {
      if (isBinary) {
        const bytes = new Uint8Array(data);
        if (bytes[0] === HELPER_FRAME_JPEG) firstPicture ??= bytes.subarray(1);
        record("server->viewer", "binary", `${bytes[0]} + ${bytes.length - 1} bytes`);
        this.onmessage?.({ data: bytes.buffer });
      } else {
        const text = String(data);
        record("server->viewer", "text", text);
        this.onmessage?.({ data: text });
      }
    });
    this.ws.on("close", (code: number, reason: Buffer) => { this.readyState = 3; this.onclose?.({ code, reason: reason.toString() }); });
    this.ws.on("error", () => { /* the close follows */ });
  }
  send(data: string) { record("viewer->server", "text", data); this.ws.send(data); }
  close() { this.ws.close(); }
}

let firstPicture: Uint8Array | undefined;
let live: ReturnType<typeof useRemoteControl>;
let giveControl: (on: boolean) => void = () => {};
let root: Root;
let host: HTMLElement;

function Viewer(): ReactNode {
  const [granted, setGranted] = useState(false);
  giveControl = setGranted;
  // The stand-in pipe is the script session. The viewer is told the computer
  // is Linux, so Command leaves as Control on the way to the agent.
  live = useRemoteControl(BOT, SESSION, { live: true, granted, os: "linux" });
  return createElement("div", { ref: live.surfaceRef, tabIndex: 0 });
}

async function until(check: () => boolean, what: string) {
  for (let i = 0; i < 200; i++) {
    if (check()) return;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error(`timed out waiting for ${what}`);
}

beforeAll(async () => {
  if (source) {
    buildDir = mkdtempSync(join(tmpdir(), "control-agent-"));
    binary = buildControlAgent(source, buildDir);
  }
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("no port");
  (window as unknown as { happyDOM: { setURL(url: string): void } }).happyDOM.setURL(`http://127.0.0.1:${address.port}${PATH}`);
  vi.stubGlobal("WebSocket", Socket);
  api.mockResolvedValue({ session: { id: SESSION, state: "connected" } });
  vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:synthetic");
  vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  root.render(createElement(Viewer));
  await until(() => live?.phase === "active", "the first picture");
  await until(() => transcript.filter((entry) => entry.kind === "binary").length > 1, "a second picture");
  live.surfaceRef.current?.focus();
}, 150_000);

afterAll(async () => {
  root?.unmount();
  host?.remove();
  sessions.closeSession(SESSION);
  await exited;
  if (buildDir) rmSync(buildDir, { recursive: true, force: true });
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  server.close();
  // The transcript is the proof the run kept: it goes to the console, and to
  // a folder of the run's choosing when SAGAX_REMOTE_CONTROL_TRANSCRIPT is set.
  const lines = transcript.map((entry) => JSON.stringify(entry));
  console.info(lines.join("\n"));
  const dir = process.env.SAGAX_REMOTE_CONTROL_TRANSCRIPT;
  if (dir) { mkdirSync(dir, { recursive: true }); writeFileSync(join(dir, "transcript.jsonl"), lines.join("\n")); }
});

it("carries the screen size and the generated pictures from the agent to the viewer", () => {
  expect(live.aspect).toBe(SIZE.w / SIZE.h);
  expect(live.frameUrl).toBe("blob:synthetic");
  expect(closed).toEqual([]);
  const meta = transcript.filter((entry) => entry.kind === "meta");
  if (binary) {
    expect(meta.length).toBeGreaterThanOrEqual(2); // size then v4 hello
    expect(firstPicture?.slice(0, 2)).toEqual(new Uint8Array([0xff, 0xd8]));
    expect(firstPicture?.slice(-2)).toEqual(new Uint8Array([0xff, 0xd9]));
  } else {
    expect(meta).toHaveLength(2); // size then negotiated screens
  }
  expect(meta[0]!.detail).toBe(`${JSON.stringify({ w: SIZE.w, h: SIZE.h }).length} bytes`);
  // Every picture the agent drew reached the viewer tagged as a JPEG frame.
  const pictures = transcript.filter((entry) => entry.dir === "server->viewer" && entry.kind === "binary" && entry.detail.startsWith(`${HELPER_FRAME_JPEG} + `));
  expect(pictures.length).toBeGreaterThan(1);
  expect(agentLines()).toHaveLength(binary ? 0 : 1); // only the script session delivers a program
});

it("sends nothing until control is granted, then the pointer, the wheel and the keys", async () => {
  const surface = live.surfaceRef.current!;
  surface.getBoundingClientRect = () => ({ left: 0, top: 0, width: SIZE.w, height: SIZE.h, right: SIZE.w, bottom: SIZE.h, x: 0, y: 0, toJSON: () => ({}) }) as DOMRect;
  live.onPointerMove({ clientX: 80, clientY: 50 });
  live.onPointerDown({ clientX: 80, clientY: 50, button: 0, preventDefault() {} });
  await new Promise((resolve) => setTimeout(resolve, 100));
  // The viewer holds the input back itself while control is not granted.
  expect(agentLines()).toHaveLength(binary ? 0 : 1);

  giveControl(true);
  await until(() => audit.some((event) => event.kind === "control.grant"), "the grant");

  live.onPointerMove({ clientX: 80, clientY: 50 });
  await until(() => agentLines().some((line) => line.startsWith("m ")), "the pointer move");
  expect(agentLines().at(-1)).toBe(`m ${Math.round((80 / SIZE.w) * 10000)} ${Math.round((50 / SIZE.h) * 10000)}`);

  live.onPointerDown({ clientX: 80, clientY: 50, button: 0, preventDefault() {} });
  live.onPointerUp({ button: 0, preventDefault() {} });
  live.onWheel({ deltaY: -100, preventDefault() {} });
  await until(() => agentLines().some((line) => line.startsWith("w ")), "the wheel");
  expect(agentLines()).toContain("d 0");
  expect(agentLines()).toContain("u 0");
  expect(agentLines().some((line) => /^w -?\d+$/.test(line))).toBe(true);

  window.dispatchEvent(new KeyboardEvent("keydown", { key: "a", bubbles: true }));
  await until(() => agentLines().includes('x "a"'), "the typed letter");
  window.dispatchEvent(new KeyboardEvent("keyup", { key: "a", bubbles: true }));

  // Command itself never arrives (focus landed while it was already held).
  // Select-all and copy still leave as one Control chord each, and a repeat does not.
  const chord = (type: "keydown" | "keyup", key: string, repeat = false) => {
    window.dispatchEvent(new KeyboardEvent(type, { key, code: `Key${key.toUpperCase()}`, metaKey: true, repeat, bubbles: true, cancelable: true }));
  };
  chord("keydown", "a");
  chord("keydown", "a", true);
  chord("keyup", "a");
  chord("keydown", "c");
  chord("keyup", "c");
  await until(() => agentLines().filter((line) => line.startsWith("k ")).length >= 8, "Control+A and Control+C");
  expect(agentLines().filter((line) => line.startsWith("k "))).toEqual([
    "k 17 1", "k 65 1", "k 65 0", "k 17 0",
    "k 17 1", "k 67 1", "k 67 0", "k 17 0",
  ]);
});

it("lifts a held button when the window loses focus", async () => {
  live.onPointerDown({ clientX: 10, clientY: 10, button: 0, preventDefault() {} });
  await until(() => agentLines().at(-1) === "d 0", "the held button");
  window.dispatchEvent(new Event("blur"));
  await until(() => agentLines().at(-1) === "u 0", "the lifted button");
});

it.skipIf(source)("receives the selected desktop and clicks it through the same session", async () => {
  expect(live.picker?.screens.map(screen => screen.id)).toEqual(["left", "right"]);
  expect(live.picker?.current).toBe("left");
  live.picker!.select("right");
  await until(() => live.picker?.current === "right" && !live.picker.pending, "the right display");
  const picture = vi.mocked(URL.createObjectURL).mock.calls.at(-1)![0] as Blob;
  expect(Buffer.from(await picture.arrayBuffer()).includes(Buffer.from("Screen\0right"))).toBe(true);
  live.onPointerDown({ clientX: 160, clientY: 50, button: 0, preventDefault() {} });
  live.onPointerUp({ button: 0, preventDefault() {} });
  await until(() => transcript.some(entry => entry.kind === "click" && entry.detail === "right 160 50"), "the right desktop click");
  expect(closed).toEqual([]);
});

it("ends the agent when the viewer leaves", async () => {
  root.unmount();
  await until(() => closed.length > 0, "the session to close");
  expect(closed).toEqual(["closed"]);
  expect(audit.at(-1)?.kind).toBe("control.stop");
});
it.runIf(source)("applies the relayed input through the agent guard and stops on EOF", async () => {
  expect(await exited).toBe(0);
  const applied = transcript.filter((entry) => entry.kind === "applied").map((entry) => entry.detail);
  expect(applied).toContain("m 2500 2500");
  expect(applied).toEqual(agentLines());
  expect(transcript).toContainEqual({ dir: "agent", kind: "audit", detail: "control.stop" });
});
