import { randomUUID } from "node:crypto";
import { EventEmitter } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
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
  function start() {
    const bridges = new DesktopBridges(person, () => now, undefined, undefined, join(home, "devices.json"));
    bridges.power.onSleep = onSleep;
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
      req: { headers: { "content-type": "application/json", "x-sagax-bridge-secret": "a".repeat(64), ...headers } },
      res: { setHeader() {} }, readBody: async () => body,
      json: (_, status, value) => { answer = { status, value }; },
    });
    return answer;
  }
  const devices = async session => (await call("/api/me/desktop-bridge", session)).value.devices;
  return { home, call, devices, onSleep, restart: () => { routes = start(); }, expire: () => { now += DEVICE_ASPLEEP_WINDOW_MS + 1; } };
}

function desktop({ home, call }, power, loss) {
  const bridge = createDesktopBridge({
    power, home, hostname: "Laptop", WebSocketImpl: null, cookieHeader: async () => "",
    environment: () => ({ origin: "https://example.invalid", org: true }),
    attachmentsDir: home, activityFile: join(home, "activity"),
    fetch: async (url, init) => {
      const path = new URL(url).pathname;
      if (path === "/api/auth/session") return Response.json({ kind: "session", identity: "perspicax" });
      if (path.endsWith("/poll")) return new Promise((_, reject) => init.signal.addEventListener("abort", () => reject(new Error("stopped")), { once: true }));
      if (!path.endsWith("/connect") && !path.endsWith("/disconnect")) return Response.json({ preferences: {}, expose: false });
      const sleep = JSON.parse(init.body).powerHint === "sleep";
      if (sleep && loss === "request") throw new Error("offline");
      const { status, value } = await call(path, "1-a", JSON.parse(init.body), init.headers);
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
