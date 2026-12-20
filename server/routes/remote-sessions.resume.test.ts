import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { createRemoteSessionService } from "../remote-support/remote-sessions.ts";
import * as control from "../remote-support/remote-control-stats.ts";
import { TerminalResourceRegistry } from "../terminal-resources/registry.ts";
import { createRemoteSessionRoutes } from "./remote-sessions.ts";

const id = "abcdef012345";
const code = "ABCDEF";
const principalId = "viewer";
const botId = "bot";
const renewal = { origin: { page: "hosts" }, hostId: `h_${"ab".repeat(16)}`, scope: "view-only", rights: "standard" } as const;
const dirs: string[] = [];
afterEach(() => {
  vi.restoreAllMocks();
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function setup() {
  const dataDir = mkdtempSync(join(tmpdir(), "resume-"));
  dirs.push(dataDir);
  const sessions = createRemoteSessionService({
    dataDir, home: () => dataDir, owner: () => principalId,
    store: { bot: () => ({ name: "Wren" }), appendMessage: () => ({ id: "card" }), patchMessage: vi.fn() } as never,
    registry: new TerminalResourceRegistry(), sessions: {} as never,
    access: () => ({ organization: true, admin: false, ownsBot: true }),
  });
  const publish = () => sessions.publish({ id, code, botId, principalId, threadId: "thread", os: "windows",
    elevated: false, endAt: new Date(Date.now() + 3600000).toISOString() });
  const close = () => sessions.endByCode(principalId, botId, code);
  const renew = vi.fn(async () => ({ session: "abcdef123456", botId, code }));
  const resumeStatus = vi.fn<NonNullable<Parameters<typeof createRemoteSessionRoutes>[0]["resumeStatus"]>>()
    .mockResolvedValue({ state: "connected" });
  const handler = createRemoteSessionRoutes({ sessions, principalId: () => principalId, resumeStatus, renew });
  async function request(post = false, manual = false) {
    const json = vi.fn();
    await handler({
      req: { headers: { "x-remote-resume": "1", "x-remote-reopen": manual ? "1" : undefined } },
      res: {}, path: `/api/bots/bot/remote-sessions/${id}${post ? "/resume" : ""}`,
      method: post ? "POST" : "GET", json,
    } as never);
    return { status: json.mock.calls[0]?.[1], body: json.mock.calls[0]?.[2] };
  }
  return { sessions, request, publish, close, renew, resumeStatus };
}

it("checks a connected session and refuses POST without renewal", async () => {
  const f = setup();
  await f.publish();
  expect((await f.request()).body.session.id).toBe(id);
  expect(f.resumeStatus).toHaveBeenCalledWith(principalId, botId, id, code);
  expect((await f.request(true)).status).toBe(409);
  expect(f.renew).not.toHaveBeenCalled();
});

it.each(["hidden", "ended"])("blocks the %s id before gateway lookup", async (kind) => {
  const f = setup();
  expect(f.sessions.missingForResume(id)).toBe(true);
  if (kind === "hidden") f.sessions.markQuiet(id);
  else { await f.publish(); await f.close(); }
  expect(f.sessions.missingForResume(id)).toBe(false);
  expect((await f.request()).body).toEqual({ session: null, closed: true });
  expect(f.resumeStatus).not.toHaveBeenCalled();
});

it.each([true, false])("rejects renewal after a close during gateway lookup, POST=%s", async (post) => {
  const f = setup();
  await f.publish();
  f.resumeStatus.mockImplementation(async () => {
    await f.close();
    return { state: "connected", manual: false, renewal };
  });
  expect((await f.request(post)).body).toEqual({ session: null, closed: true });
  expect(f.renew).not.toHaveBeenCalled();
});

it("requires manual reopening at expiry and uses only the saved grant", async () => {
  const f = setup();
  f.resumeStatus.mockResolvedValue({ state: "expired", manual: true, renewal });
  expect((await f.request()).body).toEqual({ expired: true, session: null });
  expect((await f.request(true)).status).toBe(409);
  expect(f.renew).not.toHaveBeenCalled();
  expect((await f.request(true, true)).body.code).toBe(code);
  expect(f.renew).toHaveBeenCalledWith(principalId, botId, renewal);
});

it("ends the server row on remote stop so reload cannot renew it", async () => {
  const f = setup();
  await f.publish();
  vi.spyOn(control, "openSessionControl").mockImplementation((_env, input) => {
    input.onClosed("remote_stop");
    return { error: "stopped" };
  });
  f.sessions.openControl({ id, principalId, botId, onClosed: vi.fn(), onMeta: vi.fn(),
    onVideo: vi.fn(), onFrame: vi.fn(), onCodecOffer: vi.fn() });
  await vi.waitFor(() => expect(f.sessions.list(principalId, botId)).toHaveLength(0));
  expect((await f.request()).body.closed).toBe(true);
  expect(f.resumeStatus).not.toHaveBeenCalled();
});
