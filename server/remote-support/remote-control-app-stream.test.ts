// Live control of a computer that joined with the remote access app: the app
// serves the stream and asks the person there each time. Everything runs
// through the real session service, with only the tailcat process replaced.
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { HELPER_FRAME_JPEG, HELPER_FRAME_META } from "../../shared/remote-control.ts";
import type { RemoteSessionClient, RemoteSessionOs } from "../../shared/remote-session.ts";
import type { Store } from "../store.ts";
import { TerminalResourceRegistry } from "../terminal-resources/registry.ts";
import { CONSENT_HOLD_MS, type ControlAuditEvent, type ControlHandle, type ControlProcess } from "./remote-control-session.ts";
import type { OpenSessionControlInput } from "./remote-control-stats.ts";
import { createRemoteSessionRegistrar } from "./remote-session-register.ts";
import { createRemoteSessionService } from "./remote-sessions.ts";
import { rememberSession } from "./remote-support-local.ts";
import { createUnattendedHosts } from "./remote-unattended-hosts.ts";

const ADDRESS = "tcABCDEFGHJKMNPQRSTUVWXYZ234567890abcd";
const ID = "0123456789ab";
const CODE = "BQDHS7";
const A = "person-a";
const B = "person-b";
const BOT = "bot-1";
const BOT_B = "bot-2";
const THREAD = "thread-1";

class FakeProc implements ControlProcess {
  lines: string[] = [];
  killed = false;
  inputEnded = false;
  argv: string[];
  private stdout: ((chunk: Uint8Array) => void) | null = null;
  private exit: ((code?: number | null) => void) | null = null;
  constructor(argv: string[]) { this.argv = argv; }
  writeLine(line: string) { this.lines.push(line); }
  onStdout(cb: (chunk: Uint8Array) => void) { this.stdout = cb; }
  onExit(cb: (code?: number | null) => void) { this.exit = cb; }
  endInput() { this.inputEnded = true; }
  kill() { this.killed = true; }
  exits(code: number | null) { this.exit?.(code); }
  frame(type: number, payload: Uint8Array) {
    const out = Buffer.alloc(5 + payload.length);
    out[0] = type;
    out.writeUInt32BE(payload.length, 1);
    out.set(payload, 5);
    this.stdout?.(out);
  }
  /** What the app writes first, once the person accepted. */
  accept() { this.frame(HELPER_FRAME_META, new TextEncoder().encode('{"w":160,"h":96}')); }
  image() { this.frame(HELPER_FRAME_JPEG, new Uint8Array([0xff, 0xd8])); }
}

