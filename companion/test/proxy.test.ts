// The sidecar in front of a real harness.
//
// These boot the actual server and talk to it through the actual proxy,
// because every bug this design can have lives in the seam between them and
// none of them are visible to a unit test. In particular: SSE arriving but
// never terminating an event, a resume cursor being dropped on the way
// through, and the harness's loopback gate rejecting a proxied request.
import { spawn, type ChildProcess } from "node:child_process";
import { createServer, request, type IncomingMessage, type Server } from "node:http";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { createProxyHandler } from "../src/proxy.ts";
import { MAX_SSE_EVENT_BYTES } from "../src/wire.ts";
import { createConnectedDeviceTracker } from "../src/connected-devices.ts";
import type { CompanionEndpoint } from "../src/endpoints.ts";
import { removeTempDir, waitForExit } from "../../server/testing/cleanup.ts";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, "..", "..");

/** Ports nothing is listening on.
 *
 * Two requirements here pull against each other. The port has to be
 * *verified* free — picking at random and hoping fails whenever something
 * else is on it, and the failure reads as a bug in the code under test rather
 * than as bad luck. And it must not come from the operating system's own
 * ephemeral range, because a port the kernel hands out is a port the kernel
 * hands out again: anything opening an outbound socket between this probe
 * closing and the harness binding can take it.
 *
 * `listen(0)` — the obvious way to ask for a free port — gives exactly the
 * wrong half of that. It lands at 49152+ on macOS and Windows, which is that
 * churn, and it turned a rare collision into a reliable one. Only Linux
 * survived, its range starting higher up and quieter.
 *
 * So: candidates from a fixed range below every platform's dynamic range,
 * each verified by binding it, retried when taken. `span` reserves that many
 * consecutive ports — the harness opens a webhook receiver one above itself. */
const freePorts = async (span = 1): Promise<number> => {
  const hold = (port: number): Promise<Server> =>
    new Promise((resolve, reject) => {
      const server = createServer();
      server.once("error", reject);
      server.listen(port, "127.0.0.1", () => resolve(server));
    });

  for (let attempt = 0; attempt < 40; attempt++) {
    const candidate = 20_000 + Math.floor(Math.random() * 9_000);
    const held: Server[] = [];
    let free = true;
    for (let i = 0; i < span; i++) {
      try {
        held.push(await hold(candidate + i));
      } catch {
        free = false; // taken — somewhere else, then
        break;
      }
    }
    for (const server of held) await new Promise<void>((r) => server.close(() => r()));
    if (free) return candidate;
  }
  throw new Error(`could not find ${span} free consecutive ports`);
};

let HARNESS_PORT = 0;
let SIDECAR_PORT = 0;
let HARNESS = "";
let SIDECAR = "";

const TOKEN = "omb_test_token";
let harness: ChildProcess;
let sidecar: Server;
let home: string;
let stderr = "";
const connectedDevices = createConnectedDeviceTracker();

