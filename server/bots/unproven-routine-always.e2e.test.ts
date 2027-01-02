// "Always" on the card of a routine that a text proposed, through real servers: the same routine asked the same way from
// the same number goes through with no new card, and any other request still asks (D-20261222-102).
import { expect, it } from "vitest";

import { createSmsReplyAfter } from "../index-leaves/smsReplyAfter.ts";
import { routineWithoutSecretsLine } from "../routines/routine-origin.ts";
import { KEEPS_SECRETS_LINE, KEEPS_SECRETS_LINE_FR } from "../routines/routine-card-text.ts";
import { lineWriters } from "../testing/line-writers.ts";

const NIGHTLY = { type: "cron", expression: "15 3 * * *", timeZone: "America/Toronto" };
const unix = it.skipIf(process.platform === "win32");

unix.each(["organization", "personal"] as const)("on a server of kind %s, always on the card of a routine a text proposed answers that same request, and no other", async (kind) => {
  const h = await lineWriters(kind);
  const { main, turn, text, ok, open, answer, rows } = h;
  const named = async (name: string) => ((await ok("GET", "/api/routines")).routines as any[]).filter((row) => row.name === name);
  /** A text, and the routine its turn proposes: what the tool is told, and the cards that wait after it. */
  const proposes = async (routine: Record<string, unknown>) => {
    const from = await turn("a text", text("Set up my nights."));
    const known = new Set((await open(from.threadId)).map((row) => row.card.requestId));
    const asked = await from.tool("propose_routine", "routine-requests", { fromBotId: main.id, fromThreadId: from.threadId, action: "create", routine });
    expect(asked.status, JSON.stringify(asked.body)).toBeLessThan(300);
    const cards = (await open(from.threadId)).filter((row) => !known.has(row.card.requestId)).map((row) => row.card);
    return { from, asked: asked.body, cards };
  };
  /** She deletes it in the app: the same routine can be asked again. */
  const deletes = async (name: string) => { for (const { id } of await named(name)) await ok("DELETE", `/api/routines/${id}`); };
  const night = { name: "Night count", instructions: "Count the files of the day and list the new ones.", schedule: NIGHTLY };
  try {
    // the first time, a card; she reads it whole in the app and answers Always
    const first = await proposes(night);
    expect(first.cards, "a card the first time").toHaveLength(1);
    const [card] = first.cards;
    expect(card.ownerRule, "always is this very request").toMatchObject({ from: "unproven" });
    expect(await named(night.name), "nothing before her yes").toEqual([]);
    const said = await answer(first.from.threadId, card, { behavior: "allow", rule: "allow", ...(card.routineRequest?.shown ? { reviewedSha256: card.routineRequest.shown } : {}) })();
    expect(said.status, JSON.stringify(said.body)).toBeLessThan(300);
    expect((await rows(first.from.threadId)).find((row) => row.card?.requestId === card.requestId)?.card.ruleSaved, "her always is kept").toBeTruthy();
    expect(await named(night.name)).toHaveLength(1);
    expect((await ok("GET", "/api/approval-rules")).rules).toContainEqual(expect.objectContaining({ createsRoutine: true }));
    await first.from.over();
    await deletes(night.name);

    // the same routine, asked the same way from the same number: no new card
    const again = await proposes(night);
    expect.soft(again.cards, "the same request: no new card").toEqual([]);
    expect.soft(again.asked, "answered by the kept choice").toMatchObject({ appliedBy: "rule" });
    expect.soft(await named(night.name), "and it is made").toHaveLength(1);
    const messages = await rows(again.from.threadId);
    const accepted = messages.find(row => row.card?.requestId === again.asked.requestId)?.card;
    const notices = [routineWithoutSecretsLine("en"), routineWithoutSecretsLine("fr")];
    const replies = messages.filter(row => row.role === "bot" && row.kind === "text" && notices.includes(row.text));
    expect(replies).toHaveLength(kind === "organization" ? 1 : 0);
    expect(accepted.answered).toBe("allow");
    if (kind === "organization") {
      const replyAfter = createSmsReplyAfter(() => ({ store: { messagesFor: () => messages } }));
      expect(replyAfter(again.from.threadId, "").split(replies[0].text)).toHaveLength(2);
      expect(accepted.subtitle).not.toContain(KEEPS_SECRETS_LINE);
      expect(accepted.subtitle).not.toContain(KEEPS_SECRETS_LINE_FR);
      expect(accepted.subtitle).toContain(again.asked.result.notice);
      expect(again.asked.detail).toBe(accepted.subtitle);
    } else {
      expect(again.asked.result.notice).toBeUndefined();
    }
    for (const one of again.cards) await answer(again.from.threadId, one, { behavior: "deny" })();
    await again.from.over();
    await deletes(night.name);

    // any other request still asks: other words, another time, another name
    for (const [what, other] of [
      ["other instructions", { ...night, instructions: "Delete the files of the day." }],
      ["another time", { ...night, schedule: { ...NIGHTLY, expression: "45 6 * * *" } }],
      ["another name", { ...night, name: "Day count" }],
    ] as const) {
      const made = (await named(other.name)).length;
      const differs = await proposes(other);
      expect.soft(differs.cards, `${what}: a card`).toHaveLength(1);
      expect.soft(differs.asked.appliedBy, `${what}: nothing answered it`).toBeUndefined();
      expect.soft(await named(other.name), `${what}: nothing is made before her answer`).toHaveLength(made);
      for (const one of differs.cards) await answer(differs.from.threadId, one, { behavior: "deny" })();
      await differs.from.over();
    }
  } finally {
    await h.close();
  }
}, 900_000);

