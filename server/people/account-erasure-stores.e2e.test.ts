// What an account deletion removed stays removed when the stores are written
// again: by another member's ordinary change, by the next deletion, and by the
// pass over erased accounts at a start.
//
// Three members of a real organization server have something in every place
// of the inventory (server/testing/person-data-seed.ts, one seed per place,
// held to the inventory by server/people/account-erasure.guard.test.ts). Two
// are deleted one after the other, so every store that keeps its file in
// memory is written again after the first deletion. A store that removed a
// person from its file and not from its own copy puts them back there.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";

import type { FakeOidcUser } from "../testing/fake-oidc-provider.ts";
import { startOrgServer, type Auth, type OrgServer } from "../testing/org-server-harness.ts";
import { PERSON_SEEDS, type Probe, type SeedContext } from "../testing/person-data-seed.ts";
import { savedRoster } from "../testing/saved-roster.ts";

const ALICE: FakeOidcUser = { sub: "01J9STORESALICE0000000000A", name: "Alice", preferred_username: "alice", role: "admin", teams: [] };
const BOB: FakeOidcUser = { sub: "01J9STORESBOB00000000000B0", name: "Bobbin", preferred_username: "bobbin", role: "employee", teams: [] };
const CAROL: FakeOidcUser = { sub: "01J9STORESCAROL0000000000C", name: "Carol", preferred_username: "carol", role: "employee", teams: [] };

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
/** One file for everyone, written again by each turn: nobody's own. */
const SHARED = "shared-engine-keys";

interface Member { user: FakeOidcUser; auth: Auth; id: string; context: SeedContext; probes: Map<string, Probe> }

let server: OrgServer | undefined;
afterAll(async () => { await server?.close(); });

/** The provider says the account is gone. */
async function purge(org: OrgServer, user: FakeOidcUser): Promise<void> {
  const LOGOUT = "http://schemas.openid.net/event/backchannel-logout";
  const PURGED = "https://schemas.openid.net/secevent/risc/event-type/account-purged";
  const token = org.idp.logoutToken({ sub: user.sub, claims: (claims) => ({ ...claims, events: { [LOGOUT]: {}, [PURGED]: { subject: { format: "iss_sub", iss: org.idp.issuer, sub: user.sub } } } }) });
  const purged = await fetch(`${org.base}/api/auth/oidc/backchannel-logout`, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: `logout_token=${encodeURIComponent(token)}` });
  expect(purged.status, `${await purged.text()}\n${org.log().slice(-3000)}`).toBe(200);
}

const present = (member: Member) => [...member.probes].filter(([place, probe]) => place !== SHARED && probe()).map(([place]) => place).sort();

