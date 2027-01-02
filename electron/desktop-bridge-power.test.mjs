import { randomUUID } from "node:crypto";
import { EventEmitter } from "node:events";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { createDesktopBridge } from "./desktop-bridge.mjs";
import { DEVICE_ASPLEEP_WINDOW_MS } from "../shared/device-power.ts";
import { DesktopBridges } from "../server/desktop/desktop-bridge.ts";
import { createDesktopBridgeRoutes } from "../server/desktop/desktop-bridge-routes.ts";

const cleanup = [];
afterEach(() => { while (cleanup.length) cleanup.pop()(); });

function fixture() {
  const home = mkdtempSync(join(tmpdir(), "bridge-power-"));
  cleanup.push(() => rmSync(home, { recursive: true, force: true }));
  let now = 1_000;
  const person = session => session.split("-")[0];
  const onSleep = vi.fn();
  let current;
  function start() {
    const bridges = new DesktopBridges(person, () => now, undefined, undefined, join(home, "devices.json"));
    current = bridges;
    cleanup.push(() => bridges.close());
    const capture = bridges.power.onSleep;
    bridges.power.onSleep = edge => { onSleep(edge); capture(edge); };
    return createDesktopBridgeRoutes({
      organization: () => true, bridges, workplace: () => ({}),
      tunnels: { closeBridge() {}, connected: () => false, selectedBridge: () => null, routedThisSession: () => 0 },
      audit: { record() {}, recent: () => [] },
    });
  }
  let routes = start();
  async function call(path, session, body, headers = {}) {
    let answer;
    await routes({
      path, method: body ? "POST" : "GET",
      auth: { kind: "session", session: { id: session, principalId: person(session) } },
      req: { once() {}, headers: { "content-type": "application/json", "x-sagax-bridge-secret": "a".repeat(64), ...headers } },
      res: { once() {}, setHeader() {} }, readBody: async () => body,
      json: (_, status, value) => { answer = { status, value }; },
    });
    return answer;
  }
  const devices = async session => (await call("/api/me/desktop-bridge", session)).value.devices;
  return { home, call, devices, onSleep, bridges: () => current, restart: () => { routes = start(); }, expire: () => { now += DEVICE_ASPLEEP_WINDOW_MS + 1; } };
}

function desktop({ home, call }, power, loss, returning = () => false, retry) {
  let connects = 0;
  const hold = signal => new Promise((_, reject) => signal.addEventListener("abort", () => reject(new Error("stopped")), { once: true }));
  const bridge = createDesktopBridge({
    power, home, retryMs: retry ? 1 : undefined, hostname: "Laptop", WebSocketImpl: null, cookieHeader: async () => "",
    environment: () => ({ origin: "https://example.invalid", org: true }),
    attachmentsDir: home, activityFile: join(home, "activity"),
    fetch: async (url, init) => {
      const path = new URL(url).pathname;
      if (path === "/api/auth/session") return Response.json({ kind: "session", identity: "perspicax" });
      if (retry && path.endsWith("/connect") && ++connects === 2) {
        if (retry.accept) await call(path, "1-a", JSON.parse(init.body), init.headers);
        retry.waiting = true;
        return hold(init.signal);
      }
      if (path.endsWith("/poll") && !returning()) {
        if (retry && connects === 1) throw new Error("offline");
        return hold(init.signal);
      }
      if (!/\/(connect|disconnect|poll|result|lease|progress)$/.test(path)) return Response.json({ preferences: {}, expose: false });
      const sleep = JSON.parse(init.body).powerHint === "sleep";
      if (sleep && loss === "request") throw new Error("offline");
      const { status, value } = await call(path, "1-a", JSON.parse(init.body), init.headers);
      if (sleep && retry) retry.responses.push(status);
      if (sleep && loss === "reply") throw new Error("offline");
      return Response.json(value, { status });
    },
  });
  cleanup.push(() => bridge.close());
  bridge.sync();
  return bridge;
}

it.each(["none", "request", "reply"])("suspend, wake and quit through the connector with loss of %s", async loss => {
  const f = fixture();
  const power = new EventEmitter();
  let bridge = desktop(f, power, loss);
  await vi.waitFor(() => expect(bridge.state().connected).toBe(true));
  const current = async () => (await f.devices("1-a"))[0];
  const first = await current();
  expect(first.powerState).toBe("awake");
  power.emit("suspend");
  if (loss !== "request") await vi.waitFor(async () => expect((await current()).powerState).toBe("asleep"));
  if (loss === "none") power.emit("resume");
  else {
    bridge.close();
    f.restart();
    bridge = desktop(f, power);
  }
  await vi.waitFor(() => expect(bridge.state().connected).toBe(true));
  expect(await current()).toMatchObject({ powerState: "awake", computerId: first.computerId, desktopId: expect.not.stringMatching(first.desktopId) });
  expect(f.onSleep).toHaveBeenCalledExactlyOnceWith({ person: "1", computerId: first.computerId, sequence: 1 });
  bridge.close();
  await vi.waitFor(async () => expect((await current()).powerState).toBe("offline"));
  expect(f.onSleep).toHaveBeenCalledTimes(1);
});

