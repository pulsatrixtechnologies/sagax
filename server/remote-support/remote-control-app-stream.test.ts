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
import { CONSENT_HOLD_MS, createRemoteControlSessions, type ControlAuditEvent, type ControlHandle, type ControlProcess } from "./remote-control-session.ts";
import type { OpenSessionControlInput } from "./remote-control-stats.ts";
import { screenshotPlan } from "./remote-session-probe.ts";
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

const HOST = `h_${"cd".repeat(16)}`;
const SHOT = "/tmp/px-sagax-shot.png";
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

async function connected(join: { client?: RemoteSessionClient; os?: RemoteSessionOs; hostId?: string } = { client: "app" }) {
  const dir = temp();
  const endAt = new Date(Date.now() + 2 * 3_600_000).toISOString();
  await rememberSession(dir, CODE, ID, { rights: "standard", end_at: endAt, principalId: A, botId: BOT, ...(join.hostId ? { hostId: join.hostId } : {}) });
  writeFileSync(path.join(dir, "sessions", CODE, "technician.private.json"), "{}\n", { mode: 0o600 });
  writeFileSync(path.join(dir, "sessions", CODE, "address"), `${ADDRESS}\n`, { mode: 0o600 });
  const procs: FakeProc[] = [];
  const audit: ControlAuditEvent[] = [];
  // the still picture: taken by one command, then copied here
  const still = { taken: 0, copied: () => {} };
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
    run: async (argv) => {
      if (argv[1] === "cp") { writeFileSync(argv.at(-1)!, PNG); still.copied(); }
      const taking = argv.at(-1) === screenshotPlan(join.os ?? "macos").command;
      if (taking) still.taken++;
      return { code: 0, stdout: taking ? SHOT : "", stderr: "" };
    },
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
  await call("remote_support_open", { session: ID, end_at: endAt, os: join.os ?? "macos", ...(join.hostId ? { host_id: join.hostId } : {}) }, { code: CODE });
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
  const picture = () => service.screen(A, BOT, ID);
  return { service, procs, audit, view, take, still, picture };
}

const HELLO = '{"t":"hello","v":4,"caps":["typed"]}';
const GRANT = '{"t":"grant","on":true}';
const UNGRANT = '{"t":"grant","on":false}';

describe("which stream a computer gets", () => {
  it.each(["windows", "macos", "linux"] as const)("opens the app's own port when a %s computer joined with the app", async (os) => {
    const { procs, take, service } = await connected({ client: "app", os });
    expect(service.list(A, BOT)[0]).toMatchObject({ os, client: "app" });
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

describe("the still picture follows the same agreement as the stream", () => {
  it("is not taken before a stream was asked for, nor while the person decides", async () => {
    const { still, picture, take } = await connected();
    expect(await picture()).toBeNull();
    const { handle } = take();
    expect(await picture()).toBeNull();
    handle.viewerLeft();
    expect(await picture()).toBeNull();
    expect(still.taken).toBe(0);
  });

  it("is not taken after a refusal", async () => {
    const { procs, still, picture, take } = await connected();
    take();
    procs[0]!.exits(0);
    expect(await picture()).toBeNull();
    expect(still.taken).toBe(0);
  });

  it("is served during an accepted stream only: not after they withdraw, nor to the next stream before its answer", async () => {
    const { procs, still, picture, take } = await connected();
    take();
    procs[0]!.accept();
    expect(await picture()).toEqual(PNG);
    procs[0]!.exits(0);
    expect(await picture()).toBeNull();
    take();
    expect(await picture()).toBeNull();
    expect(still.taken).toBe(1);
  });

  it.each(["leaves", "is replaced"])("is not taken once the viewer of an accepted stream %s", async (how) => {
    const { procs, still, picture, take } = await connected();
    const { handle } = take();
    procs[0]!.accept();
    if (how === "leaves") handle.viewerLeft();
    else take();
    expect(await picture()).toBeNull();
    expect(still.taken).toBe(0);
  });

  it.each(["withdraws", "withdraws, then accepts another stream"])("is dropped when the person %s while it travels", async (how) => {
    const { procs, still, picture, take } = await connected();
    take();
    procs[0]!.accept();
    still.copied = () => {
      procs[0]!.exits(0);
      if (how === "withdraws") return;
      take();
      procs[1]!.accept();
    };
    expect(await picture()).toBeNull();
    expect(still.taken).toBe(1);
  });

  it.each([
    ["an enrolled computer, on the agreement given at install", { client: "app" as const, hostId: HOST }],
    ["a computer that joined with the script", { client: "script" as const }],
    ["a computer that did not say how it joined", {}],
  ])("is served without a stream for %s", async (_which, join) => {
    const { service, picture } = await connected(join);
    expect(await picture()).toEqual(PNG);
    expect(service.list(A, BOT)[0]).not.toHaveProperty("screenAsks");
  });

  it("is told to the card, which then asks for no picture, and leaves commands and files alone", async () => {
    const { service } = await connected();
    expect(service.list(A, BOT)[0]).toMatchObject({ screenAsks: true });
    expect(service.adminRows()[0]).toMatchObject({ screenAsks: true });
    expect(await service.exec({ principalId: A, botId: BOT, threadId: THREAD, command: "uptime" })).toMatchObject({ exitCode: 0 });
    expect(await service.download(A, BOT, ID, "/tmp/notes.txt")).toMatchObject({ name: "notes.txt" });
  });
});

describe("revocation", () => {
  it("refuses a stream once the session ended, even while its tunnel is still here", async () => {
    const { service, procs, view } = await connected();
    await service.endByCode(A, BOT, CODE);
    expect(view().opened).toEqual({ error: "That remote session is not open." });
    expect(procs).toHaveLength(0);
  });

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

  it.each([
    ["person", { principalId: B, botId: BOT }],
    ["bot", { principalId: A, botId: BOT_B }],
  ])("never hands a waiting request to another %s, whoever asks the manager itself", (_who, other) => {
    const procs: FakeProc[] = [];
    const controls = createRemoteControlSessions({ audit: { write: () => {} }, spawn: (argv) => { const proc = new FakeProc(argv); procs.push(proc); return proc; } });
    const open = (who: { principalId: string; botId: string }) => {
      let metas = 0;
      const handle = controls.open({
        ...who, bin: "tailcat", tunnel: { keyPath: "key", address: ADDRESS },
        session: { id: ID, os: "macos", client: "app", endAt: new Date(Date.now() + 3_600_000).toISOString() },
        onMeta: () => { metas++; }, onFrame: () => {}, onVideo: () => {}, onCodecOffer: () => {}, onClosed: () => {},
      });
      if ("error" in handle) throw new Error(handle.error);
      return { handle, metas: () => metas };
    };
    open({ principalId: A, botId: BOT }).handle.viewerLeft();
    const second = open(other);
    expect(procs).toHaveLength(2);
    expect(procs[0]!.killed).toBe(true);
    procs[0]!.accept();
    expect(second.metas()).toBe(0);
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
