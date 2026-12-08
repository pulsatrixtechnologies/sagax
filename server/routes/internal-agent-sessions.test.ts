// Coding sessions follow Execution on this computer (M-20261207-080):
// Always allow answers with no stored switch, Ask uses that computer's
// approval, Never refuses. A lent computer must not skip Ask.
import { randomUUID } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import type { ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";

import { createAgentSessions } from "../../electron/agent-sessions/controller.mjs";
import { SharedComputers } from "../computer/shared-computers.ts";
import { DESKTOP_BRIDGE_MESSAGES, DesktopBridges, type DesktopBridgeRegistration } from "../desktop/desktop-bridge.ts";
import type { InternalRouteContext } from "./internal-route.ts";
import { createAgentSessionRoutes } from "./internal-agent-sessions.ts";

const ADA = "pr_11111111-1111-4111-8111-111111111111";
const secret = "c".repeat(64);
const script = fileURLToPath(new URL("../../electron/agent-sessions/hook-cli.mjs", import.meta.url));
const cleanups: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup();
});

function registration(name: string): DesktopBridgeRegistration {
  return {
    id: randomUUID(), name, platform: "darwin", attachmentsDir: "/var/folders/x/T/nimbus/attachments",
    capabilities: { shell: true, files: true, fetch: true, browser: true, computer: false, localVm: false, agentSessions: true },
  };
}

function bridgesFor(now = () => Date.now()) {
  return new DesktopBridges((session) => (session.startsWith("ada") ? ADA : null), now);
}

function call(route: ReturnType<typeof createAgentSessionRoutes>, body: Record<string, unknown> = {}) {
  const sent: Array<{ status: number; body: unknown }> = [];
  const ctx: InternalRouteContext = {
    res: {} as ServerResponse,
    path: "/api/internal/agent-sessions/list",
    method: "POST",
    json: ((_res, status, out) => { sent.push({ status, body: out }); }) as InternalRouteContext["json"],
    capability: { botId: "bot-ada", threadId: "thread-ada", generation: "g-1" },
    readBody: async () => body,
  };
  return { sent, run: () => route(ctx) };
}

const sessionRow = {
  id: "ab".repeat(16), name: "nimbus", folder: "nimbus", engine: "claude", lastActivity: 5,
};

describe("coding sessions follow execution access", () => {
  it("lists sessions at Always allow when the stored switch is off", async () => {
    const home = await mkdtemp(join(tmpdir(), "coding-sessions-follow-"));
    const dir = join(home, "sagax");
    cleanups.push(() => rm(home, { recursive: true, force: true }));
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, "preference.json"), JSON.stringify({ enabled: false }));
    const desktop = createAgentSessions({ dir, home, executable: process.execPath, script, env: {}, running: async () => [] });
    cleanups.push(() => desktop.close());
    await desktop.start();
    await expect(desktop.operate({ kind: "list" }, "local")).resolves.toEqual({ sessions: [] });
    await desktop.set(false);
    await expect(desktop.operate({ kind: "list" }, "local")).resolves.toEqual({ sessions: [] });

    const bridges = bridgesFor();
    cleanups.push(() => bridges.close());
    const desk = registration("Nimbus Desk");
    bridges.register(desk, "ada-desk", secret);
    const route = createAgentSessionRoutes({
      bridges, person: () => ADA, local: () => null, active: () => true, hold: () => undefined,
    });
    const listed = call(route);
    const pending = listed.run();
    const job = await bridges.poll(desk.id, "ada-desk", secret, 2_000);
    expect(job?.operation.action).toBe("agent_sessions");
    bridges.complete(desk.id, "ada-desk", secret, job!.id, { sessions: [sessionRow] });
    await pending;
    expect(listed.sent[0]?.status).toBe(200);
    expect(listed.sent[0]?.body).toMatchObject({ sessions: [{ folder: "nimbus", computer: "Nimbus Desk" }] });
  });

  it("ignores a stored switch that is not valid JSON", async () => {
    const home = await mkdtemp(join(tmpdir(), "coding-sessions-broken-"));
    const dir = join(home, "sagax");
    cleanups.push(() => rm(home, { recursive: true, force: true }));
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, "preference.json"), "{");
    const desktop = createAgentSessions({ dir, home, executable: process.execPath, script, env: {}, running: async () => [] });
    cleanups.push(() => desktop.close());
    await desktop.start();
    await expect(desktop.operate({ kind: "list" }, "local")).resolves.toEqual({ sessions: [] });
  });

  it("refuses at Never, including a local channel an old switch would have left open", async () => {
    const bridges = bridgesFor();
    cleanups.push(() => bridges.close());
    const desk = registration("Nimbus Desk");
    bridges.register(desk, "ada-desk", secret);
    bridges.setAccess(ADA, desk.id, "never");
    const { startSessionChannel } = await import("../../electron/agent-sessions/channel.mjs");
    const channel = await startSessionChannel({ running: async () => [] });
    cleanups.push(() => channel.close());
    const route = createAgentSessionRoutes({
      bridges, person: () => ADA, local: () => channel.app, active: () => true, hold: () => undefined,
    });
    const listed = call(route);
    await listed.run();
    expect(listed.sent).toEqual([{ status: 403, body: { error: DESKTOP_BRIDGE_MESSAGES.never } }]);
  });

  it("asks with the same computer approval at Ask each time", async () => {
    const bridges = bridgesFor();
    cleanups.push(() => bridges.close());
    const desk = registration("Nimbus Desk");
    bridges.register(desk, "ada-desk", secret);
    bridges.setAccess(ADA, desk.id, "ask");
    const asked: string[] = [];
    bridges.setAskHook(async ({ device }) => { asked.push(device.name); return true; });
    const route = createAgentSessionRoutes({
      bridges, person: () => ADA, local: () => null, active: () => true, hold: () => undefined,
    });
    const listed = call(route);
    const pending = listed.run();
    const job = await bridges.poll(desk.id, "ada-desk", secret, 2_000);
    expect(asked).toEqual(["Nimbus Desk"]);
    bridges.complete(desk.id, "ada-desk", secret, job!.id, { sessions: [sessionRow] });
    await pending;
    expect(listed.sent[0]?.status).toBe(200);
    expect(listed.sent[0]?.body).toMatchObject({ sessions: [{ folder: "nimbus" }] });
  });

  it("does not reach a lent computer when Ask each time is set and the desktop is offline", async () => {
    let now = 1_000_000;
    const bridges = bridgesFor(() => now);
    const shared = new SharedComputers(() => true);
    cleanups.push(() => { bridges.close(); shared.close(); });
    const desk = registration("Nimbus Desk");
    bridges.register(desk, "ada-desk", secret);
    bridges.setAccess(ADA, desk.id, "ask");
    now += 50_000;
    const lent = randomUUID();
    shared.register({
      id: lent, name: "Nimbus Desk", environmentId: randomUUID(), agentSessions: true,
      folders: [], terminal: false, computer: false,
    }, { session: "ada-share", person: ADA }, secret);
    const route = createAgentSessionRoutes({
      bridges,
      shared: () => ({ bridge: shared, person: ADA }),
      person: () => ADA, local: () => null, active: () => true, hold: () => undefined,
    });
    const listed = call(route);
    const pending = listed.run();
    const job = await shared.poll(lent, "ada-share", secret, AbortSignal.timeout(400)).catch(() => null);
    expect(job).toBeNull();
    await pending;
    expect(listed.sent[0]).toMatchObject({ status: 200, body: { sessions: [] } });
  });
});
