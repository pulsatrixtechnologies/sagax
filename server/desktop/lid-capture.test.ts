// Sleep writes the handoff for the work that computer is doing, and the
// next connection of that same person copies each file back to the folder
// the work named. The trigger is the desktop bridge (suspend or a sleep
// disconnect), never the handoff module's simulated device.
import { randomUUID } from "node:crypto";
import { EventEmitter } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";

// @ts-expect-error the electron app is plain JS without declarations
import { createDesktopBridge } from "../../electron/desktop-bridge.mjs";
import { listPendingLidHandoffs, readLidHandoff } from "../lid-handoff.ts";
import { DesktopBridges, type DesktopBridgeRegistration } from "./desktop-bridge.ts";
import { createDesktopBridgeRoutes } from "./desktop-bridge-routes.ts";

const ADA = "pr_11111111-1111-4111-8111-111111111111";
const BOB = "pr_22222222-2222-4222-8222-222222222222";
const SECRET = "a".repeat(64);
const THREAD = "thread-9";
const BOT = "bot-1";
const FILE = "notes/weekly.txt";
const TEXT = "Week of the maple desk\n";
const FOLDER = "/work/maple";

const cleanup: Array<() => void> = [];
afterEach(() => { while (cleanup.length) cleanup.pop()!(); });

function registration(name: string): DesktopBridgeRegistration {
  return {
    id: randomUUID(), name, platform: "linux", attachmentsDir: "/tmp/desk/attachments",
    capabilities: { shell: true, files: true, fetch: true, browser: true, computer: false, localVm: false },
  };
}

function world(personFor: (session: string) => string | null) {
  const home = mkdtempSync(join(tmpdir(), "lid-capture-"));
  cleanup.push(() => rmSync(home, { recursive: true, force: true }));
  let now = 1_000_000;
  const bridges = new DesktopBridges(personFor, () => now, undefined, undefined, join(home, "devices.json"));
  const routes = createDesktopBridgeRoutes({
    organization: () => true, bridges, workplace: () => ({}),
    tunnels: { closeBridge() {}, connected: () => false, selectedBridge: () => null, routedThisSession: () => 0 } as never,
    audit: { record() {}, recent: () => [] } as never,
  });
  return { home, bridges, routes, advance: (ms: number) => { now += ms; } };
}

function personOf(session: string): string | null {
  if (session.startsWith("ada")) return ADA;
  if (session.startsWith("bob")) return BOB;
  return null;
}

it("a system suspend writes the open work, and a quit does not", async () => {
  const home = mkdtempSync(join(tmpdir(), "lid-suspend-"));
  cleanup.push(() => rmSync(home, { recursive: true, force: true }));
  let now = 1_000_000;
  const bridges = new DesktopBridges((session) => (session === "1-a" ? "1" : null), () => now, undefined, undefined, join(home, "devices.json"));
  const routes = createDesktopBridgeRoutes({
    organization: () => true, bridges, workplace: () => ({}),
    tunnels: { closeBridge() {}, connected: () => false, selectedBridge: () => null, routedThisSession: () => 0 } as never,
    audit: { record() {}, recent: () => [] } as never,
  });
  const callRoute = async (path: string, body?: unknown) => {
    let answer: { status: number; value: Record<string, unknown> } | undefined;
    await routes({
      path, method: body === undefined ? "GET" : "POST",
      auth: { kind: "session", session: { id: "1-a", principalId: "1" } },
      req: { headers: { "content-type": "application/json", "x-sagax-bridge-secret": SECRET } },
      res: { setHeader() {} }, readBody: async () => body,
      json: (_res: unknown, status: number, value: Record<string, unknown>) => { answer = { status, value }; },
    } as never);
    return answer!;
  };
  const power = new EventEmitter();
  const bridge = createDesktopBridge({
    power, home, hostname: "Laptop", WebSocketImpl: null, cookieHeader: async () => "",
    environment: () => ({ origin: "https://example.invalid", org: true }),
    attachmentsDir: home, activityFile: join(home, "activity"),
    fetch: async (url: string, init: { body?: string; headers?: Record<string, string>; signal?: AbortSignal }) => {
      const path = new URL(url).pathname;
      if (path === "/api/auth/session") return Response.json({ kind: "session", identity: "perspicax" });
      if (path.endsWith("/poll")) return new Promise((_resolve, reject) => init.signal?.addEventListener("abort", () => reject(new Error("stopped")), { once: true }));
      if (!path.endsWith("/connect") && !path.endsWith("/disconnect") && !path.endsWith("/desktop-bridge")) return Response.json({ preferences: {}, expose: false });
      const { status, value } = await callRoute(path, init.body ? JSON.parse(init.body) as unknown : undefined);
      return Response.json(value, { status });
    },
  });
  cleanup.push(() => bridge.close());
  bridge.sync();
  await vi.waitFor(() => expect(bridge.state().connected).toBe(true));
  const listed = (await callRoute("/api/me/desktop-bridge")).value.devices as Array<{ desktopId: string }>;
  const pending = bridges.request("1", {
    action: "write_file", path: FILE, content: TEXT, cwd: FOLDER,
  }, () => true, undefined, listed[0]!.desktopId, { botId: BOT, threadId: THREAD });
  const rejected = expect(pending).rejects.toThrow(/disconnect/);
  power.emit("suspend");
  await vi.waitFor(() => expect(listPendingLidHandoffs(join(home, "lid-handoff")).length).toBe(1));
  await rejected;
  const directory = listPendingLidHandoffs(join(home, "lid-handoff"))[0]!;
  const read = readLidHandoff(directory);
  expect(read?.bundle).toMatchObject({
    person: "1", computerId: expect.any(String), threadId: THREAD, botId: BOT, folder: FOLDER, partialResult: "",
  });
  expect(read?.bundle.workspaceFiles).toEqual([{ path: FILE, bytes: Buffer.byteLength(TEXT) }]);
  expect(read?.workspace).toEqual([{ path: FILE, text: TEXT }]);
  expect(read?.bundle.jobQueue).toEqual([{ id: expect.any(String), kind: "write_file", summary: FILE }]);
  bridge.close();
  await vi.waitFor(() => expect(bridge.state().connected).toBe(false));
  expect(listPendingLidHandoffs(join(home, "lid-handoff"))).toEqual([directory]);
});