/** a request as a device makes it: a token, and a Host that is not loopback */
const device = async (
  method: string,
  path: string,
  opts: { token?: string | null; body?: unknown; headers?: Record<string, string> } = {},
): Promise<{ status: number; body: any; headers: Headers }> => {
  const token = opts.token === undefined ? TOKEN : opts.token;
  const res = await fetch(`${SIDECAR}${path}`, {
    method,
    headers: {
      ...(opts.body ? { "content-type": "application/json" } : {}),
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...opts.headers,
    },
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  const text = await res.text();
  let body: any = text;
  try {
    body = JSON.parse(text);
  } catch {
    /* not JSON */
  }
  return { status: res.status, body, headers: res.headers };
};

const CONTROL_TOKEN = "fixture-control-token";
const controlHeaders = { "x-openmausbot-control-token": CONTROL_TOKEN };

/** raw request with a chosen Host header — fetch will not let us set one */
const withHost = (port: number, host: string, path = "/api/health", headers: Record<string, string> = {}) =>
  new Promise<number>((resolve, reject) => {
    const r = request({ hostname: "127.0.0.1", port, path, headers: { host, ...controlHeaders, ...headers } }, (res) => {
      res.resume();
      resolve(res.statusCode ?? 0);
    });
    r.on("error", reject);
    r.end();
  });

beforeAll(async () => {
  // Three in a row, from one call: the harness, its webhook receiver one
  // above it, and the sidecar above that.
  //
  // One call rather than two, because two are not independent the way they
  // look. Each verifies its ports by binding and then releases them for the
  // real thing to take, so by the time a second call runs, the first call's
  // ports are free again — and free is exactly what it goes looking for. It
  // can hand back a port already spoken for, which is the collision this
  // helper exists to rule out.
  const base = await freePorts(3);
  HARNESS_PORT = base;
  SIDECAR_PORT = base + 2;
  HARNESS = `http://127.0.0.1:${HARNESS_PORT}`;
  SIDECAR = `http://127.0.0.1:${SIDECAR_PORT}`;

  home = mkdtempSync(join(tmpdir(), "companion-test-"));
  mkdirSync(join(home, ".sagax"), { recursive: true });
  writeFileSync(
    join(home, ".sagax", "config.json"),
    JSON.stringify({ instances: { ghost: { driver: "not-a-real-driver", displayName: "Ghost" } } }),
  );

  harness = spawn(process.execPath, [join(ROOT, "server", "index.ts")], {
    cwd: ROOT,
    env: {
      ...(process.env.PATH ? { PATH: process.env.PATH } : {}),
      ...(process.env.SystemRoot ? { SystemRoot: process.env.SystemRoot } : {}),
      HOME: home,
      USERPROFILE: home,
      SAGAX_PORT: String(HARNESS_PORT),
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  harness.stderr!.on("data", (c) => (stderr += c));

  // Generous, because a cold Windows or macOS runner is much slower than a
  // laptop at starting a Node process that strips types as it loads.
  const deadline = Date.now() + 45_000;
  for (;;) {
    try {
      // With a deadline of its own. A bare fetch to a port where something
      // accepts but never answers hangs forever, and the loop below never
      // gets to notice its own deadline — which is how a boot failure ends up
      // reported as "hook timed out" with nothing else to go on.
      if ((await fetch(`${HARNESS}/api/health`, { signal: AbortSignal.timeout(2_000) })).ok) break;
    } catch {
      /* not up yet */
    }
    if (Date.now() > deadline) throw new Error(`harness never came up:\n${stderr}`);
    if (harness.exitCode !== null) throw new Error(`harness exited ${harness.exitCode}:\n${stderr}`);
    await new Promise((r) => setTimeout(r, 150));
  }

  sidecar = createServer(
    createProxyHandler({
      harnessPort: HARNESS_PORT,
      authenticate: (t) => (t === TOKEN ? { id: "d1", cloudDesktopAccess: true, browserControlAccess: false } : null),
      redeem: (code, deviceName) =>
        code === "424242"
          ? { token: TOKEN, device: { id: "d1", name: String(deviceName) } }
          : { error: "that code is not right" },
      serverName: () => "Test computer",
      connected: connectedDevices.open,
    }),
  );
  // Not `listen(port, host, resolve)` alone: a bind failure emits `error` and
  // never calls back, so the hook would sit there until the runner's timeout
  // and report nothing about why.
  await new Promise<void>((resolve, reject) => {
    sidecar.once("error", reject);
    sidecar.listen(SIDECAR_PORT, "127.0.0.1", () => resolve());
  });
}, 90_000);

afterAll(async () => {
  await new Promise<void>((r) => (sidecar ? sidecar.close(() => r()) : r()));
  // The shared teardown every suite with a real harness uses: wait until the
  // harness is gone (SIGKILL after a grace, still waiting for `close`), then
  // remove its home, retrying what a process that just let go of its files
  // leaves behind on Linux (EACCES on `rm`) instead of failing a green file.
  await waitForExit(harness, { signal: "SIGTERM" });
  if (home) await removeTempDir(home);
});

describe("the sidecar in front of an unmodified harness", () => {
  it("reaches the harness with a Host the harness itself would refuse", async () => {
    // The premise of the whole design. Current upstream rejects a
    // non-loopback Host outright (DNS rebinding); a phone's Host is a LAN
    // address or a tailnet name and can never satisfy that. The sidecar
    // speaks to loopback as itself, so the device's Host never travels.
    //
    // Written so it passes against an older harness too: what is being
    // asserted is that the *sidecar* answers, whatever the harness's own
    // policy happens to be.
    expect(await withHost(SIDECAR_PORT, "macbook.tail1234.ts.net:8800", "/api/bots", {
      authorization: `Bearer ${TOKEN}`,
    })).toBe(200);
    expect(await withHost(SIDECAR_PORT, "192.168.1.42:8800", "/api/bots", {
      authorization: `Bearer ${TOKEN}`,
    })).toBe(200);
  });

  it("tells the phone whose computer this is, with no photo a personal computer cannot know", async () => {
    // A personal computer has no Perspicax link, so its session names no
    // avatar and the phone keeps its initial. The photo route still crosses
    // the sidecar (routes.test.ts); this harness has none and answers 404.
    const session = await device("GET", "/api/auth/session");
    expect(session.status).toBe(200);
    expect(session.body.kind).toBe("loopback");
    expect(session.body.avatarUrl).toBeUndefined();
    const photo = await device("GET", "/api/people/pr_0b1c/avatar?v=0123456789abcdef");
    expect(photo.status).toBe(404);
  });

  it("refuses anything carrying an Origin, before looking at the token", async () => {
    const { status } = await device("GET", "/api/bots", { headers: { origin: "https://evil.example" } });
    expect(status).toBe(403);
    // even a loopback origin, which the harness itself would allow
    const local = await device("GET", "/api/bots", { headers: { origin: `http://127.0.0.1:${HARNESS_PORT}` } });
    expect(local.status).toBe(403);
  });

  it("rejects an event stream revoked while upstream headers are pending", async () => {
    let valid = true;
    let sendHeaders = () => {};
    let signalUpstream = () => {};
    const upstreamReached = new Promise<void>((resolve) => {
      signalUpstream = resolve;
    });
    const delayedHarness = createServer((_req, res) => {
      sendHeaders = () => {
        res.writeHead(200, { "content-type": "text/event-stream" });
        res.write("data: {}\n\n");
      };
      signalUpstream();
    });
    await new Promise<void>((resolve) => delayedHarness.listen(0, "127.0.0.1", resolve));
    const delayedHarnessPort = (delayedHarness.address() as { port: number }).port;
    const connections = createConnectedDeviceTracker();
    const delayedProxy = createServer(createProxyHandler({
      harnessPort: delayedHarnessPort,
      authenticate: () => valid ? { id: "phone-delayed", cloudDesktopAccess: false, browserControlAccess: false } : null,
      redeem: () => ({ error: "not pairing" }),
      serverName: () => "Test computer",
      connected: connections.open,
    }));
    await new Promise<void>((resolve) => delayedProxy.listen(0, "127.0.0.1", resolve));
    const delayedProxyPort = (delayedProxy.address() as { port: number }).port;

    try {
      const responsePending = fetch(`http://127.0.0.1:${delayedProxyPort}/api/events`, {
        headers: { authorization: `Bearer ${TOKEN}` },
      });
      await upstreamReached;
      valid = false;
      connections.disconnect("phone-delayed");
      sendHeaders();

      const response = await responsePending;
      expect(response.status).toBe(401);
      expect(connections.ids()).toEqual([]);
    } finally {
      await new Promise<void>((resolve) => delayedProxy.close(() => resolve()));
      await new Promise<void>((resolve) => delayedHarness.close(() => resolve()));
    }
  });

  it("requires a paired token", async () => {
    const unauthenticated = await device("GET", "/api/bots", { token: null });
    expect(unauthenticated.status).toBe(401);
    expect(unauthenticated.headers.get("cache-control")).toContain("no-store");
    expect(unauthenticated.headers.get("cloudflare-cdn-cache-control")).toBe("no-store");
    expect((await device("GET", "/api/bots", { token: "omb_wrong" })).status).toBe(401);
    expect((await device("GET", "/api/bots")).status).toBe(200);
  });

  it("serves a minimal, non-cacheable companion health identity", async () => {
    const health = await device("GET", "/api/health", { token: null });
    expect(health.status).toBe(200);
    expect(health.body).toEqual({ app: "openmausbot" });
    expect(health.headers.get("cache-control")).toBe("private, no-store");
    expect(health.headers.get("cdn-cache-control")).toBe("no-store");
    expect(JSON.stringify(health.body)).not.toContain("pid");
    expect(JSON.stringify(health.body)).not.toContain("static");
  });

  it("refuses what a device has no business doing, by default", async () => {
    // settings and credentials stay on the machine
    expect((await device("PUT", "/api/config", { body: { xai: { apiKey: "x" } } })).status).toBe(403);
    expect((await device("GET", "/api/devices")).status).toBe(403);
    expect((await device("GET", "/api/companion")).status).toBe(403);
    expect((await device("POST", "/api/local-computer/start")).status).toBe(403);
    // the internal peer-comms API does not exist off-machine
    expect((await device("GET", "/api/internal/peers")).status).toBe(404);
    // nor does the desktop UI
    expect((await device("GET", "/")).status).toBe(404);
    // but reading config is fine — it is booleans, not keys
    expect((await device("GET", "/api/config")).status).toBe(200);

    // Lot 1: Permissions / Approval / Access cross for the owner's phone.
    // Org sharing and host fields stay refused so a stolen device token
    // cannot smuggle them.
    const { body } = await device("GET", "/api/bots");
    const botId = body.bots[0].id;
    for (const allowed of [
      { approvalMode: "ask" },
      { proactiveMode: "off" },
      { browser: false },
      { mcpServers: [] },
      { computer: "local" },
      { chiefOfStaff: false },
    ]) {
      expect((await device("PATCH", `/api/bots/${botId}`, { body: allowed })).status, JSON.stringify(allowed)).not.toBe(403);
    }
    for (const smuggled of [{ browserProfile: "guest" }, { visibility: "admins" }, { hidden: true }, { host: "local" }, { peers: [] }]) {
      expect((await device("PATCH", `/api/bots/${botId}`, { body: smuggled })).status, JSON.stringify(smuggled)).toBe(403);
    }
    expect((await device("PATCH", `/api/groups/not-a-room`, { body: { unread: false } })).status).toBe(404);
  });

  it("lets a device answer an approval, and manage its own chats", async () => {
    // The approval path is the product: a card raised on the computer,
    // answered on the phone, and the bot carries on. What is checked here is
    // that the allowlist carries these routes to the harness at all — the
    // harness's own "no such pending request" is proof it arrived, and is a
    // far better signal than a 403 from the sidecar would be.
    //
    // Worth pinning separately from sending a message, because these are the
    // routes a default-deny allowlist is most likely to omit by accident.
    const { body } = await device("GET", "/api/bots");
    const bot = body.bots[0];

    for (const [method, path, payload] of [
      ["POST", `/api/threads/${bot.threadId}/respond`, { requestId: "nope", behavior: "allow" }],
      ["POST", `/api/bots/${bot.id}/messages`, { text: "hello from a test" }],
      ["POST", `/api/bots/${bot.id}/interrupt`, undefined],
      ["POST", `/api/bots/${bot.id}/read`, undefined],
    ] as const) {
      const res = await device(method, path, payload ? { body: payload } : {});
      // whatever the harness decides, the sidecar must not be the one saying no
      expect(res.status, `${method} ${path} was blocked by the sidecar`).not.toBe(403);
      expect(res.status, `${method} ${path} never reached the harness`).not.toBe(404);
    }
  });

  it("round-trips the paired iPad bot menu's unread and read actions", async () => {
    const { id, threadId } = (await device("POST", "/api/bots")).body.bot;
    // Re-fetch the list after each action. An optimistic dot on the iPad
    // alone cannot prove the desktop sees the same thread as unread.
    async function expectListed(unread: boolean) {
      const list = await device("GET", "/api/bots");
      expect(list.body.bots).toContainEqual(expect.objectContaining({
        id, unread, tasks: expect.arrayContaining([expect.objectContaining({ threadId, unread })]),
      }));
    }
    await expectListed(false);
    const marked = await device("PATCH", `/api/bots/${id}`, { body: { unread: true } });
    expect(marked.status).toBe(200);
    await expectListed(true);
    const read = await device("POST", `/api/bots/${id}/read`, { body: { threadId } });
    expect(read.status).toBe(200);
    await expectListed(false);
  });

  it("files bots through only the narrow atomic organizer route", async () => {
    const listed = await device("GET", "/api/bots");
    const first = listed.body.bots[0];
    const second = (await device("POST", "/api/bots")).body.bot;

    const partial = await device("POST", "/api/sidebar-sections", {
      body: { name: "Mobile", botIds: [first.id, "missing"] },
    });
    expect(partial.status).toBe(404);
    const afterFailure = await device("GET", "/api/bots");
    expect(afterFailure.body.bots.find((bot: { id: string }) => bot.id === first.id)?.section)
      .toBe(first.section);

    const filed = await device("POST", "/api/sidebar-sections", {
      body: { name: "  Mobile  ", botIds: [first.id, second.id, first.id] },
    });
    expect(filed.status).toBe(200);
    expect(filed.body.section).toBe("Mobile");
    expect(filed.body.bots.map((bot: { id: string }) => bot.id)).toEqual([first.id, second.id]);
    expect(filed.body.bots.every((bot: { section?: string }) => bot.section === "Mobile")).toBe(true);

    const cleared = await device("POST", "/api/sidebar-sections", {
      body: { name: "", botIds: [first.id] },
    });
    expect(cleared.status).toBe(200);
    expect(cleared.body.bots[0].section).toBeUndefined();

    const smuggled = await device("POST", "/api/sidebar-sections", {
      body: { name: "Unsafe", botIds: [first.id], autoApprove: true },
    });
    expect(smuggled.status).toBe(400);
  });

  it("carries the desktop remote client's folders, steer, titles and Mark all read to the harness", async () => {
    // The Electron app in remote-client mode shows each of these and goes
    // through this same sidecar; the iPad follows it. The harness answers
    // every one of them itself (its own errors, never the sidecar's "no route").
    const bot = (await device("POST", "/api/bots")).body.bot;
    const created = await device("POST", `/api/bots/${bot.id}/projects`, { body: { name: "Mobile", emoji: null } });
    expect(created.status).toBe(201);
    const folder = created.body.project.id;
    const renamed = await device("PATCH", `/api/bots/${bot.id}/projects/${folder}`, { body: { name: "Phone" } });
    expect(renamed.status).toBe(200);
    expect(renamed.body.project.name).toBe("Phone");
    expect((await device("PATCH", `/api/bots/${bot.id}/projects/order`, { body: { projectIds: [folder] } })).status).toBe(200);
    // a folder owns no settings: anything but a name and an emoji is refused by the harness
    expect((await device("PATCH", `/api/bots/${bot.id}/projects/${folder}`, { body: { cwd: "/" } })).status).toBe(400);
    expect((await device("DELETE", `/api/bots/${bot.id}/projects/${folder}`)).status).toBe(200);

    const steered = await device("POST", `/api/bots/${bot.id}/queue/nothing-queued/steer`, { body: { threadId: bot.threadId } });
    expect(steered.status).toBe(404);
    expect(steered.body.error).toBe("no such queued message");
    const room = (await device("POST", "/api/groups", { body: { memberIds: [bot.id], name: "Steer room" } })).body.group;
    const roomSteer = await device("POST", `/api/groups/${room.id}/queue/nothing-queued/steer`, { body: {} });
    expect(roomSteer.body.error ?? "").not.toMatch(/^no route/);

    const title = await device("POST", `/api/bots/${bot.id}/tasks/${bot.threadId}/title`);
    expect(title.body.error ?? "").not.toMatch(/^no route/);
    expect(title.status).not.toBe(403);

    const seen = await device("POST", "/api/routine-runs/seen-all");
    expect(seen.status).toBe(200);
    expect(Array.isArray(seen.body.ids)).toBe(true);
    const brand = await device("GET", "/api/brand");
    expect(brand.status).toBe(200);
  });

  it("carries the iOS parity routes (S1, D1, D3) to the harness, and still not what stays on the computer", async () => {
    // docs/superpowers/specs/2026-10-03-ios-feature-parity-matrix.md. A
    // companion request is the computer's owner to the harness, so each of
    // these is answered by the harness itself: never the sidecar's "no route",
    // never a 403 for a route the owner's own renderer may use.
    const notNoRoute = (r: { status: number; body: any }, label: string) => {
      expect(String(r.body?.error ?? ""), label).not.toMatch(/^no route/);
      expect(r.status, label).not.toBe(403);
    };
    const bot = (await device("POST", "/api/bots")).body.bot;

    // S1
    notNoRoute(await device("GET", `/api/bots/${bot.id}/harness-commands`), "harness-commands");
    const stop = await device("POST", `/api/bots/${bot.id}/parallel/${bot.threadId}/stop`);
    expect(stop.status).toBe(404);
    expect(stop.body.error).toBe("no running or waiting parallel task there");
    notNoRoute(await device("GET", `/api/bots/${bot.id}/activity`), "activity");
    const primary = await device("POST", `/api/bots/${bot.id}/primary`);
    expect(primary.status).toBe(200);
    expect(primary.body.bot.id).toBe(bot.id);
    notNoRoute(await device("GET", "/api/me/harness-connectors"), "harness-connectors");
    notNoRoute(await device("GET", `/api/bots/${bot.id}/computer`), "computer status");

    // D1: the advanced panel, reads and edits
    const prompt = await device("GET", `/api/bots/${bot.id}/system-prompt`);
    expect(prompt.status).toBe(200);
    const skills = await device("GET", `/api/bots/${bot.id}/skills`);
    expect(skills.status).toBe(200);
    expect(skills.body).toMatchObject({ skills: expect.any(Array) });
    expect((await device("GET", `/api/bots/${bot.id}/skills/not-installed`)).status).toBe(404);
    const saved = await device("PUT", `/api/bots/${bot.id}/memory/file`, { body: { path: "MEMORY.md", text: "- likes short replies\n" } });
    expect(saved.status).toBe(200);
    const read = await device("GET", `/api/bots/${bot.id}/memory/file?path=MEMORY.md`);
    expect(read.status).toBe(200);
    expect(read.body.text).toContain("likes short replies");
    expect((await device("GET", `/api/bots/${bot.id}/memory`)).status).toBe(200);
    const journal = await device("GET", `/api/bots/${bot.id}/memory/journal`);
    expect(journal.status).toBe(200);
    expect(journal.body.entries.length).toBeGreaterThan(0);
    expect((await device("GET", `/api/bots/${bot.id}/memory/upkeep`)).status).toBe(200);
    const history = await device("GET", `/api/bots/${bot.id}/history`);
    expect(history.status).toBe(200);
    expect(history.body).toMatchObject({ rows: expect.any(Array) });
    expect((await device("GET", "/api/bot-presets")).status).toBe(200);
    expect((await device("GET", "/api/me/achievements")).status).not.toBe(403);
    // the memory switches and Access fields cross the companion's bot PATCH (Lot 1)
    const off = await device("PATCH", `/api/bots/${bot.id}`, { body: { memoryEnabled: false, memoryUpkeep: false } });
    expect(off.status).toBe(200);
    expect(off.body.bot).toMatchObject({ memoryEnabled: false });
    const access = await device("PATCH", `/api/bots/${bot.id}`, { body: { memoryEnabled: true, browser: false } });
    expect(access.status).toBe(200);
    // org sharing still refused when mixed with an allowed field
    expect((await device("PATCH", `/api/bots/${bot.id}`, { body: { memoryEnabled: true, visibility: "admins" } })).status).toBe(403);
    // opening the memory folder acts on the host's screen: still no route
    const open = await device("POST", `/api/bots/${bot.id}/memory/open`, { body: { target: "folder" } });
    expect(open.status).toBe(404);
    expect(open.body.error).toMatch(/^no route/);

    // D3: the room's shared memory
    const room = (await device("POST", "/api/groups", { body: { memberIds: [bot.id], name: "Memory room" } })).body.group;
    notNoRoute(await device("GET", `/api/groups/${room.id}/memory`), "room memory read");
    notNoRoute(await device("PUT", `/api/groups/${room.id}/memory`, { body: { enabled: true } }), "room memory write");

    // The room the phone opens carries only who answers, like the remote client.
    const phoneRoom = await device("POST", "/api/groups", {
      body: { memberIds: [bot.id], name: "Phone room", setup: { defaultResponder: { kind: "mentions" } } },
    });
    expect(phoneRoom.status).toBe(201);
    expect(phoneRoom.body.group).toMatchObject({ defaultResponder: { kind: "mentions" }, setupCompletedAt: expect.any(Number) });
  });

  // #8060: the phone's page reader (src/page-reader/capabilities.ts) reads a
  // page's data through this sidecar. A page of the person's own crosses to
  // the harness, which answers with its own owner check; a page they cannot
  // open stays refused, by the harness this time. This one-person test server
  // has no second person, so the page they cannot open is one the server does
  // not know: the same 404 a reading link gets, never the sidecar's "no route".
  it("carries the page reader's data reads to the harness, and a closed page stays closed (#8060)", async () => {
    // A page of the person's own: a copy of a starter app, made as the
    // computer's owner directly on the harness.
    const samples = ((await (await fetch(`${HARNESS}/api/pages/samples`)).json()) as { samples: Array<{ id: string }> }).samples;
    const copied = await fetch(`${HARNESS}/api/pages/samples/${samples[0].id}/copy`, { method: "POST" });
    expect(copied.status).toBe(200);
    const page = ((await copied.json()) as { page: { id: string } }).page;

    // The capabilities declaration: the harness answers it.
    const caps = await device("GET", `/api/pages/${page.id}/capabilities?lang=en`);
    expect(caps.status).toBe(200);
    expect(caps.body.capabilities).toBeDefined();

    // A data source this page does not declare: the harness's own answer
    // (not declared), never the sidecar's "no route".
    const data = await device("GET", `/api/pages/${page.id}/data/no-such-source?lang=en`);
    expect(data.status).toBe(403);
    expect(data.body.code).toBe("not_declared");

    // The Ask first card's answer for a card that is not there: refused by
    // the harness with its own 404, not by the sidecar.
    const approval = await device("POST", `/api/pages/${page.id}/data-approvals/ap_missing?lang=en`, { body: { answer: "once" } });
    expect(approval.status).toBe(404);
    expect(String(approval.body?.error ?? "")).not.toMatch(/^no route/);

    // The link-opening check: the harness's state for an exact origin.
    const link = await device("GET", `/api/pages/${page.id}/link-approvals?origin=https%3A%2F%2Fexample.com`);
    expect(link.status).toBe(200);
    expect(link.body.allowed).toBe(false);

    // A page the person cannot open: refused as before, a 404 from the
    // harness rather than a page's answer.
    const closed = await device("GET", "/api/pages/pg_missing/capabilities?lang=en");
    expect(closed.status).toBe(404);
    expect(String(closed.body?.error ?? "")).not.toMatch(/^no route/);
  });

  // #8069: the same broker answers a page's viewer.get() with the reader's
  // own name (GET /api/pages/:id/viewer). That read was left out of the list
  // above, so a phone paired with a computer got the sidecar's "no route"
  // for it while the harness would have answered. Here a page of the person's
  // own that declares the read crosses to the harness, and one that does not
  // declare it stays refused by the harness with its own answer.
  it("carries the page reader's viewer read to the harness, and a page that never declared it stays refused (#8069)", async () => {
    // A page of the person's own, as the computer's owner makes it directly
    // on the harness: a copy of a starter app, then the person's own version
    // of it, declaring the data read and the viewer read.
    const samples = ((await (await fetch(`${HARNESS}/api/pages/samples`)).json()) as { samples: Array<{ id: string }> }).samples;
    const declare = async (sampleId: string, capabilities: Record<string, unknown>): Promise<string> => {
      const copied = await fetch(`${HARNESS}/api/pages/samples/${sampleId}/copy`, { method: "POST" });
      expect(copied.status).toBe(200);
      const { page } = (await copied.json()) as { page: { id: string } };
      const edited = await fetch(`${HARNESS}/api/pages/${page.id}/versions`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ kind: "html", content: `<!doctype html><html><head><script type="application/sagax-capabilities+json">${JSON.stringify(capabilities)}</script></head><body><p>x</p></body></html>` }),
      });
      expect(edited.status).toBe(201);
      return page.id;
    };
    const opened = await declare(samples[0]!.id, { data: ["team-board"], viewer: true });
    const undeclared = await declare(samples[1]!.id, { data: ["team-board"] });

    // What the broker sends for viewer.get: that one GET, the reader's
    // language, nothing else.
    const viewer = await device("GET", `/api/pages/${opened}/viewer?lang=en`);
    expect(viewer.status).toBe(200);
    expect(viewer.body).toMatchObject({ name: expect.any(String), handle: expect.any(String), role: "owner", lang: "en" });

    // The page never declared it: the harness's own 403, never "no route".
    const refused = await device("GET", `/api/pages/${undeclared}/viewer?lang=en`);
    expect(refused.status).toBe(403);
    expect(refused.body.code).toBe("not_declared");

    // A page the person cannot open: the harness's 404, as before.
    const closed = await device("GET", "/api/pages/pg_missing/viewer?lang=en");
    expect(closed.status).toBe(404);
    expect(String(closed.body?.error ?? "")).not.toMatch(/^no route/);
  });

  it("switches the voice engine through its own route, one field and nothing else", async () => {
    const switched = await device("PUT", "/api/tts/provider", { body: { provider: "fish" } });
    expect(switched.status).toBe(200);
    // the key-carrying write stays refused, and the narrow one takes nothing beside the engine
    expect((await device("PUT", "/api/config", { body: { tts: { provider: "fish" } } })).status).toBe(403);
    expect((await device("PUT", "/api/tts/provider", { body: { provider: "fish", key: "sk-smuggled" } })).status).toBe(400);
    expect((await device("PUT", "/api/tts/provider", { body: { provider: "nope" } })).status).toBe(400);
    expect((await device("PUT", "/api/tts/provider", { body: { provider: "elevenlabs" } })).status).toBe(200);
  });

  it("keeps an interval's days, window and end date when a phone edits the routine without them (AU13)", async () => {
    const bot = (await device("POST", "/api/bots")).body.bot;
    const anchorAt = Date.UTC(2031, 0, 6, 14, 0);
    const endsAt = Date.UTC(2031, 11, 31, 23, 0);
    const created = await device("POST", "/api/routines", {
      body: {
        name: "Support hours check", prompt: "Check the queue", botId: bot.id,
        schedule: { type: "interval", everyMinutes: 30, anchorAt, weekdays: [1, 3, 5], window: { start: "09:00", end: "17:00" }, endsAt },
        overlap: "queue", continuity: true, timeoutMinutes: 20,
      },
    });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    const id = created.body.routine.id;
    // Exactly what the phone's editor sends (ios RoutineInput): it has no
    // field for the window, the end date, overlap or continuity.
    const edited = await device("PATCH", `/api/routines/${id}`, {
      body: {
        name: "Support hours check (phone)", prompt: "Check the queue", botId: bot.id, runOn: "maus", enabled: true,
        schedule: { type: "interval", everyMinutes: 60, anchorAt }, durationMinutes: 30, timeoutMinutes: 20,
      },
    });
    expect(edited.status, JSON.stringify(edited.body)).toBe(200);
    expect(edited.body.routine).toMatchObject({
      name: "Support hours check (phone)",
      schedule: { type: "interval", everyMinutes: 60, anchorAt, weekdays: [1, 3, 5], window: { start: "09:00", end: "17:00" }, endsAt },
      overlap: "queue", continuity: true, timeoutMinutes: 20,
    });
    const listed = (await device("GET", "/api/routines")).body.routines.find((routine: { id: string }) => routine.id === id);
    expect(listed.schedule).toEqual({ type: "interval", everyMinutes: 60, anchorAt, weekdays: [1, 3, 5], window: { start: "09:00", end: "17:00" }, endsAt });
    expect((await device("DELETE", `/api/routines/${id}`)).status).toBe(200);
  });

  it("creates a bot through companion pairing without host defaults or settings access", async () => {
    const before = (await device("GET", "/api/bots")).body.bots;
    const created = await device("POST", "/api/bots");
    expect(created.status).toBe(201);
    const id = created.body.bot.id;
    expect(before.some((bot: { id: string }) => bot.id === id)).toBe(false);
    const after = (await device("GET", "/api/bots")).body.bots;
    expect(after).toHaveLength(before.length + 1);
    expect(after.some((bot: { id: string }) => bot.id === id)).toBe(true);
    expect((await device("GET", "/api/bot-defaults")).status).toBe(404);
    // The owner's profile fields from the phone (iOS parity); never a host setting.
    const edited = await device("PATCH", `/api/bots/${id}`, { body: { soul: "Keep replies short.", notifications: false, avatarZoom: 1.5, mascotSkin: "frost" } });
    expect(edited.status).toBe(200);
    expect(edited.body.bot).toMatchObject({ soul: "Keep replies short.", instructionsLead: "Keep replies short.", notifications: false, avatarZoom: 1.5, mascotSkin: "frost" });
    expect((await device("PATCH", `/api/bots/${id}`, { body: { browserProfile: "guest" } })).status).toBe(403);
  });

  it("only remembers an always-allow key carried by a pending card", async () => {
    const { body } = await device("GET", "/api/bots");
    const bot = body.bots[0];
    const attempt = await device("POST", `/api/bots/${bot.id}/always-allow`, {
      body: { allowKey: "Bash" },
    });
    expect(attempt.status).toBe(409);

    const refreshed = await device("GET", "/api/bots");
    expect(refreshed.body.bots.find((candidate: any) => candidate.id === bot.id).alwaysAllow ?? []).not.toContain("Bash");
  });

  it("never passes the provider session cursors through", async () => {
    const listed = await device("GET", "/api/bots");
    expect(listed.status).toBe(200);
    expect(JSON.stringify(listed.body)).not.toContain("resumeCursors");
    for (const bot of listed.body.bots) {
      expect(bot).not.toHaveProperty("resumeCursors");
      for (const task of bot.tasks ?? []) expect(task).not.toHaveProperty("resumeCursors");
    }

    // Whether the harness sent any is deliberately NOT asserted: some
    // versions leak them, some do not, and the sidecar scrubs either way.
    // Asserting on the harness's behaviour here would make this test pass
    // or fail on which harness happens to be checked out. That the scrubber
    // is not a no-op is pinned in wire.test.ts, against a payload built to
    // contain them.
  });

  it("streams events through, terminated and scrubbed, keeping the resume cursor", async () => {
    const controller = new AbortController();
    const res = await fetch(`${SIDECAR}/api/events`, {
      headers: { accept: "text/event-stream", authorization: `Bearer ${TOKEN}` },
      signal: controller.signal,
    });
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/event-stream");
    expect(res.headers.get("cache-control")).toContain("no-store");
    expect(connectedDevices.ids()).toEqual(["d1"]);

    const reader = res.body!.getReader();
    const decoder = new TextDecoder();
    let buffered = "";
    /** read until `want` finds a complete event, or give up */
    const nextEvent = async (want: (event: string) => boolean): Promise<string | null> => {
      const deadline = Date.now() + 10_000;
      for (;;) {
        let boundary = buffered.indexOf("\n\n");
        while (boundary >= 0) {
          const event = buffered.slice(0, boundary);
          buffered = buffered.slice(boundary + 2);
          if (want(event)) return event;
          boundary = buffered.indexOf("\n\n");
        }
        if (Date.now() > deadline) return null;
        const { value, done } = await reader.read();
        if (done) return null;
        buffered += decoder.decode(value, { stream: true });
      }
    };

    try {
      // The blank-line terminator is the thing worth asserting: an SSE
      // transform that normalises whitespace produces a stream that parses
      // to nothing while looking perfectly healthy at both ends.
      const hello = await nextEvent((e) => e.includes('"kind":"hello"'));
      expect(hello).not.toBeNull();
      expect(JSON.parse(hello!.replace(/^data:\s*/, ""))).toMatchObject({ kind: "hello" });

      // A broadcast frame, which is the one that carries `id:` — the resume
      // cursor. Rewriting the payload must not disturb it.
      const { body } = await device("GET", "/api/bots");
      const botId = body.bots[0].id;
      // #4259 (Fixes #4187): a read that flips nothing sends no bot frame
      // any more, so a bot change is the broadcast here.
      expect((await device("PATCH", `/api/bots/${botId}`, { body: { proactiveMode: "off" } })).status).toBe(200);

      const frame = await nextEvent((e) => e.startsWith("id: "));
      expect(frame).not.toBeNull();
      expect(frame).toMatch(/^id: [0-9a-f]+:\d+\n/);
      expect(frame).not.toContain("resumeCursors");
    } finally {
      controller.abort();
      const cleanupDeadline = Date.now() + 2_000;
      while (connectedDevices.ids().length && Date.now() < cleanupDeadline) {
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
      expect(connectedDevices.ids()).toEqual([]);
    }
  });

  it("asks the device to reconnect while the harness is restarting", async () => {
    const orphan = createServer(
      createProxyHandler({
        harnessPort: 1,
        authenticate: () => ({ cloudDesktopAccess: true, browserControlAccess: false }),
        redeem: () => ({ error: "no" }),
        serverName: () => "Test computer",
      }),
    );
    await new Promise<void>((r) => orphan.listen(0, "127.0.0.1", r));
    const port = (orphan.address() as { port: number }).port;
    try {
      const res = await fetch(`http://127.0.0.1:${port}/api/bots`, {
        headers: { authorization: `Bearer ${TOKEN}` },
      });
      // 84841aeed: refused/reset connections are a retryable restart (503).
      expect(res.status).toBe(503);
      expect(await res.json()).toEqual({ error: "Sagax is restarting. Reconnecting…" });
    } finally {
      await new Promise<void>((r) => orphan.close(() => r()));
    }
  });

  // A harness that is *down* is the easy case — the connection is refused and
  // the phone hears about it immediately. A harness that accepts the socket
  // and then says nothing is the case with no natural end: `http.request` has
  // no deadline for the headers phase, so without one the phone waits on a
  // spinner until the person kills the app.
  it("gives up on a harness that accepts a connection and then goes quiet", async () => {
    const mute = createServer(() => {
      /* accepted, and deliberately never answered */
    });
    await new Promise<void>((r) => mute.listen(0, "127.0.0.1", r));
    const mutePort = (mute.address() as { port: number }).port;
    const stalled = createServer(
      createProxyHandler({
        harnessPort: mutePort,
        authenticate: () => ({ cloudDesktopAccess: true, browserControlAccess: false }),
        redeem: () => ({ error: "no" }),
        serverName: () => "Test computer",
        // the shipped value is 30s; the behaviour under test is the same one
        headersTimeoutMs: 300,
      }),
    );
    await new Promise<void>((r) => stalled.listen(0, "127.0.0.1", r));
    const port = (stalled.address() as { port: number }).port;
    try {
      const started = Date.now();
      const res = await fetch(`http://127.0.0.1:${port}/api/bots`, {
        headers: { authorization: `Bearer ${TOKEN}` },
      });
      expect(res.status).toBe(504);
      expect(((await res.json()) as { error: string }).error).toContain("did not respond");
      expect(Date.now() - started).toBeLessThan(5_000);
    } finally {
      mute.closeAllConnections?.();
      await new Promise<void>((r) => mute.close(() => r()));
      await new Promise<void>((r) => stalled.close(() => r()));
    }
  });

  // A phone that walks out of range mid-download leaves the harness talking
  // to nobody. The SSE path already hung up on the upstream; these two did
  // not, so a large response kept being produced — and, on the JSON path,
  // kept being buffered.
  it("hangs up on the harness when the device disappears", async () => {
    let upstreamClosed: () => void;
    let upstreamReached: () => void;
    const closed = new Promise<void>((r) => (upstreamClosed = r));
    // The disconnect only means anything once the request has actually
    // arrived upstream. Waiting a fixed 250ms for that is a bet on how fast
    // the machine is, and this file has already lost one of those.
    const reached = new Promise<void>((r) => (upstreamReached = r));
    const slow = createServer((_req, res) => {
      res.on("error", () => {
        /* the sidecar hanging up is the pass condition */
      });
      res.on("close", () => upstreamClosed());
      res.writeHead(200, { "content-type": "application/json" });
      res.write('{"bots":[');
      // and then keeps the response open, as a slow endpoint does
      upstreamReached();
    });
    await new Promise<void>((r) => slow.listen(0, "127.0.0.1", r));
    const slowPort = (slow.address() as { port: number }).port;
    const relay = createServer(
      createProxyHandler({
        harnessPort: slowPort,
        authenticate: () => ({ cloudDesktopAccess: true, browserControlAccess: false }),
        redeem: () => ({ error: "no" }),
        serverName: () => "Test computer",
      }),
    );
    await new Promise<void>((r) => relay.listen(0, "127.0.0.1", r));
    const port = (relay.address() as { port: number }).port;
    const abort = new AbortController();
    try {
      // Not awaited: a JSON response is buffered whole before any of it
      // reaches the device, so this request has no headers to resolve until
      // the stub ends — and the stub never ends. The disconnect under test
      // is one that happens while the request is still in flight.
      const pending = fetch(`http://127.0.0.1:${port}/api/bots`, {
        headers: { authorization: `Bearer ${TOKEN}` },
        signal: abort.signal,
      }).catch(() => {
        /* aborted on purpose */
      });
      await reached;
      abort.abort();
      // the upstream response closes because the sidecar dropped it, not
      // because the stub finished — it never finishes
      await closed;
      await pending;
    } finally {
      abort.abort();
      slow.closeAllConnections?.();
      await new Promise<void>((r) => slow.close(() => r()));
      await new Promise<void>((r) => relay.close(() => r()));
    }
  }, 20_000);

  // The scrubber holds a partial event until its terminator arrives, which is
  // correct and bounded by nothing. An upstream that opens a `data:` line and
  // never closes it would otherwise be a memory leak with a straight face.
  it("ends a stream whose event never terminates, rather than buffering it", async () => {
    // Derived from the ceiling rather than hardcoded: this test hardcoded
    // 2 MiB and quietly stopped exercising anything the day the ceiling rose
    // past it to carry browser-live frames.
    const OVER_CEILING = MAX_SSE_EVENT_BYTES + 512 * 1024;
    const flood = createServer((_req, res) => {
      res.on("error", () => {
        /* the sidecar hangs up on us — that is the pass condition */
      });
      res.writeHead(200, { "content-type": "text/event-stream" });
      res.write("data: ");
      const blob = "x".repeat(64 * 1024);
      let sent = 0;
      const pump = () => {
        while (sent < OVER_CEILING) {
          sent += blob.length;
          if (!res.write(blob)) return void res.once("drain", pump);
        }
      };
      pump();
    });
    await new Promise<void>((r) => flood.listen(0, "127.0.0.1", r));
    const floodPort = (flood.address() as { port: number }).port;
    const relay = createServer(
      createProxyHandler({
        harnessPort: floodPort,
        authenticate: () => ({ cloudDesktopAccess: true, browserControlAccess: false }),
        redeem: () => ({ error: "no" }),
        serverName: () => "Test computer",
      }),
    );
    await new Promise<void>((r) => relay.listen(0, "127.0.0.1", r));
    const port = (relay.address() as { port: number }).port;
    try {
      const res = await fetch(`http://127.0.0.1:${port}/api/events`, {
        headers: { authorization: `Bearer ${TOKEN}` },
      });
      expect(res.status).toBe(200);
      // Terminates, and forwards nothing: half an event cannot go out
      // scrubbed, and must not go out unscrubbed.
      const text = await res.text();
      expect(text).toBe("");
    } finally {
      flood.closeAllConnections?.();
      await new Promise<void>((r) => flood.close(() => r()));
      await new Promise<void>((r) => relay.close(() => r()));
    }
  }, 20_000);
});

describe("live companion endpoint refresh", () => {
  it("requires a valid paired bearer and reflects hosted add/remove without restart", async () => {
    let endpoints: Array<CompanionEndpoint & { internal?: string }> = [
      {
        kind: "lan",
        priority: 200,
        url: "http://192.168.1.42:8810",
        internal: "must never cross the boundary",
      },
    ];
    const endpointServer = createServer(
      createProxyHandler({
        // A successful response with no harness on this port also proves the
        // sidecar terminated the route locally.
        harnessPort: 1,
        authenticate: (token) => token === TOKEN ? { cloudDesktopAccess: false, browserControlAccess: false } : null,
        redeem: () => ({ error: "not used" }),
        serverName: () => "Test computer",
        endpoints: () => endpoints,
      }),
    );
    await new Promise<void>((resolve) => endpointServer.listen(0, "127.0.0.1", resolve));
    // SAFETY: an IP server that has completed listen() has an AddressInfo
    // object with a numeric port.
    const port = (endpointServer.address() as { port: number }).port;
    const load = (token?: string) =>
      fetch(`http://127.0.0.1:${port}/api/companion/endpoints`, {
        headers: token ? { authorization: `Bearer ${token}` } : {},
      });

    try {
      expect((await load()).status).toBe(401);
      expect((await load("wrong-token")).status).toBe(401);

      const direct = await load(TOKEN);
      expect(direct.status).toBe(200);
      expect(await direct.json()).toEqual({
        serverName: "Test computer",
        endpoints: [{ kind: "lan", priority: 200, url: "http://192.168.1.42:8810" }],
      });
      expect(direct.headers.get("cache-control")).toBe("private, no-store");

      endpoints = [
        { kind: "hosted", priority: 0, url: "https://c-opaque.openmausbot.test" },
        { kind: "lan", priority: 200, url: "http://192.168.1.42:8810" },
      ];
      expect(await (await load(TOKEN)).json()).toEqual({
        serverName: "Test computer",
        endpoints,
      });

      endpoints = [{ kind: "lan", priority: 200, url: "http://192.168.1.42:8810" }];
      expect(await (await load(TOKEN)).json()).toEqual({
        serverName: "Test computer",
        endpoints,
      });

      endpoints = Array.from({ length: 12 }, (_unused, index) => ({
        kind: "lan" as const,
        priority: 200 + index,
        url: `http://192.168.1.${index + 1}:8810`,
        internal: `private-${index}`,
      }));
      // SAFETY: the endpoint route has just returned 200 JSON and this shape
      // is asserted immediately below; the cast grants no runtime behavior.
      const bounded = await (await load(TOKEN)).json() as {
        endpoints: CompanionEndpoint[];
        serverName: string;
      };
      expect(bounded.endpoints).toHaveLength(8);
      expect(
        bounded.endpoints.every(
          (endpoint) => Object.keys(endpoint).sort().join(",") === "kind,priority,url",
        ),
      ).toBe(true);
      expect(JSON.stringify(bounded)).not.toContain("private-");
    } finally {
      await new Promise<void>((resolve) => endpointServer.close(() => resolve()));
    }
  });
});

describe("completing a pairing made without the credential key", () => {
  const snapshot = async (key: string | null, device: { id?: string } | null) => {
    const server = createServer(createProxyHandler({
      harnessPort: 1,
      authenticate: (token) => token === TOKEN && device ? { ...device, cloudDesktopAccess: false, browserControlAccess: false } : null,
      redeem: () => ({ error: "not used" }),
      serverName: () => "Test computer",
      secretPublicKey: () => key,
    }));
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    try {
      const { port } = server.address() as { port: number };
      const res = await fetch(`http://127.0.0.1:${port}/api/companion/endpoints`, { headers: { authorization: `Bearer ${TOKEN}` } });
      return { status: res.status, body: await res.json() as { secureEntry?: unknown } };
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  };

  it("tells an authenticated phone its own identity here and the computer's public key", async () => {
    const answer = await snapshot("public-point", { id: "phone-1" });
    expect(answer).toMatchObject({ status: 200, body: { secureEntry: { deviceId: "phone-1", publicKey: "public-point" } } });
  });

  it("offers nothing to a stranger, nor on a computer that could not open what a phone seals", async () => {
    const stranger = await snapshot("public-point", null);
    expect(stranger.status).toBe(401);
    expect(stranger.body.secureEntry).toBeUndefined();
    expect((await snapshot(null, { id: "phone-1" })).body.secureEntry).toBeUndefined();
  });
});

// The whole loop, with the real registry rather than a stub: open a pairing
// window on the control surface, redeem its QR credential the way the phone
// does, and
// use the token that comes back. This is the path that has no unit-test
// equivalent — every piece is real except the phone.
describe("pairing, end to end", () => {
  it("turns a QR credential into a working device token", async () => {
    const { DeviceRegistry } = await import("../src/devices.ts");
    const { createControlServer } = await import("../src/control.ts");

    const registry = new DeviceRegistry();
    const connections = createConnectedDeviceTracker();
    const paired = createServer(
      createProxyHandler({
        harnessPort: HARNESS_PORT,
        authenticate: (t) => registry.authenticate(t ?? undefined),
        redeem: (code, deviceName, pairRequestId, replacesToken) =>
          registry.redeem(code, deviceName, pairRequestId, replacesToken),
        serverName: () => "Ada's computer",
        hosts: () => ["macbook.tail1234.ts.net", "192.168.1.42", "openmausbot-abcd1234.local"],
        endpoints: () => [
          { url: "https://device-123.companion.example", kind: "hosted", priority: 0 },
          { url: "http://192.168.1.42:8810", kind: "lan", priority: 200 },
        ],
        connected: connections.open,
      }),
    );
    await new Promise<void>((r) => paired.listen(0, "127.0.0.1", r));
    const port = (paired.address() as { port: number }).port;
    const control = createControlServer({
      devices: registry,
      controlToken: () => CONTROL_TOKEN,
      companionPort: port,
      discovery: () => ({ advertising: false, name: "Sagax" }),
      connectedDeviceIds: connections.ids,
      disconnectDevice: connections.disconnect,
    });
    await new Promise<void>((r) => control.listen(0, "127.0.0.1", r));
    // SAFETY: address() is AddressInfo — an object with a port — for any
    // IP server that is listening, which the awaited listen guarantees.
    const controlPort = (control.address() as { port: number }).port;
    const base = `http://127.0.0.1:${port}`;
    const ctl = `http://127.0.0.1:${controlPort}`;

    try {
      // before pairing, the phone gets nowhere
      expect((await fetch(`${base}/api/bots`)).status).toBe(401);

      // the person clicks "Start pairing" on the computer
      // SAFETY: POST /pairing is this sidecar's own API and always answers
      // with both credentials; the matches below fail if the shape drifts.
      const opened = (await (await fetch(`${ctl}/pairing`, { method: "POST", headers: controlHeaders })).json()) as {
        code: string;
        token: string;
      };
      expect(opened.code).toMatch(/^\d{6}$/);
      expect(opened.token).toMatch(/^omb_pair_[A-Za-z0-9_-]{43}$/);

      // a wrong code is refused, and does not burn the window
      const wrong = await fetch(`${base}/api/pair`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ code: "000000", deviceName: "Impostor" }),
      });
      expect(wrong.status).toBe(401);

      // The QR token is redeemed exactly once and never forwarded upstream.
      const pairRequestId = "4c825d5b-cf40-4db7-aac5-2455f805a8ec";
      const pairBody = JSON.stringify({
        credential: opened.token,
        deviceName: "Ada's iPhone",
        pairRequestId,
      });
      const res = await fetch(`${base}/api/pair`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: pairBody,
      });
      expect(res.status).toBe(201);
      // SAFETY: a 201 from /api/pair carries exactly this shape — the
      // sidecar's own contract, pinned by the expects that follow.
      const body = (await res.json()) as {
        token: string;
        serverName: string;
        hosts: string[];
        endpoints: Array<{ url: string; kind: string; priority: number }>;
      };
      expect(body.serverName).toBe("Ada's computer");
      expect(body.token).toMatch(/^omb_/);
      // The fallback list rides on the redeem response so a phone that paired
      // by typed address learns the other ways to reach this computer too.
      expect(body.hosts).toEqual(["macbook.tail1234.ts.net", "192.168.1.42", "openmausbot-abcd1234.local"]);
      expect(body.endpoints).toEqual([
        { url: "https://device-123.companion.example", kind: "hosted", priority: 0 },
        { url: "http://192.168.1.42:8810", kind: "lan", priority: 200 },
      ]);

      // Losing the first response after it reached the Mac must not strand an
      // orphan device. The same logical request can arrive through a fallback
      // address and receives the exact token already committed to disk.
      const replay = await fetch(`${base}/api/pair`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: pairBody,
      });
      expect(replay.status).toBe(201);
      expect((await replay.json() as { token: string }).token).toBe(body.token);

      // and the token works on the real API, through the real proxy
      const bots = await fetch(`${base}/api/bots`, { headers: { authorization: `Bearer ${body.token}` } });
      expect(bots.status).toBe(200);
      expect(await bots.text()).not.toContain("resumeCursors");

      const eventStream = await new Promise<IncomingMessage>((resolve, reject) => {
        const streamRequest = request(`${base}/api/events`, {
          headers: {
            accept: "text/event-stream",
            authorization: `Bearer ${body.token}`,
          },
        }, resolve);
        streamRequest.on("error", reject);
        streamRequest.end();
      });
      eventStream.resume();
      const eventStreamClosed = new Promise<void>((resolve) => eventStream.once("close", resolve));

      // the computer can see the phone, and take it away again
      // SAFETY: /state's shape is this sidecar's own API, asserted by the
      // control-server tests above; a drifted shape fails the expects below.
      const state = (await (await fetch(`${ctl}/state`, { headers: controlHeaders })).json()) as {
        devices: Array<{ id: string; name: string }>;
        connectedDeviceIds: string[];
      };
      expect(state.devices.map((d) => d.name)).toContain("Ada's iPhone");
      // By name, not by index: `devices[0]` is whichever record the registry
      // happens to have loaded first, and revoking the wrong one would leave
      // this test passing for the wrong reason.
      const ada = state.devices.find((d) => d.name === "Ada's iPhone")!;
      expect(state.connectedDeviceIds).toContain(ada.id);
      const revoked = await fetch(`${ctl}/devices/${ada.id}`, { method: "DELETE", headers: controlHeaders });
      expect(revoked.status).toBe(200);
      expect((await revoked.json() as { connectedDeviceIds: string[] }).connectedDeviceIds).not.toContain(ada.id);
      await eventStreamClosed;
      expect((await fetch(`${base}/api/bots`, { headers: { authorization: `Bearer ${body.token}` } })).status).toBe(401);
    } finally {
      await new Promise<void>((r) => paired.close(() => r()));
      await new Promise<void>((r) => control.close(() => r()));
    }
  });

  it("keeps the control surface off the network", async () => {
    const { DeviceRegistry } = await import("../src/devices.ts");
    const { createControlServer } = await import("../src/control.ts");
    const control = createControlServer({
      devices: new DeviceRegistry(),
      controlToken: () => CONTROL_TOKEN,
      companionPort: 8800,
      discovery: () => ({ advertising: false, name: "Sagax" }),
    });
    await new Promise<void>((r) => control.listen(0, "127.0.0.1", r));
    // SAFETY: address() is AddressInfo — an object with a port — for any
    // IP server that is listening, which the awaited listen guarantees.
    const port = (control.address() as { port: number }).port;
    try {
      // pairing and revocation are exactly what a phone must never reach
      expect(await withHost(port, "macbook.tail1234.ts.net:8801", "/state")).toBe(403);
      expect(await withHost(port, `127.0.0.1:${port}`, "/state")).toBe(200);
    } finally {
      await new Promise<void>((r) => control.close(() => r()));
    }
  });

  // A browser handed `http://[::1]:8811` sends `Host: [::1]:8811`, and the
  // colons in the literal are not the port separator. Splitting on the first
  // one refuses the address the person was told to use.
  it("understands an IPv6 loopback Host", async () => {
    const { DeviceRegistry } = await import("../src/devices.ts");
    const { createControlServer, hostOf } = await import("../src/control.ts");

    expect(hostOf("[::1]:8811")).toBe("::1");
    expect(hostOf("127.0.0.1:8811")).toBe("127.0.0.1");
    expect(hostOf("localhost")).toBe("localhost");
    // a malformed authority fails the allowlist rather than skipping it
    expect(hostOf("[::1")).toBe("[::1");

    const control = createControlServer({
      devices: new DeviceRegistry(),
      controlToken: () => CONTROL_TOKEN,
      companionPort: 8800,
      discovery: () => ({ advertising: false, name: "Sagax" }),
    });
    await new Promise<void>((r) => control.listen(0, "127.0.0.1", r));
    // SAFETY: address() is AddressInfo — an object with a port — for any
    // IP server that is listening, which the awaited listen guarantees.
    const port = (control.address() as { port: number }).port;
    try {
      expect(await withHost(port, `[::1]:${port}`, "/state")).toBe(200);
      // and the bracket parsing did not open a door: a real name is still out
      expect(await withHost(port, "[::1].evil.example", "/state")).toBe(403);

      // An authority the parser cannot make sense of is refused, not waved
      // through. Both of these are malformed — an IPv6 literal has to be
      // bracketed, and a port needs a host in front of it — and both used to
      // parse to the empty string, which the check then skipped.
      expect(await withHost(port, "::1", "/state")).toBe(403);
      expect(await withHost(port, ":8811", "/state")).toBe(403);
      expect(await withHost(port, "[]:8811", "/state")).toBe(403);
    } finally {
      await new Promise<void>((r) => control.close(() => r()));
    }
  });

  // Loopback is not a boundary a browser respects: any page the person is
  // reading can POST to 127.0.0.1 with a correct Host, unpreflighted, and
  // CORS only stops it reading the answer. It does not need the answer —
  // opening a pairing window and revoking a phone both land on the way in.
  it("refuses a write from a page the person happened to be reading", async () => {
    const { DeviceRegistry } = await import("../src/devices.ts");
    const { createControlServer } = await import("../src/control.ts");
    const registry = new DeviceRegistry();
    const control = createControlServer({
      devices: registry,
      controlToken: () => CONTROL_TOKEN,
      companionPort: 8800,
      discovery: () => ({ advertising: false, name: "Sagax" }),
    });
    await new Promise<void>((r) => control.listen(0, "127.0.0.1", r));
    // SAFETY: address() is AddressInfo — an object with a port — for any
    // IP server that is listening, which the awaited listen guarantees.
    const port = (control.address() as { port: number }).port;
    const base = `http://127.0.0.1:${port}`;
    try {
      const evil = await fetch(`${base}/pairing`, {
        method: "POST",
        headers: { origin: "https://evil.example", ...controlHeaders },
      });
      expect(evil.status).toBe(403);
      // and no window opened on the way to being refused
      expect(registry.pairing()).toBe(null);

      // A page served from the control port itself, as a bot's browser would open it, has no token.
      const tokenless = await fetch(`${base}/pairing`, { method: "POST", headers: { origin: base } });
      expect(tokenless.status).toBe(403);
      expect(registry.pairing()).toBe(null);

      // Browsers send Origin on any write, so the control page's own must pass.
      const ours = await fetch(`${base}/pairing`, {
        method: "POST",
        headers: { origin: base, ...controlHeaders },
      });
      expect(ours.status).toBe(201);
      expect(registry.pairing()).not.toBe(null);

      // Revocation is the other write worth stealing.
      const stolen = await fetch(`${base}/devices/whatever`, {
        method: "DELETE",
        headers: { origin: "https://evil.example", ...controlHeaders },
      });
      expect(stolen.status).toBe(403);
    } finally {
      await new Promise<void>((r) => control.close(() => r()));
    }
  });

  // The Host check above is not enough on its own. A page anywhere can POST
  // to 127.0.0.1 without a preflight — it is a simple request — and it
  // arrives with a loopback Host like everything else. It cannot read the
  // reply, but opening a pairing window is already the damage: the code is
  // then on screen for whoever asked for it.
  it("refuses a cross-origin request even though its Host is loopback", async () => {
    const { DeviceRegistry } = await import("../src/devices.ts");
    const { createControlServer } = await import("../src/control.ts");
    const registry = new DeviceRegistry();
    const control = createControlServer({
      devices: registry,
      controlToken: () => CONTROL_TOKEN,
      companionPort: 8800,
      discovery: () => ({ advertising: false, name: "Sagax" }),
    });
    await new Promise<void>((r) => control.listen(0, "127.0.0.1", r));
    // SAFETY: address() is AddressInfo — an object with a port — for any
    // IP server that is listening, which the awaited listen guarantees.
    const port = (control.address() as { port: number }).port;
    const host = `127.0.0.1:${port}`;
    try {
      for (const origin of ["https://evil.example", "http://127.0.0.1.evil.example", "null"]) {
        expect(await withHost(port, host, "/state", { origin })).toBe(403);
      }
      // no pairing window was opened by any of that
      expect(registry.pairing()).toBeNull();

      // A loopback origin is not enough either, which is the rule that got
      // stricter: `http://localhost:<port>` reaches the same socket by the
      // same route, and is still some other program's page rather than the
      // one this server serves. Only the exact authority the request was
      // addressed to passes, because the alternative is putting a name
      // resolver inside a CSRF check.
      expect(await withHost(port, host, "/state", { origin: `http://localhost:${port}` })).toBe(403);

      // the control page itself is same-origin, and a native client sends
      // no Origin at all — both keep working
      expect(await withHost(port, host, "/state", { origin: `http://${host}` })).toBe(200);
      expect(await withHost(port, host, "/state")).toBe(200);
    } finally {
      await new Promise<void>((r) => control.close(() => r()));
    }
  });
});