describe.skipIf(process.platform === "win32")("what an account deletion removed, when the stores are written again", () => {
  it("stays removed after another member's change, after the next deletion and after a start", async () => {
    const org = server = await startOrgServer({
      user: ALICE, directory: [ALICE, BOB, CAROL], prefix: "sagax-erasure-stores-", startMs: 120_000,
      env: { SAGAX_ORG_NAME: "Example", SAGAX_DISABLE_LIVE_MODEL_LISTS: "1" },
    });
    const dataDir = join(org.home, ".sagax");
    const ok = async (method: string, path: string, auth: Auth, body?: unknown) => {
      const answer = await org.api(method, path, auth, body);
      expect(answer.status, `${method} ${path}: ${JSON.stringify(answer.body)}\n${org.log().slice(-2000)}`).toBeLessThan(300);
      return answer.body;
    };
    const first = await org.signIn(ALICE);
    let directory: Array<{ principalId: string; login: string }> = [];
    for (const deadline = Date.now() + 30_000; directory.length < 3;) {
      directory = (await org.api("GET", "/api/org/directory", first)).body.people ?? [];
      if (Date.now() > deadline) throw new Error(`no directory:\n${org.log().slice(-3000)}`);
      await sleep(200);
    }
    const members: Member[] = [];
    for (const user of [ALICE, BOB, CAROL]) {
      const auth = user === ALICE ? first : await org.signIn(user);
      const id = directory.find((row) => row.login === user.preferred_username)!.principalId;
      const botId = (await ok("POST", "/api/bots", auth, { name: `Bot of ${user.name}` })).bot.id as string;
      // made through the API: their files hold more than a row
      await ok("POST", "/api/routines", auth, { name: `Digest of ${user.name}`, prompt: `Summarize for ${user.name}.`, botId, enabled: false, schedule: { type: "daily", time: "09:00", weekdays: [1] }, durationMinutes: 30 });
      await ok("POST", "/api/webhooks", auth, { name: `Hook of ${user.name}`, prompt: "Handle it", botId });
      const threadId = (JSON.parse(savedRoster(dataDir)) as Array<{ id: string; threadId: string }>).find((row) => row.id === botId)!.threadId;
      members.push({ user, auth, id, context: { dataDir, person: id, ownedBotId: botId, ownedThreadId: threadId, otherBotId: "" }, probes: new Map() });
    }
    const [alice, bob, carol] = members as [Member, Member, Member];
    // what each holds on a bot of someone else sits on a bot that stays
    alice.context.otherBotId = (await ok("POST", "/api/bots", alice.auth, { name: "Nova" })).bot.id as string;
    bob.context.otherBotId = carol.context.otherBotId = alice.context.ownedBotId;
    await sleep(1000);
    await org.kill("SIGTERM");

    const holds = (file: string, needle: string): Probe => () => existsSync(join(dataDir, file)) && readFileSync(join(dataDir, file), "utf8").includes(needle);
    for (const member of members) {
      for (const entry of PERSON_SEEDS) member.probes.set(entry.place, entry.seed(member.context));
      member.probes.set("routines", holds("routines.json", `Digest of ${member.user.name}`));
      member.probes.set("webhooks", holds("webhooks.json", `Hook of ${member.user.name}`));
    }
    await org.start();
    // the server booted on every one of them
    for (const member of members) expect([...member.probes.keys()].filter((place) => place !== SHARED && !present(member).includes(place))).toEqual([]);
    const alicesBefore = present(alice);

    /** What is on disk again of the members deleted so far, by member. */
    const back = (...deleted: Member[]) => Object.fromEntries(deleted.map((member) => [member.user.name, present(member)]));
    const seen: Record<string, unknown> = {};

    await purge(org, BOB);
    // an ordinary change of a member who stays, in the stores of saved approval rules
    await ok("POST", "/api/custom-rules", alice.auth, { when: "paying an invoice", behavior: "ask", botId: null, riskScope: [] });
    await ok("PUT", "/api/approval-rules/default", alice.auth, { mode: "ask" });
    await sleep(1000); // debounced writes
    seen["after another member's change"] = back(bob);

    // the next deletion writes every store of the inventory again
    await purge(org, CAROL);
    await sleep(1000);
    await org.kill("SIGTERM"); // and the flushes of a shutdown bring nothing back
    seen["after the next deletion"] = back(bob, carol);

    // a start goes over the erased accounts, one after the other; then a member who stays changes something again
    await org.start();
    await sleep(3000);
    await ok("POST", "/api/custom-rules", alice.auth, { when: "sending a contract", behavior: "ask", botId: null, riskScope: [] });
    await ok("PUT", "/api/approval-rules/default", alice.auth, { mode: "auto" });
    await sleep(1000);
    await org.kill("SIGTERM");
    seen["after a start"] = back(bob, carol);

    expect(seen, org.log().slice(-3000)).toEqual({
      "after another member's change": { Bobbin: [] },
      "after the next deletion": { Bobbin: [], Carol: [] },
      "after a start": { Bobbin: [], Carol: [] },
    });
    // the member who stays has everything, and what she saved since
    expect(present(alice)).toEqual(alicesBefore);
    const rules = readFileSync(join(dataDir, "custom-approval-rules.json"), "utf8");
    expect([rules.includes("paying an invoice"), rules.includes("sending a contract"), rules.includes(bob.id), rules.includes(carol.id)]).toEqual([true, true, false, false]);
    const approvals = JSON.parse(readFileSync(join(dataDir, "owner-approvals.json"), "utf8")) as { defaults: Record<string, string> };
    expect(approvals.defaults).toEqual({ [alice.id]: "auto" });
  }, 300_000);
});