unix("a pending text card does not make a typed routine request a text (#10770)", async () => {
  const h = await lineWriters("organization");
  const { main, turn, say, text, ok, answer, rows, open } = h;
  const propose = async (from: Awaited<ReturnType<typeof turn>>, name: string, extra = {}) => {
    const reply = await from.tool("propose_routine", "routine-requests", {
      fromBotId: main.id, fromThreadId: from.threadId, action: "create", ...extra,
      routine: { name, instructions: `Count the files for ${name}.`, schedule: NIGHTLY },
    });
    expect(reply.status, reply.body.error).toBe(201);
    const card = (await rows(from.threadId)).find(row => row.card?.requestId === reply.body.requestId)?.card;
    return { card, body: reply.body };
  };
  try {
    const seed = await turn("typed", say(main, "Set up my seeds.", { typed: true }));
    const { card } = await propose(seed, "Seed", { quote: "words she never wrote" });
    const saved = await answer(seed.threadId, card, { behavior: "allow", rule: "allow", reviewedSha256: card.routineRequest.shown })();
    expect(saved.status).toBeLessThan(300);
    await seed.ends();
    await ok("DELETE", `/api/routines/${(await ok("GET", "/api/routines")).routines.find((r: { name: string }) => r.name === "Seed").id}`);
    const rule = (await ok("GET", "/api/approval-rules")).rules.find((r: { tool: string }) => r.tool === "sagax:routine");
    expect(rule.scope.action).toBe("create");
    await ok("PATCH", `/api/approval-rules/${rule.id}`, { outside: true });

    const held = await turn("text", text("Run the tidy."));
    const pending = await propose(held, "Waiting", { ownerConfirms: true });
    await held.ends();
    const own = await turn("typed while held", say(main, "Set up my nights.", { typed: true, threadId: held.threadId }));
    expect(own.threadId).toBe(held.threadId);
    const made = await propose(own, "Night count");
    expect((await open(held.threadId)).some(row => row.card.requestId === pending.body.requestId)).toBe(true);
    expect(made.body).toMatchObject({ appliedBy: "rule", state: "applied" });
    expect(made.card.heldCode).toBe("approval.held.confined");
    expect(made.body.result.notice).toBeUndefined();
    expect(made.card.subtitle).toBe(made.body.detail);
    expect(made.card.subtitle).toContain(KEEPS_SECRETS_LINE);
    await own.over();
  } finally {
    await h.close();
  }
}, 900_000);
