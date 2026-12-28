// #11180: a department plan through the server's own wiring, on a solo server:
// recorded, listed for clients that were closed, and undone only while the
// departments are unchanged.
import { existsSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { launchVerificationServer } from "../scripts/control-omb.ts";
import { mintInternalCapability } from "./testing/internal-capability.ts";
import en from "../src/locales/en.json" with { type: "json" };

const KEY = "team-departments-fixture-capability";

it("lists applied plans, and refuses an undo once departments were changed by hand", async () => {
  const fixture = await launchVerificationServer({ SAGAX_TEST_INTERNAL_CAPABILITY_KEY: KEY });
  const call = async (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) => {
    const response = await fetch(fixture.info.url + path, {
      method, headers: { origin: fixture.info.url, "content-type": "application/json", ...headers },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    return { status: response.status, body: await response.json() as any };
  };
  try {
    const created = await call("POST", "/api/bots", { name: "Clive", section: "Work" });
    const chief = created.body.bot;
    await call("PATCH", `/api/bots/${chief.id}`, { chiefOfStaff: true });
    await call("PATCH", `/api/bots/${chief.id}`, { approvalMode: "ask" });
    for (const name of ["Design", "Ops"]) expect((await call("POST", "/api/sidebar-sections", { name })).status).toBe(200);
    const token = await mintInternalCapability(fixture.info.url, KEY, { botId: chief.id, threadId: chief.threadId, kind: "agents" });
    const propose = (plan: object) => call("POST", "/api/internal/team-setup-requests", { plan: { reason: "Tidy up", operations: [], ...plan } }, { authorization: `Bearer ${token}` });
    const approve = async (requestId: string) => {
      await call("POST", `/api/bots/${chief.id}/respond`, { threadId: chief.threadId, requestId, behavior: "allow" });
      const { messages } = (await call("GET", `/api/threads/${chief.threadId}/messages?limit=100`)).body;
      return messages.find((message: any) => message.card?.requestId === requestId).card;
    };
    const list = async () => (await call("GET", "/api/bots")).body;
    const apply = async (from: string, to: string) => {
      const proposed = await propose({ renameTeams: [{ from, to }] });
      expect(proposed.status, JSON.stringify(proposed.body)).toBe(201);
      expect((await approve(proposed.body.requestId)).answered).toBe("allow");
      return (await list()).departmentPlans.at(-1);
    };
    const refused = async () => {
      const undo = await propose({ undoDepartments: true });
      expect(undo.status).toBe(409);
      expect(undo.body.error).toBe(en["approval.departments.noUndo"]);
    };
    const report = (at: number, edited: boolean) => call("PUT", "/api/sidebar-sections?layout=1", { at, device: "laptop", edited });

    // An open client gets the plan live.
    const stop = new AbortController();
    const events = await fetch(fixture.info.url + "/api/events", { headers: { origin: fixture.info.url }, signal: stop.signal });
    const live = (async () => {
      let text = "";
      for await (const chunk of events.body!.pipeThrough(new TextDecoderStream())) {
        text += chunk;
        if (/"kind":"sections".*"departmentPlans":\[\{.*"to":"Studio"/.test(text)) return true;
      }
      return false;
    })();
    const first = await apply("Work", "Studio");
    expect(await live).toBe(true);
    stop.abort();
    expect(first).toMatchObject({ plan: { renameTeams: [{ from: "Work", to: "Studio" }] } });
    expect(first.sections).toContain("Studio");

    // Nested or reordered by hand on a device: refused, then possible again once put back.
    expect((await report(first.at, true)).status).toBe(200);
    await refused();
    await report(first.at, false);

    // The same while the undo card waits: it closes, says why, and nothing moves.
    const waiting = await propose({ undoDepartments: true });
    expect(waiting.status, JSON.stringify(waiting.body)).toBe(201);
    await report(first.at, true);
    expect(await approve(waiting.body.requestId)).toMatchObject({ expired: true, heldCode: "approval.departments.changed", held: en["approval.departments.changed"] });
    expect((await list()).sections).toContain("Studio");
    await report(first.at, false);

    // A department created, or renamed, by hand.
    await call("POST", "/api/sidebar-sections", { name: "Mine" });
    await refused();
    expect((await list()).sections).toContain("Mine");
    await call("DELETE", "/api/sidebar-sections?section=Mine");
    expect((await call("PATCH", "/api/sidebar-sections?section=Ops", { name: "Operations" })).status).toBe(200);
    await refused();
    expect((await list()).sections).toContain("Operations");
    await call("PATCH", "/api/sidebar-sections?section=Operations", { name: "Ops" });

    const undo = await propose({ undoDepartments: true });
    expect(undo.status, JSON.stringify(undo.body)).toBe(201);
    expect((await approve(undo.body.requestId)).answered).toBe("allow");
    const after = await list();
    expect(after.sections).toContain("Work");
    expect(after.departmentPlans.map((entry: any) => Boolean(entry.plan.undoDepartments))).toEqual([false, true]);
  } finally {
    await fixture.close();
  }
}, 120_000);

it("applies a plan that renames the proposing bot's own department during its turn, and waits for another working bot", async () => {
  // Every turn stays at work until it is stopped.
  const fixture = await launchVerificationServer({ ...process.env, FAKE_CLAUDE_MODE: "hang", SAGAX_TEST_INTERNAL_CAPABILITY_KEY: KEY });
  const { url, dataDir } = fixture.info;
  const call = async (method: string, path: string, body?: unknown, token?: string) => {
    const response = await fetch(url + path, {
      method, headers: { origin: url, "content-type": "application/json", ...(token && { authorization: `Bearer ${token}` }) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const result = await response.json() as any;
    expect(response.ok, `${method} ${path}: ${JSON.stringify(result)}`).toBe(true);
    return result;
  };
  const dump = join(dataDir, "fake-claude-dump.json");
  const bot = async (id: string) => (await call("GET", "/api/bots?messages=0")).bots.find((row: any) => row.id === id);
  const startTurn = async (target: { id: string; threadId: string }, text: string): Promise<string> => {
    rmSync(dump, { force: true });
    await call("POST", `/api/bots/${target.id}/messages`, { threadId: target.threadId, text });
    let token = "";
    await expect.poll(() => {
      if (!existsSync(dump)) return "";
      try { token = JSON.parse(readFileSync(dump, "utf8")).mcpConfig.mcpServers.agents.env.SAGAX_COMMS_TOKEN; } catch { /* being written */ }
      return token;
    }, { timeout: 20_000 }).not.toBe("");
    expect((await bot(target.id)).busy).toBe(true);
    return token;
  };
  const stopTurn = async (target: { id: string; threadId: string }) => {
    await call("POST", `/api/bots/${target.id}/interrupt`, { threadId: target.threadId });
    await expect.poll(async () => (await bot(target.id)).busy ?? false, { timeout: 15_000 }).toBe(false);
  };
  const setMode = async (target: { id: string; threadId: string }, approvalMode: string) => {
    await call("PATCH", `/api/bots/${target.id}`, { approvalMode });
    await call("PATCH", `/api/bots/${target.id}/tasks/${target.threadId}`, { approvalMode });
  };
  const propose = (token: string, plan: object) =>
    call("POST", "/api/internal/team-setup-requests", { plan: { reason: "Tidy up", operations: [], ...plan } }, token);
  const cardOf = async (threadId: string, requestId: string) => (await call("GET", `/api/threads/${threadId}/messages?limit=100`))
    .messages.find((message: any) => (message.card?.teamSetupRequest?.requestId ?? message.card?.requestId) === requestId).card;
  try {
    const chief = (await call("POST", "/api/bots", { name: "Clive", section: "Work" })).bot;
    const ada = (await call("POST", "/api/bots", { name: "Ada", section: "Work" })).bot;
    await call("PATCH", `/api/bots/${chief.id}`, { chiefOfStaff: true });
    for (const name of ["Empty", "Design"]) await call("POST", "/api/sidebar-sections", { name });

    // Automatic approval: the whole plan applies in the turn that asked for it.
    await setMode(chief, "auto");
    let token = await startTurn(chief, "Tidy up my departments");
    const automatic = await propose(token, { renameTeams: [{ from: "Work", to: "Studio" }], deleteEmptyTeams: ["Empty"], sectionOrder: ["Design", "Studio"] });
    expect(automatic, JSON.stringify(automatic)).toMatchObject({ state: "applied" });
    expect((await call("GET", "/api/bots?messages=0")).sections).toEqual(["Design", "Studio"]);
    expect(await bot(chief.id)).toMatchObject({ section: "Studio", busy: true });
    await stopTurn(chief);

    // Always allow: kept on one card, the next plan applies in its own turn.
    await setMode(chief, "ask");
    // A local browser answers a setup card only while every bot is idle.
    token = await mintInternalCapability(url, KEY, { botId: chief.id, threadId: chief.threadId, kind: "agents" });
    const asked = await propose(token, { renameTeams: [{ from: "Studio", to: "Atelier" }] });
    expect(asked.state).toBe("pending");
    await call("POST", `/api/bots/${chief.id}/respond`, { threadId: chief.threadId, requestId: asked.requestId, behavior: "allow", rule: "allow" });
    expect(await cardOf(chief.threadId, asked.requestId)).toMatchObject({ answered: "allow" });
    if ((await bot(chief.id)).busy) await stopTurn(chief);
    token = await startTurn(chief, "Put it back");
    const kept = await propose(token, { undoDepartments: true });
    expect(kept, JSON.stringify(kept)).toMatchObject({ state: "applied" });
    expect(await cardOf(chief.threadId, kept.requestId)).toMatchObject({ answered: "allow", ruleSaved: { behavior: "allow" } });
    expect((await bot(chief.id)).section).toBe("Studio");
    await stopTurn(chief);

    // Another bot at work in the department still holds the rename.
    await startTurn(ada, "Write the report");
    token = await startTurn(chief, "Rename it again");
    const held = await propose(token, { renameTeams: [{ from: "Studio", to: "Workshop" }] });
    expect(held.state).not.toBe("applied");
    expect(await cardOf(chief.threadId, held.requestId)).toMatchObject({ expired: true, held: en["approval.departments.busy"], heldCode: "approval.departments.busy" });
    expect((await call("GET", "/api/bots?messages=0")).sections).toEqual(["Design", "Studio"]);
    // Once it is done, the same plan goes through.
    await stopTurn(ada);
    expect(await propose(token, { renameTeams: [{ from: "Studio", to: "Workshop" }] })).toMatchObject({ state: "applied" });
    expect((await bot(ada.id)).section).toBe("Workshop");
  } finally {
    await fixture.close();
  }
}, 120_000);
