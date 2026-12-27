// What a confined turn installs, on the route itself and with the real cards: nothing is saved before the person's yes, and
// however the card ends without one (a refusal, a skip, its age) nothing is left and the name is free [D-20261222-017].
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ENGLISH_WORDS } from "../../shared/approval-describe.ts";
import { createConfinedWrites, type ConfinedRule } from "../approvals/confined-writes.ts";
import { expirePendingApprovalIfDue } from "../approvals/pending-approval-expiry.ts";
import { skipWaitingCard } from "../approvals/waiting-card-skip.ts";
import { addDisabledMcpServer } from "../mcp/mcp-registry.ts";
import { PersonConnectionsError } from "../people/person-connections.ts";
import { createInternalIntegrationsRoutes, type InternalIntegrationsDeps } from "./internal-integrations.ts";

const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });

function setup(organization: boolean, store: "key" | "unavailable" = "key") {
  const dir = mkdtempSync(join(tmpdir(), "confined-installs-"));
  dirs.push(dir);
  const file = join(dir, "confined-writes.json");
  const rows: any[] = [];
  const always = new Set<string>();
  const writes = createConfinedWrites({
    file, confined: () => true, bot: () => ({ id: "b", name: "Nimbus" }), words: () => ENGLISH_WORDS, notify: vi.fn(), journal: vi.fn(), key: () => store === "key" ? { kind: "key", key: Buffer.alloc(32, 3) } : { kind: "unavailable", reason: "locked" },
    always: (_from, rule: ConfinedRule) => ({ offered: rule, ...(always.has(JSON.stringify(rule.scope)) ? { kept: { id: "r" } } : {}) }),
    messages: () => rows, append: (threadId, message) => { const row = { id: `m${rows.length}`, threadId, at: Date.now(), ...message }; rows.push(row); return row; },
    patch: (_threadId, id, patch) => { Object.assign(rows.find((row) => row.id === id), patch); },
  });
  let shared: Record<string, any> = {};
  const own: Record<string, any> = {};
  const persistMcpServers = vi.fn((next: Record<string, unknown>) => { shared = next; });
  const copies = vi.fn();
  const commit = vi.fn();
  const route = createInternalIntegrationsRoutes({
    bot: () => ({ id: "b", name: "Nimbus", color: "blue" }), isPerspicax: () => organization, ownsThread: () => ({ group: false }), vaultPrincipalForThread: () => "ada", principalIsOrgAdmin: () => false, principalCan: () => true,
    sourceApprovalMode: () => "ask", closePersonalStdio: () => undefined, tryBeginMcpConfigUpdate: () => true, endMcpConfigUpdate: () => undefined, mcpServers: () => shared, persistMcpServers,
    addDisabledMcpServer, botAddMcpServer: (current: Record<string, unknown>, body: unknown, _bot: string, check?: true) => { if (!check) copies(); return addDisabledMcpServer(current, body); },
    sharedMcpPersonalRefusal: () => null, mcpPolicyRefusal: () => undefined, confinedWrites: writes, setPersonalMcpEnabled: (_person: string, name: string, enabled: boolean) => { own[name].enabled = enabled; },
    redeemMcpBody: (value: unknown) => ({ ok: true, value, commit }),
    addPersonalMcpServer: async (_person: string, input: any, _keep?: boolean, check?: true) => {
      if (own[input.name]) throw new PersonConnectionsError("You already have a server with that name.", "name_taken", 409);
      if (!check) own[input.name] = { ...input, enabled: true };
    },
  } as unknown as InternalIntegrationsDeps);
  const add = async (body: Record<string, unknown>, threadId = "mail") => {
    let sent: any;
    await route({ res: {}, path: "/api/internal/mcp-servers", method: "POST", json: (_res: unknown, status: number, answer: unknown) => { sent = { status, body: answer }; }, capability: { botId: "b", threadId, generation: "g" }, readBody: async () => body } as never);
    return sent;
  };
  return { add, rows, file, always, writes, copies, commit, saved: () => (organization ? own : shared) };
}
type Setup = ReturnType<typeof setup>;
const answer = (s: Setup, row: any, behavior: string) => s.writes.settle("mail", row.card.requestId, behavior);

/** Each way a card ends without a yes. */
const ENDS: Array<[string, (s: Setup, row: any) => unknown]> = [
  ["a refusal", (s, row) => answer(s, row, "deny")],
  ["a skip", (s, row) => skipWaitingCard({ messages: () => s.rows, patch: (_thread, _id, card) => { row.card = card; }, deliver: () => undefined }, "mail", row.card.requestId)],
  ["its age", (_s, row) => expirePendingApprovalIfDue({ open: () => [], daysFor: () => 7, now: () => Date.now() + 8 * 86_400_000, patch: (_thread, _id, card) => { row.card = card; }, note: () => undefined, release: () => undefined, journal: () => undefined }, { threadId: "mail", message: row })],
];
const KEY = "parcels-" + "k3y".repeat(5);
const REMOTE = { name: "parcels", type: "http", url: "https://parcels.example.test/mcp", headers: { "X-Parcels": KEY } };