const roots: string[] = [];
function temp(): string {
  const dir = mkdtempSync(path.join(tmpdir(), "sagax-app-stream-"));
  roots.push(dir);
  return dir;
}
beforeEach(() => { vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] }); });
afterEach(() => {
  vi.useRealTimers();
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

async function connected(join: { client?: RemoteSessionClient; os?: RemoteSessionOs } = { client: "app" }) {
  const dir = temp();
  const endAt = new Date(Date.now() + 2 * 3_600_000).toISOString();
  await rememberSession(dir, CODE, ID, { rights: "standard", end_at: endAt, principalId: A, botId: BOT });
  writeFileSync(path.join(dir, "sessions", CODE, "technician.private.json"), "{}\n", { mode: 0o600 });
  writeFileSync(path.join(dir, "sessions", CODE, "address"), `${ADDRESS}\n`, { mode: 0o600 });
  const procs: FakeProc[] = [];
  const audit: ControlAuditEvent[] = [];
  const service = createRemoteSessionService({
    dataDir: temp(),
    supportDir: () => dir,
    store: {
      bot: (id: string) => ({ id, name: "Wren", color: "#336699" }),
      appendMessage: () => ({ id: "m1" }),
      patchMessage: () => null,
    } as unknown as Store,
    registry: new TerminalResourceRegistry(),
    sessions: {} as never,
    access: () => ({ organization: true, admin: false, ownsBot: true }),
    owner: () => A,
    run: async () => ({ code: 0, stdout: "", stderr: "" }),
    home: temp,
    controlAudit: { write: (event) => { audit.push(event); } },
    controlSpawn: (argv) => { const proc = new FakeProc(argv); procs.push(proc); return proc; },
  });
  // The same way in as production: Perspicax's connected status, observed.
  const registrar = createRemoteSessionRegistrar({
    publish: ({ open, ...who }) => service.publish({ ...open, ...who }),
    end: async () => undefined,
  });
  const call = (name: string, args: unknown, answer: unknown) => registrar.observe({
    threadId: THREAD, botId: BOT, principalId: A, name, args, result: { structuredContent: answer },
  });
  await call("remote_support_open", { session: ID, end_at: endAt, os: join.os ?? "macos" }, { code: CODE });
  await call("remote_support_status", { code: CODE }, { state: "connected", ...(join.client ? { client: join.client } : {}) });

  const view = (who: { principalId?: string; botId?: string } = {}) => {
    const seen = { metas: 0, frames: 0, closed: [] as string[] };
    const input: OpenSessionControlInput = {
      principalId: who.principalId ?? A, botId: who.botId ?? BOT, id: ID,
      onMeta: () => { seen.metas++; },
      onFrame: () => { seen.frames++; },
      onVideo: () => {},
      onCodecOffer: () => {},
      onClosed: (reason) => { seen.closed.push(reason); },
    };
    return { seen, opened: service.openControl(input) };
  };
  const take = () => {
    const { seen, opened } = view();
    if ("error" in opened) throw new Error(opened.error);
    opened.hello(["typed"]);
    opened.setControl(true);
    return { seen, handle: opened as ControlHandle };
  };
  return { service, procs, audit, view, take };
}

const HELLO = '{"t":"hello","v":4,"caps":["typed"]}';
const GRANT = '{"t":"grant","on":true}';
const UNGRANT = '{"t":"grant","on":false}';

describe("which stream a computer gets", () => {
  it.each(["windows", "macos", "linux"] as const)("opens the app's own port when a %s computer joined with the app", async (os) => {
    const { procs, take } = await connected({ client: "app", os });
    take();
    expect(procs).toHaveLength(1);
    expect(procs[0]!.argv.slice(1)).toEqual(["--key", expect.stringContaining("technician.private.json"), ADDRESS, "7417"]);
  });

  it.each([{ client: "script" as const }, {}])("keeps the PowerShell helper for %o", async (join) => {
    const { procs, take } = await connected({ ...join, os: "windows" });
    take();
    expect(procs[0]!.argv).toContain("ssh");
    expect(procs[0]!.argv.at(-1)).toContain("powershell.exe");
    // the program alone: the script knows neither a prompt nor a grant line
    expect(procs[0]!.lines).toHaveLength(2);
    expect(procs[0]!.lines[1]).toBe(HELLO);
  });

  it("never falls back to the script when the app's stream fails", async () => {
    const { procs, take } = await connected({ client: "app", os: "windows" });
    const { seen } = take();
    procs[0]!.exits(1);
    expect(seen.closed).toEqual(["helper_exit"]);
    take();
    expect(procs.map((proc) => proc.argv.at(-1))).toEqual(["7417", "7417"]);
  });
});

describe("the person's agreement, for each stream", () => {
  it("writes nothing and shows nothing before they accept", async () => {
    const { procs, audit, take } = await connected();
    const { seen, handle } = take();
    handle.input([{ t: "m", x: 1, y: 1 }, { t: "k", k: 65, d: 1 }, { t: "x", s: "secret" }]);
    expect(handle.selectScreen("2")).toBe(false);
    handle.releaseAll();
    expect(procs[0]!.lines).toEqual([]);
    expect(seen).toEqual({ metas: 0, frames: 0, closed: [] });
    expect(audit.map((event) => event.kind)).not.toContain("control.notice");

    procs[0]!.accept();
    // what was typed while they were deciding is gone, not replayed
    expect(procs[0]!.lines).toEqual([HELLO, GRANT]);
    expect(audit.map((event) => event.kind)).toContain("control.notice");
    procs[0]!.image();
    handle.input([{ t: "k", k: 65, d: 1 }]);
    expect(seen).toMatchObject({ metas: 1, frames: 1 });
    expect(procs[0]!.lines.at(-1)).toBe("k 65 1");
  });

  it("refuses an image that comes before the answer", async () => {
    const { procs, take } = await connected();
    const { seen } = take();
    procs[0]!.image();
    expect(seen).toEqual({ metas: 0, frames: 0, closed: ["protocol"] });
    expect(procs[0]!.killed).toBe(true);
  });

  it("ends the stream on a refusal, and asks again only when the viewer opens again", async () => {
    const { procs, take } = await connected();
    const { seen } = take();
    procs[0]!.exits(0);
    expect(seen).toEqual({ metas: 0, frames: 0, closed: ["host_closed"] });
    expect(procs).toHaveLength(1);
    take();
    expect(procs).toHaveLength(2);
    expect(procs[1]!.lines).toEqual([]);
  });

  it("ends the stream when they withdraw: no image and no input after it", async () => {
    const { procs, take } = await connected();
    const { seen, handle } = take();
    procs[0]!.accept();
    procs[0]!.image();
    procs[0]!.exits(0);
    const sent = procs[0]!.lines.length;
    procs[0]!.image();
    handle.input([{ t: "k", k: 65, d: 1 }]);
    expect(seen).toEqual({ metas: 1, frames: 1, closed: ["host_closed"] });
    expect(procs[0]!.lines).toHaveLength(sent);
  });

  it("does not carry one stream's answer to the next", async () => {
    const { procs, take } = await connected();
    take();
    procs[0]!.accept();
    const { seen, handle } = take();
    handle.input([{ t: "k", k: 65, d: 1 }]);
    expect(procs[0]!.inputEnded).toBe(true);
    expect(procs[1]!.lines).toEqual([]);
    expect(seen.metas).toBe(0);
  });

  it("gives control back upstream, and lets the app see the end before the process is stopped", async () => {
    const { procs, take } = await connected();
    const { handle } = take();
    procs[0]!.accept();
    handle.input([{ t: "k", k: 16, d: 1 }]);
    handle.setControl(false);
    expect(procs[0]!.lines.slice(-2)).toEqual(["k 16 0", UNGRANT]);
    handle.close("closed");
    expect(procs[0]!).toMatchObject({ inputEnded: true, killed: false });
    vi.advanceTimersByTime(1_000);
    expect(procs[0]!.killed).toBe(true);
  });
});

describe("a viewer that reconnects while the person decides", () => {
  it("keeps the one prompt and serves the new viewer only", async () => {
    const { procs, take } = await connected();
    const first = take();
    first.handle.viewerLeft();
    vi.advanceTimersByTime(CONSENT_HOLD_MS - 1);
    const second = take();
    first.handle.close("closed"); // the old socket's late close
    vi.advanceTimersByTime(CONSENT_HOLD_MS);
    expect(procs).toHaveLength(1);
    procs[0]!.accept();
    expect(first.seen).toEqual({ metas: 0, frames: 0, closed: [] });
    expect(second.seen.metas).toBe(1);
    expect(procs[0]!.lines).toEqual([HELLO, GRANT]);
    // nothing the old viewer still sends reaches the stream, or ends it
    first.handle.input([{ t: "k", k: 65, d: 1 }]);
    first.handle.setControl(false);
    first.handle.viewerLeft();
    expect(procs[0]!).toMatchObject({ lines: [HELLO, GRANT], inputEnded: false });
  });

  it("serves nobody when the answer comes with no viewer left", async () => {
    const { procs, take } = await connected();
    take().handle.viewerLeft();
    procs[0]!.accept();
    expect(procs[0]!).toMatchObject({ killed: true, lines: [] });
  });

  it("drops the request when no viewer comes back", async () => {
    const { procs, take } = await connected();
    take().handle.viewerLeft();
    vi.advanceTimersByTime(CONSENT_HOLD_MS);
    expect(procs[0]!.killed).toBe(true);
  });

  it("tells the returning viewer about a refusal instead of asking again", async () => {
    const { procs, view, take } = await connected();
    take().handle.viewerLeft();
    procs[0]!.exits(0);
    expect(view().opened).toEqual({ error: "The person at that computer did not accept." });
    expect(procs).toHaveLength(1);
    take(); // a new request, made by hand
    expect(procs).toHaveLength(2);
  });

  it("ends an accepted stream as soon as its viewer leaves", async () => {
    const { procs, take } = await connected();
    const { handle } = take();
    procs[0]!.accept();
    handle.viewerLeft();
    expect(procs[0]!.inputEnded).toBe(true);
    take();
    expect(procs).toHaveLength(2);
  });
});

describe("revocation", () => {
  it.each(["waiting", "held", "accepted"] as const)("closing the session cuts a stream that is %s, and nothing reopens it", async (state) => {
    const { service, procs, view, take } = await connected();
    const { seen, handle } = take();
    if (state === "held") handle.viewerLeft();
    if (state === "accepted") procs[0]!.accept();
    await service.adminClose(ID);
    expect(procs[0]!.inputEnded).toBe(true);
    procs[0]!.accept();
    procs[0]!.image();
    expect(seen.frames).toBe(0);
    expect(view().opened).toHaveProperty("error");
    expect(procs).toHaveLength(1);
  });
});

describe("who may open it", () => {
  it.each([
    ["another person", { principalId: B }],
    ["another person's bot", { principalId: B, botId: BOT_B }],
    ["another bot of the same person", { botId: BOT_B }],
  ])("refuses %s, and starts nothing", async (_who, caller) => {
    const { procs, view } = await connected();
    expect(view(caller).opened).toEqual({ error: "That remote session is not open." });
    expect(procs).toHaveLength(0);
  });

  it("does not let another person take over a request that waits for its viewer", async () => {
    const { procs, view, take } = await connected();
    take().handle.viewerLeft();
    expect(view({ principalId: B }).opened).toHaveProperty("error");
    procs[0]!.accept();
    expect(procs[0]!.killed).toBe(true);
    expect(procs).toHaveLength(1);
  });

  it("refuses a computer another organization enrolled: no session, so no stream", async () => {
    const { procs, view } = await connected();
    const hostId = `h_${"ab".repeat(16)}`;
    const calls: string[] = [];
    const hosts = createUnattendedHosts({
      seat: async () => ({
        botId: BOT_B, threadId: THREAD, end: async () => undefined,
        call: async (tool) => {
          calls.push(tool);
          return { status: 200, body: { text: JSON.stringify({ hosts: [{
            host_id: hostId, hostname: "Elsewhere", org: "Other organization", installed_by: "someone-else",
            created_at: new Date(Date.now() - 60_000).toISOString(), expires_at: new Date(Date.now() + 3_600_000).toISOString(),
          }] }) } };
        },
      }),
      local: () => ({ dir: temp() }),
      closeById: async () => false,
      audit: () => undefined,
      ownerSub: () => "person-b-subject",
    });
    expect(await hosts.open({ principalId: B }, hostId)).toMatchObject({ ok: false, error: "not_found" });
    expect(calls).not.toContain("remote_support_open");
    expect(view({ principalId: B, botId: BOT_B }).opened).toHaveProperty("error");
    expect(procs).toHaveLength(0);
  });
});