it("reconnection copies the file back to its folder and keeps both when the name is taken", async () => {
  const { home, bridges } = world(personOf);
  const desktop = registration("Maple");
  bridges.register(desktop, "ada-session", SECRET);
  const pending = bridges.request(ADA, {
    action: "write_file", path: FILE, content: TEXT, cwd: FOLDER,
  }, () => true, undefined, desktop.id, { botId: BOT, threadId: THREAD });
  const rejected = expect(pending).rejects.toThrow(/disconnect/);
  const slept = bridges.disconnect(desktop.id, "ada-session", SECRET, 1);
  expect(slept.sleepSequence).toBe(1);
  await rejected;
  const root = join(home, "lid-handoff");
  expect(listPendingLidHandoffs(root)).toHaveLength(1);

  const again = registration("Maple");
  const disk = new Map<string, string>();
  bridges.register(again, "ada-session", SECRET);
  await new Promise((resolve) => setImmediate(resolve));
  const seen: string[] = [];
  for (;;) {
    const job = await bridges.poll(again.id, "ada-session", SECRET, 30);
    if (!job) break;
    seen.push(`${job.operation.action} ${job.operation.path}`);
    const path = job.operation.path ?? "";
    let result: unknown;
    if (job.operation.action === "read_file") {
      const text = disk.get(path);
      result = text === undefined
        ? { content: [{ type: "text", text: "ENOENT: no such file" }], isError: true }
        : { content: [{ type: "text", text }] };
    } else if (job.operation.action === "write_file") {
      disk.set(path, job.operation.content ?? "");
      result = { content: [{ type: "text", text: `wrote ${(job.operation.content ?? "").length} bytes` }] };
    } else {
      result = { content: [{ type: "text", text: "no" }], isError: true };
    }
    bridges.complete(again.id, "ada-session", SECRET, job.id, result);
  }
  expect(seen).toContain(`read_file ${FOLDER}/${FILE}`);
  expect(disk.get(`${FOLDER}/${FILE}`)).toBe(TEXT);
  expect(listPendingLidHandoffs(root)).toEqual([]);

  bridges.register(registration("Maple"), "ada-session", SECRET);
  const second = bridges.request(ADA, {
    action: "write_file", path: FILE, content: "next page\n", cwd: FOLDER,
  }, () => true, undefined, undefined, { botId: BOT, threadId: THREAD });
  const secondRejected = expect(second).rejects.toThrow(/disconnect/);
  bridges.disconnect((await Promise.resolve(bridges.devices(ADA, "ada-session")))[0]!.desktopId!, "ada-session", SECRET, 2);
  await secondRejected;
  const returned = registration("Maple");
  bridges.register(returned, "ada-session", SECRET);
  await new Promise((resolve) => setImmediate(resolve));
  const writes: string[] = [];
  for (;;) {
    const job = await bridges.poll(returned.id, "ada-session", SECRET, 30);
    if (!job) break;
    const path = job.operation.path ?? "";
    if (job.operation.action === "read_file") {
      const text = path === `${FOLDER}/${FILE}` ? TEXT : disk.get(path);
      bridges.complete(returned.id, "ada-session", SECRET, job.id, text === undefined
        ? { content: [{ type: "text", text: "ENOENT: no such file" }], isError: true }
        : { content: [{ type: "text", text }] });
    } else if (job.operation.action === "write_file") {
      writes.push(path);
      disk.set(path, job.operation.content ?? "");
      bridges.complete(returned.id, "ada-session", SECRET, job.id, { content: [{ type: "text", text: "wrote" }] });
    } else {
      bridges.complete(returned.id, "ada-session", SECRET, job.id, { isError: true, content: [{ type: "text", text: "no" }] });
    }
  }
  expect(writes).toEqual([`${FOLDER}/notes/weekly-2.txt`]);
  expect(disk.get(`${FOLDER}/${FILE}`)).toBe(TEXT);
  expect(disk.get(`${FOLDER}/notes/weekly-2.txt`)).toBe("next page\n");
});

it("another person's connection does not receive the handoff", async () => {
  const { home, bridges } = world(personOf);
  const ada = registration("Maple");
  bridges.register(ada, "ada-session", SECRET);
  const pending = bridges.request(ADA, {
    action: "write_file", path: FILE, content: TEXT, cwd: FOLDER,
  }, () => true, undefined, ada.id, { botId: BOT, threadId: THREAD });
  const rejected = expect(pending).rejects.toThrow(/disconnect/);
  bridges.disconnect(ada.id, "ada-session", SECRET, 1);
  await rejected;
  const root = join(home, "lid-handoff");
  const kept = listPendingLidHandoffs(root);
  expect(kept).toHaveLength(1);

  const bob = registration("Other");
  bridges.register(bob, "bob-session", SECRET);
  await new Promise((resolve) => setImmediate(resolve));
  expect(await bridges.poll(bob.id, "bob-session", SECRET, 30)).toBeNull();
  expect(listPendingLidHandoffs(root)).toEqual(kept);
  expect(readLidHandoff(kept[0]!)?.bundle.person).toBe(ADA);
});
