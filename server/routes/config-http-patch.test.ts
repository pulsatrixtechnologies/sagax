import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ConfigWriteContext } from "./config-http.ts";
import { createApplyConfigHttpPatch } from "./config-http-patch.ts";
import { productInsightsActivationNotice } from "../insights/events-store.ts";

/** Host stub for one /api/config write: a real config.json in the temp
 * data dir (saveConfig/loadConfig run for real), a recording broadcast,
 * no engines, no providers. */
function patchHost(features: Record<string, unknown>, person = "pr_member") {
  const broadcast = vi.fn();
  const notices: unknown[] = [];
  const device = () => ({
    approvalUserId: person,
    res: { write(chunk: Buffer) { notices.push(JSON.parse(chunk.toString().slice(6))); return true; } },
  });
  const host: Record<string, unknown> = {
    DATA_DIR: join(homedir(), ".sagax"),
    sseClients: new Set([device(), device()]),
    IDENTITY: { kind: "personal" },
    cfg: { features },
    PROVIDER_KEY_KINDS: [],
    localPrincipalId: () => "local",
    providerConfigs: () => ({}),
    configStatus: () => ({ features }),
    broadcast,
    lendingEnabled: () => true,
    registry: { forgetSnapshots: () => {} },
    revokeEngineCapabilities: () => {},
    meetingService: { leaveAll: () => {} },
    localVmIdles: new Map(),
    orgXaiMediaView: (view: unknown) => view,
    configForPerson: (view: unknown) => view,
    viewerIdentity: () => ({}),
    store: { bots: [] },
  };
  return { host, broadcast, notices };
}

async function writeFeatures(host: Record<string, unknown>, features: Record<string, unknown>) {
  const json = vi.fn();
  await createApplyConfigHttpPatch(() => host)({
    json,
    auth: { scopes: ["admin"] },
    body: { features },
    res: undefined,
    url: new URL("http://127.0.0.1/api/config"),
  } as unknown as ConfigWriteContext);
  return json.mock.calls.map((call) => call[1]);
}

// The suite's setup gives every test file a throwaway HOME, so DATA_DIR is
// per-file and the saved config.json lives there.
const savedFlag = () => (JSON.parse(readFileSync(join(homedir(), ".sagax", "config.json"), "utf8")) as { features?: { productInsights?: boolean } }).features?.productInsights;
const notifyFrames = (broadcast: ReturnType<typeof vi.fn>) =>
  broadcast.mock.calls.map(([frame]) => frame).filter((frame) => frame.kind === "notify");

describe("createApplyConfigHttpPatch", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("returns a conflict before applying a sign-in list the environment would override", async () => {
    vi.stubEnv("SAGAX_SIGNIN_EMAILS", "owner@example.test");
    const json = vi.fn();
    const apply = createApplyConfigHttpPatch(() => ({ cfg: {} }));
    await apply({
      json,
      auth: { scopes: ["admin"] },
      body: { signIn: { admins: [] }, language: "fr" },
    } as unknown as ConfigWriteContext);
    expect(json).toHaveBeenCalledWith(undefined, 409, {
      error: expect.stringContaining("SAGAX_SIGNIN_EMAILS"),
      code: "signin_env",
    });
  });

  it("returns a function", () => {
    expect(typeof createApplyConfigHttpPatch(() => ({}))).toBe("function");
  });
});

describe("the product insights activation notice (#9353, C7)", () => {
  it("reaches both devices before either confirms display when a write turns features.productInsights on", async () => {
    const { host, broadcast, notices } = patchHost({ productInsights: false });
    const calls = await writeFeatures(host, { productInsights: true });
    expect(savedFlag()).toBe(true);
    expect(calls).toContain(200);
    expect(notifyFrames(broadcast)).toHaveLength(0);
    expect(notices).toHaveLength(2);
    expect(notices[1]).toEqual(notices[0]);
    expect(notices[0]).toEqual({ kind: "notify", insightsNotice: true, notification: productInsightsActivationNotice() });
    // The config status frame still goes out next to it.
    expect(broadcast.mock.calls.map(([frame]) => frame.kind)).toContain("config");
  });

  it.each(["anon:kiosk", undefined])("reaches a stream with no account (%s) with the plain notice, which asks for no receipt", async (id) => {
    const { host, notices } = patchHost({ productInsights: false }, id as string);
    for (const client of host.sseClients as Set<{ approvalUserId?: string }>) client.approvalUserId = id;
    await writeFeatures(host, { productInsights: true });
    expect(notices).toEqual(Array(2).fill({ kind: "notify", notification: productInsightsActivationNotice() }));
  });

  it("pushes no notice when the flag was already on, nor when it turns off", async () => {
    const alreadyOn = patchHost({ productInsights: true }, "pr_other");
    await writeFeatures(alreadyOn.host, { productInsights: true });
    expect(alreadyOn.notices).toHaveLength(0);
    expect(notifyFrames(alreadyOn.broadcast)).toHaveLength(0);

    const turningOff = patchHost({ productInsights: true }, "pr_other");
    const calls = await writeFeatures(turningOff.host, { productInsights: false });
    expect(savedFlag()).toBe(false);
    expect(calls).toContain(200);
    expect(turningOff.notices).toHaveLength(0);
    expect(notifyFrames(turningOff.broadcast)).toHaveLength(0);
  });
});