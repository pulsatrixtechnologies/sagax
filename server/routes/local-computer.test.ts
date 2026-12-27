// Characterization of P6 local-computer routes moved out of server/index.ts
// (#1388): interrupt, shared Local VM, bot Local VM. Auth gate already ran.
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync } from "node:fs";
import type { ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";

import { DATA_DIR } from "../config.ts";
import { createLocalVmActions } from "../index-leaves/localVmActions.ts";
import { SHARED_LOCAL_VM_TARGET, perBotLocalVmTarget, type ContainerComputerStatus } from "../computer/container-computer.ts";
import { changeSharedFolder, desktopFolders, desktopSharedFolder, setDesktopSharedFolder } from "../computer/desktop-shared-folder.ts";
import type { RequestAuth } from "../auth/request-auth.ts";
import { PASS, type RouteContext } from "./table.ts";
import {
  createLocalComputerRoutes,
  type LocalComputerRouteDeps,
} from "./local-computer.ts";
import { createLocalComputerAutoRoutes } from "./local-computer-auto.ts";

const loopback: RequestAuth = {
  kind: "loopback",
  scopes: ["admin", "client"],
} as RequestAuth;

const sessionClient: RequestAuth = {
  kind: "session",
  via: "cookie",
  scopes: ["client"],
  session: {
    id: "s1",
    label: "web",
    scopes: ["client"],
    createdAt: 0,
    expiresAt: 0,
    lastUsedAt: 0,
    principalId: "pr_member",
  } as never,
};

function baseDeps(over: Partial<LocalComputerRouteDeps> = {}): LocalComputerRouteDeps {
  return {
    interruptLocalComputerBots: vi.fn(async () => undefined),
    sharedPayload: vi.fn(async () => ({ ready: true, mode: "shared" })),
    inventoryPayload: vi.fn(async () => ({ instances: [] })),
    hostRefusal: () => undefined,
    setupBusy: () => false,
    sharedInUse: () => false,
    sharedActiveThread: () => false,
    sharedLifecycleBusy: () => false,
    mode: () => "shared",
    maxInstances: () => 2,
    idleTimeoutMs: () => 60_000,
    runSharedAction: vi.fn(async (action, _auth) => ({
      action,
      ready: true,
      runtime: "podman",
      commands: [],
    })),
    shareFolder: vi.fn(async () => ({ ready: true, viewer_url: "http://127.0.0.1:1/#password=secret" })),
    sharedScreenshot: vi.fn(async () => "img"),
    touchSharedIdle: () => undefined,
    cancelSharedIdle: () => undefined,
    personStarted: () => undefined,
    personStopped: () => undefined,
    previewBot: (id) => (id === "b1" ? { id: "b1", threadId: "t1" } as never : null),
    botPayload: vi.fn(async () => ({ ready: true, mode: "per-bot" })),
    bot: (id) => (id === "b1" ? { id: "b1", name: "Bot" } as never : null),
    boatLifecycleBusy: () => false,
    botTargetShared: () => false,
    botSetupBusy: () => false,
    botProvisionBusy: () => false,
    botInUse: () => false,
    botActiveThread: () => false,
    botLifecycleBusy: () => false,
    runBotAction: vi.fn(async (_botId, action, _auth) => ({
      action,
      ready: true,
      runtime: "podman",
      commands: [],
      overCap: false,
      noRuntime: false,
    })),
    botScreenshot: vi.fn(async () => "bot-img"),
    touchBotIdle: () => undefined,
    cancelBotIdle: () => undefined,
    previewSurface: vi.fn(async () => "vm" as const),
    controlLeaseOk: () => true,
    botJoinStatus: vi.fn(async () => ({
      ready: true,
      managed: true,
      container: "running",
      network: "loopback",
      viewer_url: "http://127.0.0.1:1/#password=secret",
      problem: undefined,
    })),
    viewerSocketPath: () => "api/desktop-viewer/local/bot-b1/websockify?botId=b1",
    ...over,
  };
}

function call(
  deps: LocalComputerRouteDeps,
  opts: {
    method: string;
    path: string;
    query?: string;
    headers?: Record<string, string>;
    auth?: RequestAuth;
    body?: unknown;
  },
) {
  const sent: Array<{ status: number; body: unknown }> = [];
  const headersOut: Record<string, string> = {};
  const url = new URL(`http://x${opts.path}${opts.query ? `?${opts.query}` : ""}`);
  const route = createLocalComputerRoutes(deps);
  const ctx: RouteContext = {
    req: { headers: opts.headers ?? {} } as RouteContext["req"],
    res: {
      setHeader: (key: string, value: string) => { headersOut[key] = value; },
    } as unknown as ServerResponse,
    url,
    path: url.pathname,
    method: opts.method,
    auth: opts.auth ?? loopback,
    json: ((_r, status, body) => { sent.push({ status, body }); }) as RouteContext["json"],
    readBody: (async () => opts.body ?? {}) as RouteContext["readBody"],
  };
  return (async () => {
    const out = await route(ctx);
    return { out, sent: sent[0], headersOut };
  })();
}

describe("createLocalComputerRoutes", () => {
  it("returns PASS for foreign paths", async () => {
    const deps = baseDeps();
    expect((await call(deps, { method: "GET", path: "/api/computers/boxes" })).out).toBe(PASS);
    expect((await call(deps, { method: "GET", path: "/api/team-computers" })).out).toBe(PASS);
    expect((await call(deps, { method: "POST", path: "/api/local-computer/ensure" })).out).toBe(PASS);
    expect((await call(deps, { method: "POST", path: "/api/local-computer/reset" })).out).toBe(PASS);
    expect((await call(deps, { method: "GET", path: "/api/bots/b1/computer" })).out).toBe(PASS);
  });

  it("refuses interrupt without JSON content-type", async () => {
    const deps = baseDeps();
    const result = await call(deps, { method: "POST", path: "/api/local-computer/interrupt" });
    expect(result.sent).toEqual({ status: 415, body: { error: "content-type must be application/json" } });
    expect(deps.interruptLocalComputerBots).not.toHaveBeenCalled();
  });

  it("interrupts on the happy path", async () => {
    const deps = baseDeps();
    const result = await call(deps, {
      method: "POST",
      path: "/api/local-computer/interrupt",
      headers: { "content-type": "application/json" },
    });
    expect(result.sent).toEqual({ status: 200, body: { ok: true } });
    expect(deps.interruptLocalComputerBots).toHaveBeenCalledOnce();
  });

  it("returns shared Local VM status", async () => {
    const deps = baseDeps();
    const result = await call(deps, { method: "GET", path: "/api/local-computer" });
    expect(result.sent?.status).toBe(200);
    expect(result.sent?.body).toMatchObject({ ready: true, mode: "shared" });
  });

  // The screen's address carries the Local VM's VNC password in its fragment on the person's own computer. A status
  // read (on mount, then every few seconds) and the answer of an action are routine: none of them carries it.
  describe("the screen's address stays out of routine answers", () => {
    const VIEWER = "http://127.0.0.1:1/vnc.html#password=demo-invented-password";
    const withViewer = (over: Partial<LocalComputerRouteDeps> = {}) => baseDeps({
      sharedPayload: vi.fn(async () => ({ ready: true, mode: "shared", viewer_port: 1, viewer_url: VIEWER })),
      botPayload: vi.fn(async () => ({ ready: true, mode: "per-bot", viewer_port: 1, viewer_url: VIEWER })),
      runSharedAction: vi.fn(async () => ({ ready: true, runtime: "podman", commands: [], viewer_url: VIEWER })),
      runBotAction: vi.fn(async () => ({ ready: true, runtime: "podman", commands: [], viewer_url: VIEWER })),
      ...over,
    });
    const json = { "content-type": "application/json" };
    const withoutAddress = (body: unknown) => {
      expect(body).toMatchObject({ ready: true });
      expect(body).not.toHaveProperty("viewer_url");
      expect(JSON.stringify(body)).not.toContain("password");
    };

    it.each([
      ["GET", "/api/local-computer", {}],
      ["POST", "/api/local-computer/start", json],
    ] as const)("%s %s answers without it, for the person's own computer and for a session", async (method, path, headers) => {
      for (const auth of [loopback, sessionClient]) {
        const result = await call(withViewer(), { method, path, headers, auth });
        expect(result.sent?.status).toBe(200);
        withoutAddress(result.sent?.body);
      }
    });

    // A bot's desktop stays closed to a session while the seat is shared.
    // The same answer, once the mode isolates that bot, still omits the address.
    it.each([
      ["GET", "/api/bots/b1/local-computer", {}],
      ["POST", "/api/bots/b1/local-computer/start", json],
    ] as const)("%s %s answers without it on this computer, and for a session only while the desktop is that bot's", async (method, path, headers) => {
      const own = await call(withViewer(), { method, path, headers, auth: loopback });
      expect(own.sent?.status).toBe(200);
      withoutAddress(own.sent?.body);
      const shared = await call(withViewer(), { method, path, headers, auth: sessionClient });
      expect(shared.sent?.status).toBe(403);
      const isolated = await call(withViewer({ mode: () => "per-bot" }), { method, path, headers, auth: sessionClient });
      expect(isolated.sent?.status).toBe(200);
      withoutAddress(isolated.sent?.body);
    });

    it("answers with it only when the open is asked for, and that answer is never stored", async () => {
      for (const path of ["/api/local-computer", "/api/bots/b1/local-computer"]) {
        const opened = await call(withViewer(), { method: "GET", path, query: "viewer=open" });
        expect(opened.sent?.body).toMatchObject({ ready: true, viewer_url: VIEWER });
        expect(opened.headersOut["cache-control"]).toBe("private, no-store");
        // Any other value of the parameter is a routine read.
        const other = await call(withViewer(), { method: "GET", path, query: "viewer=1" });
        expect(other.sent?.body).not.toHaveProperty("viewer_url");
      }
    });

    it("leaves it out of the answer of a reset too", async () => {
      const sent: Array<{ status: number; body: unknown }> = [];
      const reset = createLocalComputerAutoRoutes({
        localVmAuto: null,
        hostRefusal: () => undefined,
        setupBusy: () => false,
        botUsesLocalVm: () => false,
        botHoldsLease: () => false,
        listTargets: async () => [],
        withLifecycleBusy: async (_targets, run) => { await run(); },
        removeVm: async () => undefined,
        sharedPayload: async () => ({ ready: false, mode: "shared", viewer_url: VIEWER }),
      });
      await reset({
        req: { headers: json } as RouteContext["req"],
        res: {} as ServerResponse,
        url: new URL("http://x/api/local-computer/reset"),
        path: "/api/local-computer/reset",
        method: "POST",
        auth: loopback,
        json: ((_r, status, body) => { sent.push({ status, body }); }) as RouteContext["json"],
        readBody: (async () => ({ confirm: true })) as RouteContext["readBody"],
      });
      expect(sent[0]).toEqual({ status: 200, body: { ready: false, mode: "shared" } });
    });
  });

  it("refuses shared lifecycle when the host may not run a desktop", async () => {
    const deps = baseDeps({ hostRefusal: () => "organization servers do not host a Local VM" });
    const result = await call(deps, {
      method: "POST",
      path: "/api/local-computer/run",
      headers: { "content-type": "application/json" },
    });
    expect(result.sent).toEqual({
      status: 403,
      body: { error: "organization servers do not host a Local VM", code: "host_computer" },
    });
  });

  it("runs a shared lifecycle action on the happy path", async () => {
    const deps = baseDeps();
    const result = await call(deps, {
      method: "POST",
      path: "/api/local-computer/start",
      headers: { "content-type": "application/json" },
    });
    expect(result.sent?.status).toBe(200);
    expect(deps.runSharedAction).toHaveBeenCalledWith("start", expect.anything());
  });

  describe("the folder shared with one desktop (#9879)", () => {
    const share = (deps: LocalComputerRouteDeps, path: string, folder: unknown) =>
      call(deps, { method: "POST", path, headers: { "content-type": "application/json" }, body: { folder } });

    it.each([true, false])("keeps the withdrawal during a turn (shared=%s)", async shared => {
      const target = shared ? SHARED_LOCAL_VM_TARGET : perBotLocalVmTarget("b1");
      const folder = realpathSync.native(mkdtempSync(join(tmpdir(), "share-route-")));
      mkdirSync(DATA_DIR, { recursive: true });
      const busy = new Set([target.key]);
      const actions = createLocalVmActions(() => ({ localVmTargetForBot: () => target, localVmLifecycleBusy: busy }));
      const deps = baseDeps({ ...actions, sharedInUse: () => true, botActiveThread: () => true });
      try {
        setDesktopSharedFolder(target.key, folder);
        const path = shared ? "/api/local-computer/shared-folder" : "/api/bots/b1/local-computer/shared-folder";
        expect((await share(deps, path, null)).sent?.status).toBe(409);
        expect(desktopSharedFolder(target.key)).toBeNull();
        for (const change of ["read", "remove"]) {
          await changeSharedFolder(target, folder, {
            status: async () => ({ daemonUp: true, container: "missing" } as ContainerComputerStatus),
            act: vi.fn(),
          }, "edit");
          const result = await call(deps, { method: "POST", path, headers: { "content-type": "application/json" }, body: { folder, change } });
          expect(result.sent?.status).toBe(409);
          expect(desktopFolders(target.key).map(row => row.access)).toEqual(change === "read" ? ["read"] : []);
        }
        expect(busy.has(target.key)).toBe(true);
      } finally {
        setDesktopSharedFolder(target.key, null);
        rmSync(folder, { recursive: true, force: true });
      }
    });

    it.each([true, false])("saves the end of a replaced share while busy, and never the new one (shared=%s)", async shared => {
      const target = shared ? SHARED_LOCAL_VM_TARGET : perBotLocalVmTarget("b1");
      const root = realpathSync.native(mkdtempSync(join(tmpdir(), "share-route-")));
      const [first, second] = [join(root, "one"), join(root, "two")];
      mkdirSync(first);
      mkdirSync(second);
      mkdirSync(DATA_DIR, { recursive: true });
      const actions = createLocalVmActions(() => ({ localVmTargetForBot: () => target, localVmLifecycleBusy: new Set() }));
      const path = shared ? "/api/local-computer/shared-folder" : "/api/bots/b1/local-computer/shared-folder";
      try {
        setDesktopSharedFolder(target.key, first);
        const turn = baseDeps({ ...actions, sharedInUse: () => true, botInUse: () => true });
        expect((await share(turn, path, second)).sent).toMatchObject({ status: 409, body: { code: "in_use" } });
        expect(desktopFolders(target.key)).toEqual([]);
        // nothing to end: the refused grant leaves no trace
        expect((await share(turn, path, second)).sent?.status).toBe(409);
        expect(desktopFolders(target.key)).toEqual([]);
      } finally {
        setDesktopSharedFolder(target.key, null);
        rmSync(root, { recursive: true, force: true });
      }
    });

    it("names a setup action instead of a turn", async () => {
      const root = realpathSync.native(mkdtempSync(join(tmpdir(), "share-route-")));
      const shared = "/api/local-computer/shared-folder";
      const bot = "/api/bots/b1/local-computer/shared-folder";
      const actions = createLocalVmActions(() => ({ localVmTargetForBot: () => perBotLocalVmTarget("b1"), localVmLifecycleBusy: new Set() }));
      mkdirSync(DATA_DIR, { recursive: true });
      try {
        for (const [over, path] of [[{ setupBusy: () => true }, shared], [{ sharedLifecycleBusy: () => true }, shared],
          [{ botSetupBusy: () => true }, bot], [{ botProvisionBusy: () => true }, bot]] as const) {
          for (const body of [{ folder: root, change: "edit" }, { folder: root, change: "read" }, { folder: root }]) {
            const result = await call(baseDeps({ ...actions, ...over }), { method: "POST", path, headers: { "content-type": "application/json" }, body });
            expect(result.sent).toMatchObject({ status: 409, body: { code: "setup_running" } });
            expect(JSON.stringify(result.sent?.body)).not.toMatch(/turn/i);
          }
        }
        const both = baseDeps({ ...actions, setupBusy: () => true, sharedInUse: () => true });
        expect((await share(both, shared, root)).sent).toMatchObject({ status: 409, body: { code: "in_use" } });
      } finally {
        rmSync(root, { recursive: true, force: true });
      }
    });

    it.each(["relative", "parent", "link"])("refuses an edit grant through a %s path", async kind => {
      const root = realpathSync.native(mkdtempSync(join(tmpdir(), "share-route-")));
      try {
        mkdirSync(join(root, "inside"));
        symlinkSync(root, join(root, "alias"), "junction");
        const folder = kind === "relative" ? "inside" : kind === "parent" ? root + "/inside/.." : join(root, "alias");
        const deps = baseDeps();
        const result = await call(deps, { method: "POST", path: "/api/local-computer/shared-folder",
          headers: { "content-type": "application/json" }, body: { folder, change: "edit" } });
        expect(result.sent?.status).toBe(400);
        expect(deps.shareFolder).not.toHaveBeenCalled();
      } finally {
        rmSync(root, { recursive: true, force: true });
      }
    });

    it("keeps the exact grant name on downgrade even after a link replaces it", async () => {
      const root = realpathSync.native(mkdtempSync(join(tmpdir(), "share-route-")));
      try {
        const folder = join(root, "old");
        symlinkSync(root, folder, "junction");
        const deps = baseDeps();
        await call(deps, { method: "POST", path: "/api/local-computer/shared-folder",
          headers: { "content-type": "application/json" }, body: { folder, change: "read" } });
        expect(deps.shareFolder).toHaveBeenCalledWith(null, folder, expect.anything(), "read");
      } finally {
        rmSync(root, { recursive: true, force: true });
      }
    });

    it("shares an existing folder with that desktop, and stops sharing it", async () => {
      const folder = realpathSync.native(mkdtempSync(join(tmpdir(), "sagax-share-route-")));
      try {
        const deps = baseDeps();
        const shared = await share(deps, "/api/local-computer/shared-folder", folder);
        expect(shared.sent?.status).toBe(200);
        expect(shared.sent?.body).not.toHaveProperty("viewer_url");
        expect(deps.shareFolder).toHaveBeenLastCalledWith(null, folder, expect.anything());
        await share(deps, "/api/bots/b1/local-computer/shared-folder", folder);
        expect(deps.shareFolder).toHaveBeenLastCalledWith("b1", folder, expect.anything());
        await share(deps, "/api/bots/b1/local-computer/shared-folder", null);
        expect(deps.shareFolder).toHaveBeenLastCalledWith("b1", null, expect.anything());
      } finally {
        rmSync(folder, { recursive: true, force: true });
      }
    });

    it("names the refusal by its code, so the app says it in the person's language", async () => {
      const refused = Object.assign(new Error("another drive"), { status: 409, code: "shared_folder_writable" });
      for (const path of ["/api/local-computer/shared-folder", "/api/bots/b1/local-computer/shared-folder"]) {
        const answer = await share(baseDeps({ shareFolder: async () => { throw refused; } }), path, null);
        expect(answer.sent).toEqual({ status: 409, body: { error: "another drive", code: "shared_folder_writable" } });
        await expect(share(baseDeps({ shareFolder: async () => { throw new Error("broken"); } }), path, null)).rejects.toThrow("broken");
      }
    });

    it("refuses a wrong folder, a busy desktop, another mode or an organization server, and asks a busy one only to save the end of a share", async () => {
      const shared = "/api/local-computer/shared-folder";
      const bot = "/api/bots/b1/local-computer/shared-folder";
      const grant = realpathSync.native(mkdtempSync(join(tmpdir(), "share-route-")));
      const cases: Array<[Partial<LocalComputerRouteDeps>, string, unknown, number]> = [
        [{}, shared, "/no/such/folder", 400],
        [{}, shared, undefined, 400],
        [{ sharedInUse: () => true }, shared, grant, 409],
        [{ sharedLifecycleBusy: () => true }, shared, grant, 409],
        [{ mode: () => "per-bot" }, shared, null, 409],
        [{ hostRefusal: () => "not here" }, shared, null, 403],
        [{ botInUse: () => true }, bot, grant, 409],
        [{ botTargetShared: () => true }, bot, null, 409],
        [{ hostRefusal: () => "not here" }, bot, null, 403],
      ];
      try {
        for (const [over, path, folder, status] of cases) {
          const deps = baseDeps(over);
          expect((await share(deps, path, folder)).sent?.status, `${path} ${Object.keys(over)}`).toBe(status);
          // asked only to save the end of a share, marked busy
          for (const call of vi.mocked(deps.shareFolder).mock.calls) expect(call[4]).toBeTruthy();
        }
      } finally {
        rmSync(grant, { recursive: true, force: true });
      }
    });
  });

  it("refuses bot Local VM when the bot is missing", async () => {
    const deps = baseDeps();
    const result = await call(deps, { method: "GET", path: "/api/bots/missing/local-computer" });
    expect(result.sent).toEqual({ status: 404, body: { error: "no such bot" } });
  });

  it("refuses bot run without JSON content-type", async () => {
    const deps = baseDeps();
    const result = await call(deps, { method: "POST", path: "/api/bots/b1/local-computer/run" });
    expect(result.sent).toEqual({ status: 415, body: { error: "content-type must be application/json" } });
  });

  it("joins a bot Local VM for a loopback caller", async () => {
    const deps = baseDeps({ mode: () => "per-bot" });
    const result = await call(deps, {
      method: "POST",
      path: "/api/bots/b1/local-computer/join",
      query: "controlLeaseId=lease-abcdefghijklmnop",
      headers: { "content-type": "application/json" },
      auth: loopback,
    });
    expect(result.sent?.status).toBe(200);
    expect(result.sent?.body).toEqual({ joinUrl: "http://127.0.0.1:1/#password=secret" });
  });

  it("joins a bot Local VM for a session with the server proxy", async () => {
    const deps = baseDeps({ mode: () => "per-bot" });
    const result = await call(deps, {
      method: "POST",
      path: "/api/bots/b1/local-computer/join",
      query: "controlLeaseId=lease-abcdefghijklmnop",
      headers: { "content-type": "application/json" },
      auth: sessionClient,
    });
    expect(result.sent?.status).toBe(200);
    expect(result.sent?.body).toMatchObject({
      socketPath: "api/desktop-viewer/local/bot-b1/websockify?botId=b1",
      password: "secret",
    });
  });
});