describe("revoking a capability mid-stream", () => {
  it("closes a browser-live stream the device already has open", async () => {
    // The comment on the control page promises this. Before the stream was
    // registered, `disconnectDevice` only reached /api/events and viewer
    // relays, so a phone kept watching a signed-in browser after the grant
    // was taken away.
    const upstream = createServer((_req, res) => {
      res.writeHead(200, { "content-type": "text/event-stream" });
      res.write("event: ready\ndata: {\"viewerId\":\"v1\"}\n\n");
    });
    await new Promise<void>((r) => upstream.listen(0, "127.0.0.1", r));
    const upstreamPort = (upstream.address() as { port: number }).port;

    const handler = createProxyHandler({
      harnessPort: upstreamPort,
      authenticate: () => ({ id: "phone-1", cloudDesktopAccess: false, browserControlAccess: true }),
      redeem: () => null,
      endpoints: () => [],
    } as never);
    const relay = createServer(handler);
    await new Promise<void>((r) => relay.listen(0, "127.0.0.1", r));
    const relayPort = (relay.address() as { port: number }).port;

    const response = await fetch(
      `http://127.0.0.1:${relayPort}/api/bots/b1/browser/live`,
      { headers: { authorization: "Bearer t" } },
    );
    expect(response.status).toBe(200);

    const reader = response.body!.getReader();
    await reader.read();

    handler.disconnectDevice?.("phone-1");

    // The stream stops rather than staying open on a revoked grant. The
    // sidecar destroys the socket, so the reader may end cleanly or throw
    // "terminated" — either is the connection being gone, which is the point.
    let ended = false;
    try {
      while (!(await reader.read()).done) { /* drain */ }
      ended = true;
    } catch {
      ended = true;
    }
    expect(ended).toBe(true);

    relay.close();
    upstream.close();
  });
});

describe("re-pair request", () => {
  it("forwards replacesToken and keeps the device-limit code", async () => {
    let seen: unknown;
    const server = createServer(createProxyHandler({
      harnessPort: 1,
      authenticate: () => null,
      redeem: (_code, _name, _id, replacesToken) => {
        seen = replacesToken;
        return {
          error: "too many paired devices: remove an old phone on your computer first",
          code: "pairing_device_limit",
        };
      },
      serverName: () => "Ada",
    }));
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const port = (server.address() as { port: number }).port;
    try {
      const response = await fetch(`http://127.0.0.1:${port}/api/pair`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ credential: "000000", deviceName: "Pocket", replacesToken: "omb_old" }),
      });
      expect(response.status).toBe(401);
      expect(await response.json()).toEqual({
        error: "too many paired devices: remove an old phone on your computer first",
        code: "pairing_device_limit",
      });
      expect(seen).toBe("omb_old");
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});
