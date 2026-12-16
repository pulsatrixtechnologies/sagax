// The per-session screen statistics (plan 4b): counted while live control
// streams, read on the session card and in the bot's publish answer. These
// fail without the aggregation: the view carries no stats at all.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { HELPER_FRAME_JPEG } from "../../shared/remote-control.ts";
import type { Message, Store } from "../store.ts";
import { TerminalResourceRegistry } from "../terminal-resources/registry.ts";
import { createRemoteSessionService, type PublishRemoteSession } from "./remote-sessions.ts";
import type { ControlAuditEvent, ControlProcess, SpawnControl } from "./remote-control-session.ts";
import type { OpenSessionControlInput } from "./remote-control-stats.ts";

const ADDRESS = "tcABCDEFGHJKMNPQRSTUVWXYZ234567890abcd";
const ID = "8f2a0c1d2e3f";
const PERSON = "person-1";
const BOT = "bot-1";
const THREAD = "thread-1";

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function frame(payload: Uint8Array): Uint8Array {
  const out = new Uint8Array(5 + payload.length);
  out[0] = HELPER_FRAME_JPEG;
  out[1] = (payload.length >>> 24) & 0xff;
  out[2] = (payload.length >>> 16) & 0xff;
  out[3] = (payload.length >>> 8) & 0xff;
  out[4] = payload.length & 0xff;
  out.set(payload, 5);
  return out;
}

class FakeProc implements ControlProcess {
  private stdout: ((chunk: Uint8Array) => void) | null = null;
  writeLine() {}
  onStdout(cb: (chunk: Uint8Array) => void) { this.stdout = cb; }
  onExit() {}
  endInput() {}
  kill() {}
  emit(chunk: Uint8Array) { this.stdout?.(chunk); }
}

const open: PublishRemoteSession = {
  id: ID,
  botId: BOT,
  threadId: THREAD,
  principalId: PERSON,
  code: "8F2NZU",
  os: "windows",
  elevated: false,
  endAt: "2026-12-16T17:00:00.000Z",
};

function harness() {
  const dataDir = mkdtempSync(path.join(tmpdir(), "sagax-stats-"));
  const home = mkdtempSync(path.join(tmpdir(), "sagax-stats-flow-"));
  roots.push(dataDir, home);
  const dir = path.join(home, "tailcat", ID);
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, "address"), `${ADDRESS}\n`, { mode: 0o600 });
  writeFileSync(path.join(dir, "client.private.json"), "{}\n", { mode: 0o600 });
  const procs: FakeProc[] = [];
  const audit: ControlAuditEvent[] = [];
  const messages: Message[] = [];
  let clock = Date.parse("2026-12-16T15:00:00.000Z");
  const spawn: SpawnControl = () => { const proc = new FakeProc(); procs.push(proc); return proc; };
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
  const service = createRemoteSessionService({
    dataDir,
    store,
    registry: new TerminalResourceRegistry(),
    sessions: { open: async () => ({ id: "term-1", status: "connecting" }) } as never,
    access: () => ({ organization: true, admin: false, ownsBot: true }),
    owner: () => PERSON,
    run: async () => ({ code: 0, stdout: "", stderr: "" }),
    home: () => home,
    now: () => clock,
    systemSsh: () => "/usr/bin/ssh",
    controlSpawn: spawn,
    controlAudit: { write: (event: ControlAuditEvent) => audit.push(event) },
  });
  return { service, procs, audit, messages, tick: (ms: number) => { clock += ms; } };
}

describe("session screen statistics", () => {
  it("counts frames, bytes, drops and consents while control streams, and freezes them on close", async () => {
    const { service, procs, tick, messages } = harness();
    await service.publish(open);
    const delivered: Uint8Array[] = [];
    const closed: string[] = [];
    const input: OpenSessionControlInput = {
      principalId: PERSON,
      botId: BOT,
      id: ID,
      onMeta: () => {},
      onFrame: (bytes: Uint8Array) => delivered.push(bytes),
      onClosed: (reason: string) => closed.push(reason),
    };
    const handle = service.openControl(input);
    expect("error" in handle).toBe(false);
    if ("error" in handle) return;
    const proc = procs[0]!;
    proc.emit(frame(new Uint8Array(100)));
    tick(1_000);
    proc.emit(frame(new Uint8Array(50)));
    handle.setControl(true);
    input.onDrop?.();
    tick(9_000);
    handle.close("closed");

    const view = service.list(PERSON, BOT).find((row) => row.id === ID)!;
    expect(view.stats).toEqual({ frames: 2, bytes: 150, fps: 0.2, drops: 1, consents: 1, durationMs: 10_000 });
    expect(delivered).toHaveLength(2);
    expect(closed).toEqual(["closed"]);
    // the card carries the frozen numbers once the control closed
    expect((messages[0]!.remoteSession as { stats?: unknown } | undefined)?.stats).toEqual(view.stats);
  });

  it("says nothing about the screen until it streamed", async () => {
    const { service } = harness();
    await service.publish(open);
    expect(service.list(PERSON, BOT)[0]!.stats).toBeUndefined();
  });
});