it.each([
  ["the confirmed id still active", "none", false],
  ["no network until wake", "request", false],
  ["the new id already active", "none", true],
])("suspends during re-registration with %s", async (_, loss, accept) => {
  const f = fixture();
  const power = new EventEmitter();
  const retry = { accept, waiting: false, responses: [] };
  const bridge = desktop(f, power, loss, undefined, retry);
  await vi.waitFor(() => expect(retry.waiting).toBe(true));
  const [device] = await f.devices("1-a");
  const edge = { person: "1", computerId: device.computerId, sequence: 1 };
  const job = f.bridges().request("1", { action: "write_file", path: join(f.home, "result.txt"), content: "maple" },
    () => true, undefined, device.desktopId, { botId: "bot-1", threadId: "thread-1" });
  const ended = job.catch(error => error.message);
  power.emit("suspend");
  if (loss === "request") {
    expect(f.onSleep).not.toHaveBeenCalled();
  } else {
    await vi.waitFor(() => expect(retry.responses).toContain(200));
    expect((await f.devices("1-a"))[0].powerState).toBe("asleep");
    expect(retry.responses).toContain(403);
    expect(await ended).toMatch(/disconnect/i);
    expect(readdirSync(f.home, { recursive: true }).some(name => name.endsWith("bundle.json"))).toBe(true);
  }
  power.emit("resume");
  await vi.waitFor(() => expect(bridge.state().connected).toBe(true));
  expect(f.onSleep).toHaveBeenCalledExactlyOnceWith(edge);
  expect((await f.devices("1-a"))[0]).toMatchObject({ computerId: device.computerId, powerState: "awake" });
});

it("scopes the same id to each session, persists expiry and rejects stale registrations", async () => {
  const f = fixture();
  const id = randomUUID();
  const registration = { id, name: "Laptop", platform: "linux", attachmentsDir: "/tmp/files",
    capabilities: { shell: true, files: true, fetch: true, browser: true, computer: false, localVm: false } };
  const connect = (session, extra = {}) => f.call("/api/desktop-bridge/connect", session, { ...registration, ...extra });
  const path = `/api/desktop-bridge/${id}/disconnect`;
  const hint = { powerHint: "sleep", sleepSequence: 1 };
  const { computerId } = (await connect("1-a")).value;
  expect((await f.call(path, "2-a", hint)).status).toBe(403);
  await connect("2-a");
  expect((await f.call(path, "1-a", hint)).status).toBe(200);
  expect((await f.devices("2-a"))[0].powerState).toBe("awake");
  f.restart();
  expect((await f.devices("1-a"))[0].powerState).toBe("asleep");
  f.expire();
  expect((await f.devices("1-a"))[0].powerState).toBe("offline");
  const sleepReplay = { person: "1", computerId, sequence: 1 };
  await connect("2-a", { sleepReplay });
  await connect("1-a", { name: "Renamed", id: randomUUID(), sleepReplay });
  expect((await f.call(path, "1-a", hint)).status).toBe(403);
  expect(await f.devices("1-a")).toMatchObject([{ name: "Renamed", computerId, powerState: "awake" }]);
  const [{ desktopId }] = await f.devices("1-a");
  expect((await f.call("/api/me/desktop-bridge/computers/rotate", "1-a", { computer: desktopId })).status).toBe(200);
  expect((await connect("1-a", { name: "Renamed", id: randomUUID() })).value.computerId).toBe(computerId);
  expect((await connect("1-b", { name: "Renamed" })).value.computerId).not.toBe(computerId);
  expect(f.onSleep).toHaveBeenCalledTimes(1);
});

it("orders successive sleeps and keeps a failing capture hook out of registration", async () => {
  const f = fixture();
  const power = new EventEmitter();
  f.onSleep.mockImplementation(() => { throw new Error("capture unavailable"); });
  const bridge = desktop(f, power);
  for (const sequence of [1, 2]) {
    await vi.waitFor(() => expect(bridge.state().connected).toBe(true));
    power.emit("suspend");
    power.emit("suspend");
    await vi.waitFor(() => expect(f.onSleep).toHaveBeenCalledTimes(sequence));
    expect(f.onSleep).toHaveBeenLastCalledWith(expect.objectContaining({ sequence }));
    power.emit("resume");
  }
  await vi.waitFor(() => expect(bridge.state().connected).toBe(true));
  expect((await f.devices("1-a"))[0].powerState).toBe("awake");
});

it("returns an open write through suspend, registration, poll and the desktop file handler", async () => {
  const f = fixture();
  const power = new EventEmitter();
  const target = join(f.home, "work", "result.txt");
  const content = "maple".repeat(230_000);
  const sent = vi.spyOn(f.bridges(), "request");
  let waking = false;
  const bridge = desktop(f, power, "none", () => waking);
  await vi.waitFor(() => expect(bridge.state().connected).toBe(true));
  const [device] = await f.devices("1-a");
  const interrupted = f.bridges().request("1", { action: "write_file", path: target, content }, () => true,
    undefined, device.desktopId, { botId: "bot-1", threadId: "thread-1" });
  const ended = expect(interrupted).rejects.toThrow(/disconnect/i);
  power.emit("suspend");
  await ended;
  expect(existsSync(target)).toBe(false);
  expect(readdirSync(f.home, { recursive: true }).some(name => name.endsWith("bundle.json"))).toBe(true);
  waking = true;
  power.emit("resume");
  await vi.waitFor(() => expect(existsSync(target)).toBe(true), { timeout: 10000 });
  expect(readFileSync(target, "utf8") === content).toBe(true);
  await vi.waitFor(() => expect(readdirSync(f.home, { recursive: true }).some(name => name.endsWith("bundle.json"))).toBe(false));
  expect(f.onSleep).toHaveBeenCalledTimes(1);
  expect(sent.mock.calls.some(([, op]) => op.action === "read_file" && op.returnRead === true)).toBe(true);
});
