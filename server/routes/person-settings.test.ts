import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import type { RequestAuth } from "../auth/request-auth.ts";
import { createActorPrincipalId } from "../index-leaves/actorPrincipalId.ts";
import { PersonSettingsStore, personalProfilePartition, personSettingsPrincipal } from "../people/person-settings.ts";
import { channelViewerId } from "../rooms/channel-visibility.ts";
import { createPersonSettingsRoutes, PERSON_SETTINGS_PATH } from "./person-settings.ts";

const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });

function setup(principal: string | null = "alex") {
  const dir = mkdtempSync(join(tmpdir(), "sagax-person-settings-"));
  dirs.push(dir);
  const store = new PersonSettingsStore(dir);
  const saved: string[][] = [];
  const route = createPersonSettingsRoutes({
    store,
    principal: () => principal,
    saved: (_id, before, after) => saved.push(before.browserProfiles.map((p) => p.id).filter((id) => !after.browserProfiles.some((q) => q.id === id))),
  });
  const call = async (method: string, body?: unknown) => {
    let answer: { status: number; body: unknown } = { status: 0, body: null };
    await route({
      req: {} as never, res: { setHeader() {} } as never, path: PERSON_SETTINGS_PATH, method, auth: {} as never,
      json: (_res: unknown, status: number, value: unknown) => { answer = { status, body: value }; },
      readBody: async () => body,
    } as never);
    return answer as { status: number; body: { features: Record<string, boolean>; browserProfiles: Array<{ id: string; name: string }>; error?: string } };
  };
  return { store, call, saved };
}

describe("a person's own Experimental settings (#1098)", () => {
  it("keeps the title model and an explicit reset across unrelated personal saves", () => {
    const { store } = setup();
    const choice = { instanceId: "demo", model: "mini" };
    store.setSummaryModel("scout", choice);
    store.setModeModels("scout", {});
    expect(store.get("scout").summaryModel).toEqual(choice);
    expect(store.get("lead").summaryModel).toBeUndefined();
    store.setSummaryModel("scout", null);
    expect(store.get("scout").summaryModel).toBeNull();
  });

  it("sets the person's own switches and browser profiles, with no installation right", async () => {
    const { call, saved } = setup();
    expect((await call("PATCH", { features: { skillAuthoring: true, dataWindow: false } })).body.features).toEqual({ skillAuthoring: true, dataWindow: false });
    // the shared server's switches are not the person's
    expect((await call("PATCH", { features: { browser: true } })).status).toBe(400);
    const created = await call("PATCH", { browserProfiles: [{ name: "Bank" }] });
    const id = created.body.browserProfiles[0]!.id;
    expect(id).toMatch(/^mine-[0-9a-f]{32}$/);
    // an id the person does not own is refused
    expect((await call("PATCH", { browserProfiles: [{ id: "mine-ffffffffffffffffffffffffffffffff", name: "X" }] })).status).toBe(409);
    expect((await call("PATCH", { browserProfiles: [] })).body.browserProfiles).toEqual([]);
    expect(saved.at(-1)).toEqual([id]);
    expect((await call("PATCH", { features: { skillAuthoring: null } })).body.features).toEqual({ dataWindow: false });
  });

  it("keeps Show tool calls as the person's own display choice (#1098, 2026-10-28)", async () => {
    const { call } = setup();
    expect((await call("PATCH", { features: { showToolCalls: true } })).body.features).toEqual({ showToolCalls: true });
    expect((await setup("sam").call("GET")).body.features).toEqual({});
  });

  it("keeps each person's profile storage apart, and answers 404 without a person", async () => {
    expect(personalProfilePartition("alex", "mine-a")).not.toBe(personalProfilePartition("sam", "mine-a"));
    expect((await setup(null).call("GET")).status).toBe(404);
  });

  it("keeps ignored approval keys out of general settings responses", async () => {
    const { store, call } = setup();
    store.setIgnoredApproval("alex", "thread:request", true);
    expect((await call("GET")).body).not.toHaveProperty("ignoredApprovals");
    expect((await call("PATCH", { features: { showToolCalls: true } })).body).not.toHaveProperty("ignoredApprovals");
    expect(store.get("alex").ignoredApprovals).toEqual(["thread:request"]);
  });

  it("stores learned routing for the person who turned it on", () => {
    const { store } = setup();
    expect(store.get("alex").learnedRouting).toBeUndefined();
    expect(store.setLearnedRouting("alex", true).learnedRouting).toBe(true);
    expect(store.get("sam").learnedRouting).toBeUndefined();
    expect(store.setLearnedRouting("alex", false).learnedRouting).toBeUndefined();
    expect(store.get("alex").learnedRouting).toBeUndefined();
  });
});

// The server reads the person with actorPrincipalId (server/index.ts), so the
// operator at the server's own computer saves their own switches, "My bots'
// files" included, as the row Settings shows them asks; a bot's shell on a
// shared server is nobody.
describe("the operator at the server's own computer", () => {
  it("saves their own switch from a loopback request", async () => {
    const dir = mkdtempSync(join(tmpdir(), "sagax-person-settings-"));
    dirs.push(dir);
    const store = new PersonSettingsStore(dir);
    const actorPrincipalId = createActorPrincipalId(() => ({ channelViewerId, localPrincipalId: () => "operator" }));
    const route = createPersonSettingsRoutes({ store, principal: (auth) => personSettingsPrincipal(actorPrincipalId(auth)) });
    const call = async (auth: RequestAuth, method: string, body?: unknown) => {
      let status = 0;
      await route({
        req: {} as never, res: { setHeader() {} } as never, path: PERSON_SETTINGS_PATH, method, auth,
        json: (_res: unknown, code: number) => { status = code; },
        readBody: async () => body,
      } as never);
      return status;
    };
    expect(await call({ kind: "loopback", scopes: ["admin", "client"] }, "PATCH", { features: { shareBotFiles: false } })).toBe(200);
    expect(store.get("operator").features).toEqual({ shareBotFiles: false });
    expect(await call({ kind: "loopback", scopes: ["client"], trust: "service" }, "PATCH", { features: { shareBotFiles: true } })).toBe(404);
    expect(store.get("operator").features).toEqual({ shareBotFiles: false });
  });
});
