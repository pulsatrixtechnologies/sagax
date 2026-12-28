// #11180: a department plan through the server's own wiring, on a solo server:
// recorded, listed for clients that were closed, and undone only while the
// departments are unchanged.
import { expect, it } from "vitest";
import { launchVerificationServer } from "../scripts/control-omb.ts";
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
    const minted = await call("POST", "/api/testing/internal-capability", { botId: chief.id, threadId: chief.threadId, kind: "agents" }, { "x-openmausbot-test-capability": KEY });
    expect(minted.status, JSON.stringify(minted.body)).toBe(201);
    const propose = (plan: object) => call("POST", "/api/internal/team-setup-requests", { plan: { reason: "Tidy up", operations: [], ...plan } }, { authorization: `Bearer ${minted.body.token}` });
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
