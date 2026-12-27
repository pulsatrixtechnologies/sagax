import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { expect, it, vi } from "vitest";
import { isOwnerOnlyProtected } from "./owner-only-acl.ts";
import { createBotOfflineBriefRoutes } from "./routes/bot-offline-brief.ts";
import type { RouteContext } from "./routes/table.ts";
import type { BotRecord } from "./store.ts";
import { writeMemoryFile } from "./workspace/workspace.ts";
import { BotCapabilityStore } from "./bots/bot-capability-store.ts";
import { ServerResponse, IncomingMessage } from "node:http";
import { Socket } from "node:net";
import { readStoredOfflineBrief } from "./bots/offline-brief.ts";
import { readOfflineBrief, offlineBriefPath } from "./offline-brief.ts";
import { offlineBriefPrompt } from "./index-leaves/startOfflineBriefTurn.ts";
import * as personal from "./offline-brief.ts";

it("keeps the latest authorized organization facts in Personal after disconnect", async () => {
  const root = mkdtempSync(join(tmpdir(), "brief-sync-"));
  const id = "shared-" + process.pid;
  const bots = [
    { id, name: "Survey", soul: "Short replies sk-test-abcdef0123456789", ownerUserId: "first",
      grants: [{ target: "user:second", level: "edit" }], modelSelection: { instanceId: "engine", model: "family/model" } },
    { id: "private", name: "Private", ownerUserId: "first", soul: "private notes" },
  ] as unknown as BotRecord[];
  const skills = new BotCapabilityStore(root);
  skills.setAssignedSkills(id, ["maps"]);
  let connected = true;
  const route = createBotOfflineBriefRoutes({
    store: { bots, bot: (key) => bots.find(bot => bot.id === key) ?? null, onChange: () => () => {} },
    viewer: () => ({ principalId: "second", orgAdmin: false, teams: [], disabled: false }),
    facts: bot => ({ ownerPrincipalId: String(bot.ownerUserId), grants: bot.grants ?? [] }),
    mayEdit: () => true,
    skills: key => skills.assignedSkills(key),
  });
  const request = async (path: string) => {
    if (!connected) throw new Error("offline");
    const url = new URL(path, "https://example.test");
    let result: unknown;
    await route({ res: new ServerResponse(new IncomingMessage(new Socket())), method: "GET", url, path: url.pathname, auth: {}, json: (_res: unknown, status: number, body: unknown) => {
      if (status !== 200) throw new Error(String(status));
      result = body;
    } } as unknown as RouteContext);
    return result;
  };
  try {
    const sync = personal.createOfflineBriefSync(root, "https://example.test", request);
    await expect(request("/api/bots/private/offline-brief")).rejects.toThrow("403");
    await sync();
    const first = readOfflineBrief(root, id)!;
    const memoryChange = sync(true);
    writeMemoryFile(id, "New survey");
    await memoryChange;
    await sync();
    expect(readOfflineBrief(root, id)?.memoryLines.join(" ")).toContain("New survey");
    const skillChange = sync(true);
    skills.setAssignedSkills(id, ["charts"]);
    await skillChange;
    await sync();
    connected = false;
    await expect(sync()).rejects.toThrow("offline");
    const last = readOfflineBrief(root, id)!;
    const stored = readStoredOfflineBrief(id)!;
    expect(last).toMatchObject({ updatedAt: stored.savedAt, hash: stored.hash, model: "family/model", skillNames: ["charts"] });
    expect(last.hash).not.toBe(first.hash);
    expect(offlineBriefPrompt(last)).toContain("New survey");
    expect(offlineBriefPrompt(last)).not.toMatch(/abcdef|private notes/);
    expect(readOfflineBrief(root, "private")).toBeNull();
    expect(isOwnerOnlyProtected(offlineBriefPath(root, id)!)).toBe(true);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

/** The route and a signed-in viewer over one shared bot, with the requests
 * the sync made recorded in order. */
function routeHarness(bots: BotRecord[]) {
  const route = createBotOfflineBriefRoutes({
    store: { bots, bot: (key) => bots.find(bot => bot.id === key) ?? null, onChange: () => () => {} },
    viewer: () => ({ principalId: "second", orgAdmin: false, teams: [], disabled: false }),
    facts: bot => ({ ownerPrincipalId: String(bot.ownerUserId), grants: bot.grants ?? [] }),
    mayEdit: () => true,
  });
  const seen: string[] = [];
  const request = async (path: string) => {
    seen.push(path);
    const url = new URL(path, "https://example.test");
    let result: unknown;
    await route({ res: new ServerResponse(new IncomingMessage(new Socket())), method: "GET", url, path: url.pathname, auth: {}, json: (_res: unknown, status: number, body: unknown) => {
      if (status !== 200) throw new Error(String(status));
      result = body;
    } } as unknown as RouteContext);
    return result;
  };
  return { request, seen };
}

it("waits on the sync that repeats the cursor, and answers the empty-cursor sync at once", async () => {
  const root = mkdtempSync(join(tmpdir(), "brief-poll-"));
  const id = "poll-" + process.pid;
  const { request, seen } = routeHarness([
    { id, name: "Survey", soul: "Short replies", ownerUserId: "first", grants: [{ target: "user:second", level: "edit" }] },
  ] as unknown as BotRecord[]);
  try {
    const sync = personal.createOfflineBriefSync(root, "https://example.test", request);
    await sync();
    const waiting = sync(true);
    let settled = false;
    void waiting.then(() => { settled = true; });
    await delay(50);
    expect(settled).toBe(false); // A repeated cursor waits on the watch; it never answers at once.
    expect(new URL(seen[1]!, "https://example.test").searchParams.get("offlineBriefs")).not.toBe("");
    expect(await Promise.race([sync(), delay(2_000, "hung")])).not.toBe("hung");
    writeMemoryFile(id, "New survey");
    await waiting; // The change wakes the long-poll, and only it ends the wait.
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

it("answers 403 at the handler when a signed-in viewer lacks bot.use, with no pre-dispatch gate", async () => {
  const id = "gated-" + process.pid;
  // The viewer ("third") is not the owner and holds no grant: they hold no level on the bot.
  const bots = [
    { id, name: "Survey", soul: "Short replies", ownerUserId: "first", grants: [{ target: "user:other", level: "use" }] },
  ] as unknown as BotRecord[];
  const route = createBotOfflineBriefRoutes({
    store: { bots, bot: (key) => bots.find(bot => bot.id === key) ?? null, onChange: () => () => {} },
    viewer: () => ({ principalId: "third", orgAdmin: false, teams: [], disabled: false }),
    facts: bot => ({ ownerPrincipalId: String(bot.ownerUserId), grants: bot.grants ?? [] }),
    mayEdit: () => true,
  });
  // The pre-dispatch visibility gate (server/request-pipeline/authenticate.ts) never runs
  // here: this drives the route handler directly, so the handler's own allowed(bot) check is
  // the only thing standing between the viewer and the brief. It is defense in depth, and it
  // holds on its own: a viewer who can see the bot (no owner) yet lacks use is refused.
  const url = new URL(`/api/bots/${id}/offline-brief`, "https://example.test");
  let status = 0;
  let body: unknown;
  await route({ res: new ServerResponse(new IncomingMessage(new Socket())), method: "GET", url, path: url.pathname, auth: {},
    json: (_res: unknown, code: number, payload: unknown) => { status = code; body = payload; } } as unknown as RouteContext);
  expect(status).toBe(403);
  expect(body).toMatchObject({ error: "Bot access required." });
});

it("picks the switched-to account's cache before the server answers (#9088)", async () => {
  const root = mkdtempSync(join(tmpdir(), "brief-switch-"));
  const id = "switch-" + process.pid;
  const answer = (person: string, soul: string) => async (path: string) => {
    if (path.startsWith("/api/bots?")) return { person, cursor: "c", entries: [{ id, name: "Survey", revision: "r1" }] };
    const brief = { soul, rules: "", memory: "", skills: [], model: null };
    return { person, botId: id, savedAt: 42, hash: createHash("sha256").update(JSON.stringify(brief)).digest("hex"), brief };
  };
  const syncFor = (origin: string, person: string, soul: string) =>
    personal.createOfflineBriefSync(root, origin, answer(person, soul));
  try {
    const a = "https://a.example.test";
    const b = "https://b.example.test";
    await syncFor(a, "one", "one facts")();
    await syncFor(b, "two", "two facts")();
    await syncFor(a, "one", "one facts")();
    expect(readOfflineBrief(root, id)?.soul).toBe("one facts");
    // Back to B while its server is down: the cache must be B's, never A's.
    const down = personal.createOfflineBriefSync(root, b, async () => { throw new Error("offline"); });
    await expect(down()).rejects.toThrow("offline");
    expect(readOfflineBrief(root, id)?.soul).toBe("two facts");
    expect(personal.listOfflineBriefs(root).map(row => row.soul)).toEqual(["two facts"]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

it("rejects the sync when the route answers a brief that fails the hash or the botId check", async () => {
  const root = mkdtempSync(join(tmpdir(), "brief-bad-"));
  const manifest = { person: "second", cursor: "c1", entries: [{ id: "survey", name: "Survey", revision: "r1" }] };
  const brief = { soul: "Short replies", rules: "", memory: "", skills: [], model: null };
  const good = { person: "second", botId: "survey", savedAt: 42, hash: createHash("sha256").update(JSON.stringify(brief)).digest("hex"), brief };
  try {
    for (const bad of [{ ...good, hash: "0".repeat(64) }, { ...good, botId: "other" }]) {
      const sync = personal.createOfflineBriefSync(root, "https://example.test",
        async (path) => (path.startsWith("/api/bots?") ? manifest : bad));
      await expect(sync()).rejects.toThrow("Brief sync incomplete");
      expect(readOfflineBrief(root, "survey")).toBeNull();
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

it("accepts server-sized texts and reports an invalid revision only once", async () => {
  const root = mkdtempSync(join(tmpdir(), "brief-size-"));
  const warning = vi.spyOn(console, "warn").mockImplementation(() => {});
  let size = 24_001;
  let downloads = 0;
  const sync = personal.createOfflineBriefSync(root, "https://example.test", async path => {
    if (path.startsWith("/api/bots?")) return {
      person: "one", cursor: String(size), entries: [{ id: "survey", name: "Survey", revision: String(size) }],
    };
    downloads++;
    const brief = { soul: "s".repeat(size), rules: "r".repeat(30_000), memory: "m".repeat(800), skills: [], model: null };
    return { person: "one", botId: "survey", savedAt: 42, hash: createHash("sha256").update(JSON.stringify(brief)).digest("hex"), brief };
  });
  try {
    await expect(sync()).rejects.toThrow("Brief sync incomplete");
    await sync(true);
    expect(downloads).toBe(1);
    expect(warning).toHaveBeenCalledTimes(1);
    size = 24_000;
    await sync();
    expect(readOfflineBrief(root, "survey")).toMatchObject({
      soul: "s".repeat(size), rules: "r".repeat(30_000), memoryLines: ["m".repeat(800)],
    });
  } finally {
    warning.mockRestore();
    rmSync(root, { recursive: true, force: true });
  }
});

it("prunes revoked briefs even after restarting the sync", async () => {
  const root = mkdtempSync(join(tmpdir(), "brief-revoke-"));
  const id = "revoke-" + process.pid;
  const bots = [{ id, name: "Survey", soul: "Survey", ownerUserId: "first",
    grants: [{ target: "user:second", level: "edit" }] }] as unknown as BotRecord[];
  const { request } = routeHarness(bots);
  const start = () => personal.createOfflineBriefSync(root, "https://example.test", request);
  try {
    await start()();
    expect(readOfflineBrief(root, id)).toBeTruthy();
    bots[0]!.grants = [];
    await start()();
    expect(readOfflineBrief(root, id)).toBeNull();
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

it("gives no manifest entry and no brief to an edit grant holder who is refused the memory read", async () => {
  const id = "memory-gate-" + process.pid;
  const bots = [
    { id, name: "Survey", soul: "Short replies", ownerUserId: "first", grants: [{ target: "user:second", level: "edit" }] },
  ] as unknown as BotRecord[];
  const asked: string[] = [];
  let mayRead = false;
  const route = createBotOfflineBriefRoutes({
    store: { bots, bot: (key) => bots.find(bot => bot.id === key) ?? null, onChange: () => () => {} },
    viewer: () => ({ principalId: "second", orgAdmin: false, teams: [], disabled: false }),
    facts: bot => ({ ownerPrincipalId: String(bot.ownerUserId), grants: bot.grants ?? [] }),
    // The memory routes' own rule: an edit grant alone does not open the memory.
    mayEdit: (_auth, botId) => { asked.push(botId); return mayRead; },
  });
  const get = async (path: string) => {
    const url = new URL(path, "https://example.test");
    let answer = { status: 0, body: undefined as unknown };
    await route({ res: new ServerResponse(new IncomingMessage(new Socket())), method: "GET", url, path: url.pathname, auth: {},
      json: (_res: unknown, status: number, body: unknown) => { answer = { status, body }; } } as unknown as RouteContext);
    return answer;
  };
  const listed = await get("/api/bots?offlineBriefs=");
  expect(listed.status).toBe(200);
  expect(listed.body).toMatchObject({ person: "second", entries: [] });
  const refused = await get(`/api/bots/${id}/offline-brief`);
  expect(refused.status).toBe(403);
  expect(JSON.stringify(refused.body)).not.toContain("Short replies");
  expect(asked).toEqual([id, id]);
  // The same person, once the memory read is theirs, gets both.
  mayRead = true;
  expect((await get("/api/bots?offlineBriefs=")).body).toMatchObject({ entries: [{ id }] });
  expect((await get(`/api/bots/${id}/offline-brief`)).status).toBe(200);
});

/** A manifest and brief answers for one person, as the organization server sends them. */
function answers(person: () => string, revisions: () => Record<string, string>, brief?: (id: string) => unknown) {
  return async (path: string) => {
    if (path.startsWith("/api/bots?")) {
      const entries = Object.entries(revisions()).map(([id, revision]) => ({ id, name: id, revision }));
      return { person: person(), cursor: JSON.stringify(entries), entries };
    }
    const id = decodeURIComponent(path.split("/")[3]!);
    return brief?.(id) ?? briefRow(person(), id, `${person()} facts`);
  };
}

function briefRow(person: string, botId: string, soul: string) {
  const brief = { soul, rules: "", memory: "", skills: [], model: null };
  return { person, botId, savedAt: 42, hash: createHash("sha256").update(JSON.stringify(brief)).digest("hex"), brief };
}

it("erases the previous person's folder when the manifest names another person", async () => {
  const root = mkdtempSync(join(tmpdir(), "brief-person-"));
  const origin = "https://example.test";
  let person = "one";
  try {
    const sync = personal.createOfflineBriefSync(root, origin, answers(() => person, () => ({ survey: "r1" })));
    await sync();
    const folder = dirname(offlineBriefPath(root, "survey")!);
    expect(readOfflineBrief(root, "survey")?.soul).toBe("one facts");
    person = "two";
    await sync();
    expect(existsSync(folder)).toBe(false);
    expect(dirname(offlineBriefPath(root, "survey")!)).not.toBe(folder);
    expect(personal.listOfflineBriefs(root).map(row => row.soul)).toEqual(["two facts"]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

it("removes only the refused bot's file when its brief answers access denied", async () => {
  const root = mkdtempSync(join(tmpdir(), "brief-denied-"));
  const revisions = { survey: "r1", notes: "r1" };
  let denied = false;
  try {
    const sync = personal.createOfflineBriefSync(root, "https://example.test", answers(() => "one", () => revisions, (id) => {
      if (denied && id === "survey") throw new personal.BriefAccessDenied();
      return undefined;
    }));
    await sync();
    expect(personal.listOfflineBriefs(root).map(row => row.botId).sort()).toEqual(["notes", "survey"]);
    denied = true;
    revisions.survey = "r2";
    await expect(sync()).rejects.toThrow("Brief sync incomplete");
    expect(existsSync(offlineBriefPath(root, "survey")!)).toBe(false);
    expect(personal.listOfflineBriefs(root).map(row => row.botId)).toEqual(["notes"]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

it("stores nothing and erases the folder when a brief names another person than the manifest", async () => {
  const root = mkdtempSync(join(tmpdir(), "brief-mismatch-"));
  const revisions = { survey: "r1", notes: "r1" };
  let other = false;
  try {
    const sync = personal.createOfflineBriefSync(root, "https://example.test", answers(() => "one", () => revisions,
      id => (other ? briefRow("two", id, "two facts") : undefined)));
    await sync();
    const folder = dirname(offlineBriefPath(root, "survey")!);
    expect(personal.listOfflineBriefs(root)).toHaveLength(2);
    other = true;
    revisions.survey = "r2";
    await sync();
    expect(existsSync(folder)).toBe(false);
    expect(personal.listOfflineBriefs(root)).toEqual([]);
    expect(readOfflineBrief(root, "survey")).toBeNull();
    expect(readOfflineBrief(root, "notes")).toBeNull();
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
