// #9540: the ownerSub of the bot mail read route in the moved zone
// (server/mail/inbound-area.ts). A non-session caller (the loopback, a solo
// server's local mode) is read through the leaf host: the bare
// localPrincipalId() of index.ts is not in this module and threw, a 500 on the
// read route. The route test with its own deps never reaches that line.
import { expect, it } from "vitest";

import { createMailInboundArea } from "./inbound-area.ts";

const BOT = { id: "bot_abc", name: "Ember" };
const OWNER = { sub: "u_123", principalId: "ana@example.com" };
const posted: string[] = [];

/** The factory's host bag: the leaf host of index.ts, with localPrincipalId. */
function areaHost(local: string) {
  return {
    ROUTES: [] as Array<(request: Record<string, unknown>) => Promise<unknown>>,
    IDENTITY: { kind: "perspicax" },
    // The relay answers the change; the owner_sub it receives is the proof the
    // ownerSub check passed for this caller.
    perspicaxDirectory: {
      linkPostJson: async (_path: string, body: { owner_sub: string; local_part: string }) => {
        posted.push(body.owner_sub);
        return { ok: true, body: { bot_id: BOT.id, address: `${body.local_part}@bots.example.org`, enabled: false } };
      },
    },
    localPrincipalId: () => local,
    store: { bots: [BOT], bot: (id: string) => (id === BOT.id ? BOT : null) },
    botMailOwner: () => OWNER,
    appendAdminAction: () => undefined,
    orgAuditActor: () => ({ kind: "person", principalId: local }),
    webhooks: { list: () => [] },
  };
}

async function serve(host: ReturnType<typeof areaHost>, auth: Record<string, unknown>) {
  posted.length = 0;
  createMailInboundArea(() => host);
  let answer: { status: number; body: unknown } | null = null;
  await host.ROUTES[0]!({
    req: {},
    res: { setHeader: () => undefined },
    path: `/api/bots/${BOT.id}/inbound-mail`,
    method: "PUT",
    auth,
    json: (_res: unknown, status: number, body: unknown) => { answer = { status, body }; },
    readBody: async () => ({ localPart: "factures" }),
  });
  return answer!;
}

it("a non-session caller is checked against the local principal, through the host", async () => {
  expect(await serve(areaHost("ana@example.com"), { kind: "loopback", scopes: ["admin"] })).toMatchObject({ status: 200, body: { canChange: true } });
  expect(posted).toEqual([OWNER.sub]);
});

it("a non-session caller who is not the local principal gets not_owner", async () => {
  expect(await serve(areaHost("bo@example.com"), { kind: "loopback", scopes: ["admin"] })).toMatchObject({ status: 403, body: { error: "not_owner" } });
  expect(posted).toEqual([]);
});