describe.each([["this computer's list", false], ["the person's own servers, on an organization server", true]])("a server a confined turn adds to %s", (_where, organization) => {
  it.each(ENDS)("after %s nothing is left, and its name is free", async (_end, ends) => {
    const s = setup(organization);
    expect(await s.add(REMOTE)).toMatchObject({ status: 202, body: { code: "waits_for_person" } });
    expect(s.saved(), "nothing before the yes, not even switched off").toEqual({});
    await ends(s, s.rows[0]);
    expect(s.rows[0].card.answered ?? s.rows[0].card.expired).toBeTruthy();
    expect(s.saved()).toEqual({});
    s.writes.forgetClosed();
    expect(JSON.parse(readFileSync(s.file, "utf8")).rows, "nor what was asked").toEqual([]);
    expect(await s.add(REMOTE), "asked again: a new card").toMatchObject({ status: 202 });
    expect(s.rows).toHaveLength(2);
    expect(JSON.parse(readFileSync(s.file, "utf8")).rows).toHaveLength(1);
    expect(await answer(s, s.rows[1], "allow")).toMatchObject({ status: 200 });
    expect(Object.keys(s.saved())).toEqual(["parcels"]);
  });

  it("the yes saves it whole and switched on; its key was never in the clear while it waited", async () => {
    const s = setup(organization);
    await s.add(REMOTE);
    expect(s.commit, "a reference is spent with the request").toHaveBeenCalledTimes(1);
    expect(readFileSync(s.file, "utf8") + JSON.stringify(s.rows)).not.toContain(KEY);
    expect(JSON.parse(s.rows[0].card.toolInput)).toEqual({ name: "parcels", address: REMOTE.url, keys: ["X-Parcels"] });
    expect(s.copies).not.toHaveBeenCalled();
    expect(await answer(s, s.rows[0], "allow")).toMatchObject({ status: 200, body: { outcome: "allowed-once" } });
    expect(s.saved().parcels).toMatchObject({ url: REMOTE.url, enabled: true });
    expect(JSON.stringify(s.saved().parcels)).toContain(KEY);
  });

  it("a name taken meanwhile leaves the card open and says so; one taken before draws no card", async () => {
    const s = setup(organization);
    await s.add(REMOTE);
    await s.add({ ...REMOTE, url: "https://letters.example.test/mcp" });
    expect(await answer(s, s.rows[0], "allow")).toMatchObject({ status: 200 });
    expect(await answer(s, s.rows[1], "allow")).toMatchObject({ status: 409, body: { error: expect.stringContaining("already") } });
    expect(s.rows[1].card.answered).toBeUndefined();
    expect(await s.add(REMOTE)).toMatchObject({ status: 409 });
    expect(s.rows).toHaveLength(2);
  });

  it("an Always allow kept for that very server adds it at once, switched on; for another address it asks", async () => {
    const s = setup(organization);
    await s.add(REMOTE);
    s.always.add(JSON.stringify(s.rows[0].card.ownerRule.scope));
    await answer(s, s.rows[0], "deny");
    expect(await s.add(REMOTE, "mail-2")).toMatchObject({ status: 201, body: { enabled: true } });
    expect(s.rows).toHaveLength(1);
    // its name is free again: only what the rule was kept for tells them apart
    delete s.saved().parcels;
    for (const [what, other] of Object.entries({ name: { ...REMOTE, name: "letters" }, address: { ...REMOTE, url: "https://letters.example.test/mcp" }, key: { ...REMOTE, headers: { "X-Parcels": `${KEY}2` } }, "key's name": { ...REMOTE, headers: { "X-Letters": KEY } } })) expect(await s.add(other, "mail-3"), what).toMatchObject({ status: 202 });
    expect(await s.add(REMOTE, "mail-3"), "that very one").toMatchObject({ status: 201 });
  });

  const LOCAL = { name: "parcels", command: "npx" };
  it.each<[string, Record<string, unknown>, string]>([
    ["after an argument that names it", { ...LOCAL, args: ["-y", "parcels", "--api-key", KEY] }, "npx -y parcels --api-key ••••••"],
    ["in an argument that names it", { ...LOCAL, args: ["parcels", `--token=${KEY}`] }, "npx parcels --token=••••••"],
    ["in an argument that does not", { ...LOCAL, args: ["parcels", `${KEY}9f`] }, "npx parcels ••••••"],
    ["in the address, by its name", { name: "parcels", type: "http", url: `https://parcels.example.test/mcp?region=ca&api_key=${KEY}` }, "https://parcels.example.test/mcp?region=ca&api_key=••••••"],
    ["on the way of the address", { name: "parcels", type: "http", url: `https://parcels.example.test/s/${KEY}9f/mcp` }, "https://parcels.example.test/s/••••••/mcp"],
  ])("a key %s is sealed as any other, masked on the card, and whole once allowed", async (_where, body, shown) => {
    const s = setup(organization);
    expect(await s.add(body)).toMatchObject({ status: 202 });
    expect(readFileSync(s.file, "utf8") + JSON.stringify(s.rows)).not.toContain(KEY);
    expect(JSON.parse(s.rows[0].card.toolInput).address).toBe(shown);
    expect(s.rows[0].card.subtitle).toContain(shown);
    expect(await s.add(JSON.parse(JSON.stringify(body).replace(KEY, KEY.replace("k3y", "k4y")))), "another key is another request").toMatchObject({ status: 202 });
    expect(s.rows).toHaveLength(2);
    expect(await answer(s, s.rows[0], "allow")).toMatchObject({ status: 200 });
    expect(JSON.stringify(s.saved().parcels)).toContain(KEY);
  });

  it("without a credential store, one that holds no key still waits and is added; one that does is refused", async () => {
    const s = setup(organization, "unavailable");
    expect(await s.add({ ...LOCAL, args: ["-y", "parcels@1.2.3", "--region", "ca", "/Users/ada/parcels-2026/run.js"] })).toMatchObject({ status: 202 });
    expect(await s.add({ ...LOCAL, name: "letters", args: ["--api-key", KEY] })).toMatchObject({ status: 503 });
    expect(await answer(s, s.rows[0], "allow")).toMatchObject({ status: 200 });
    expect(JSON.stringify(s.saved().parcels)).toContain("/Users/ada/parcels-2026/run.js");
  });
});
