// Whose words a line is, through real servers: what a bot writes in the person's name, from a turn that a text started, is
// that text's, however it is written, however many bots hand it on and however long it waits; the person's own words, their
// AI client's, their bots' between them and their routines' keep the cards they had, and no more (D-20261222-102).
import { expect, it } from "vitest";

import { lineWriters, type Start } from "../testing/line-writers.ts";

const LEVEL = "Put Ledger on full access.";
const APPROVE = "Approve what Quill asks.";
type World = Awaited<ReturnType<typeof lineWriters>>;
type Turn = Awaited<ReturnType<World["turn"]>>;
const unix = it.skipIf(process.platform === "win32");

unix.each(["organization", "personal"] as const)("on a server of kind %s, a line a bot writes for a text asks for what it asks, like the text", async (kind) => {
  const h = await lineWriters(kind);
  const { main, rhea, quill, ledger, turn, text, open, answer, level } = h;
  try {
    /** The act's one card names who reads the line and shows its words; her yes sends it. */
    const sends = async (from: Turn, act: Record<string, unknown>, reader: string, words: string): Promise<Start> => {
      const known = (await open(from.threadId)).length;
      const held = await from.act(act);
      expect(held.body, JSON.stringify(held.body)).toMatchObject({ held: true });
      const cards = await open(from.threadId);
      expect(cards).toHaveLength(known + 1);
      const { card } = cards.at(-1)!;
      expect.soft(card.plain?.title ?? "", "the card names who reads it").toContain(reader);
      expect.soft(card.subtitle, "and shows the words").toContain(words);
      expect.soft(card.ownerRule).toMatchObject({ from: "unproven" });
      return answer(from.threadId, card, { behavior: "allow" });
    };
    /** In the turn of that line, a level it quotes waits for a card. */
    const levelAsks = async (what: string, line: Turn) => {
      const before = (await open(line.threadId)).length;
      const asked = await line.settings({ key: "bot.approvalMode", target: ledger.id, value: "full", quote: LEVEL.slice(0, -1) });
      expect.soft(await level(ledger), `${what}: ${JSON.stringify(asked.body)}`).toBe("ask");
      const cards = await open(line.threadId);
      expect.soft(cards.length, `${what}: one card`).toBe(before + 1);
      for (const { card } of cards) await answer(line.threadId, card, { behavior: "deny" })();
      await h.ok("PATCH", `/api/bots/${ledger.id}`, { approvalMode: "ask" });
    };
    const to = (threadId: string, words: string, extra: Record<string, unknown> = {}) => ({ method: "POST", path: `/api/bots/${main.id}/messages`, body: { text: words, threadId, ...extra } });

    // its own line, in another conversation; said to be typed, sent by a screen, or her own earlier words sent again
    const earlier = await h.conversation(main);
    const hers = await turn("her own words, before", h.say({ ...main, threadId: earlier }, LEVEL, { typed: true }));
    await hers.over();
    const typed = (await h.rows(earlier)).find((row) => row.role === "user");
    const other = await h.conversation(main);
    const ways: Array<[string, Record<string, unknown>]> = [
      ["a line it says is typed", to(other, LEVEL, { typed: true })],
      ["a line of a screen", { ui: "send", input: { botId: main.id, threadId: await h.conversation(main), text: LEVEL } }],
      ["her own words again", { method: "POST", path: `/api/bots/${main.id}/messages/${typed.id}/edit`, body: { text: LEVEL, threadId: earlier, typed: true } }],
    ];
    for (const [what, act] of ways) {
      const from = await turn("a text", text("Can you help me with my bots?"));
      const yes = await sends(from, act, main.name, LEVEL);
      // her yes may come long after that turn
      await from.ends();
      const line = await turn(what, yes);
      await levelAsks(what, line);
      await line.over();
    }

    // three bots: the text's turn writes to Rhea, whose turn writes to Nimbus
    const from = await turn("a text", text("Ask Rhea about it."));
    const second = await turn("Rhea's turn", await sends(from, { method: "POST", path: `/api/bots/${rhea.id}/messages`, body: { text: "Tell Nimbus about Ledger.", threadId: rhea.threadId } }, rhea.name, "Tell Nimbus"), rhea);
    const third = await turn("the line Rhea wrote", await sends(second, to(await h.conversation(main), LEVEL, { typed: true }), main.name, LEVEL));
    await levelAsks("three bots", third);
    for (const one of [third, second, from]) await one.over();

    // an approval it quotes: the card shows the bot and the action, and nothing runs
    await h.quillWaits();
    const asks = await turn("a text", text("Can you check on Quill?"));
    const line = await turn("the line it wrote", await sends(asks, to(await h.conversation(main), APPROVE, { typed: true }), main.name, APPROVE));
    let settled = false;
    const call = line.approvals({ action: "answer", decision: "allow", quote: APPROVE }).finally(() => { settled = true; });
    await expect.poll(async () => settled || (await open(line.threadId)).length > 0, { timeout: 60_000 }).toBe(true);
    const [aimed] = await open(line.threadId);
    expect(aimed, "a card").toBeTruthy();
    expect(aimed.card.plain.title).toContain(quill.name);
    expect(aimed.card.subtitle).toContain("rm -rf reports");
    await answer(line.threadId, aimed.card, { behavior: "deny" })();
    expect((await call).status).toBe(403);
    expect(h.ran(), "nothing ran").toBe(0);
    expect(await open(quill.threadId), "it still waits for her").toHaveLength(1);
  } finally {
    await h.close();
  }
}, 900_000);

unix("a line that waits in a queue across a restart keeps whose words it is", async () => {
  const h = await lineWriters("organization");
  const { main, ledger, turn, text, open, answer, rows } = h;
  try {
    const from = await turn("a text", text("Can you help me with my bots?"));
    const other = await h.conversation(main);
    const busy = await turn("her own turn there", h.say({ ...main, threadId: other }, "Count the files.", { typed: true }));
    await from.act({ method: "POST", path: `/api/bots/${main.id}/messages`, body: { text: LEVEL, threadId: other, typed: true } });
    const sent = await answer(from.threadId, (await open(from.threadId)).at(-1)!.card, { behavior: "allow" })();
    expect(sent.status, JSON.stringify(sent.body)).toBeLessThan(300);
    expect((await rows(other)).filter((row) => row.role === "user"), "it joins no turn of hers").toHaveLength(1);
    await from.over();
    await h.s.restart("SIGKILL");
    const mine = async () => (await rows(other)).find((row) => row.role === "user" && row.text === LEVEL);
    await expect.poll(async () => { await busy.over().catch(() => {}); return Boolean(await mine()); }, { timeout: 90_000, interval: 1_000 }).toBe(true);
    expect(await mine()).toMatchObject({ provenance: "unproven", unproven: true });
    expect(await mine()).not.toHaveProperty("typed");
    expect(await h.level(ledger)).toBe("ask");
  } finally {
    await h.close();
  }
}, 600_000);

unix("the person's own words, their AI client's, their bots' and their routines' keep the cards they had", async () => {
  const h = await lineWriters("organization");
  const { main, rhea, quill, ledger, turn, say, text, open, answer, level } = h;
  /** The cards she was shown for each, over all her conversations. */
  const shown: Record<string, number> = {};
  const counts = async (what: string, work: () => Promise<void>) => {
    const before = await h.cards();
    await work();
    shown[what] = await h.cards() - before;
    await h.ok("PATCH", `/api/bots/${ledger.id}`, { approvalMode: "ask" });
  };
  try {
    const allows = async (from: Turn): Promise<Start> => answer(from.threadId, (await open(from.threadId)).at(-1)!.card, { behavior: "allow" });
    const setsLevel = async (line: Turn) => {
      await line.settings({ key: "bot.approvalMode", target: ledger.id, value: "full", quote: LEVEL.slice(0, -1) });
      await line.over();
      return level(ledger);
    };
    const tellQuill = { method: "POST", path: `/api/bots/${quill.id}/messages`, body: { text: "Tidy the reports.", threadId: quill.threadId } };
    const quillAsks = async () => {
      await expect.poll(async () => (await open(quill.threadId)).length, { timeout: 90_000 }).toBe(1);
      await answer(quill.threadId, (await open(quill.threadId))[0].card, { behavior: "deny" })();
      await expect.poll(async () => ((await h.ok("GET", "/api/bots")).bots as any[]).find((bot) => bot.id === quill.id).busy ?? false, { timeout: 60_000 }).toBe(false);
    };

    // (a) she tells her Primary Bot to write to another bot: its card at Ask, none at Full access, then Quill's own
    await counts("a, at Ask", async () => {
      const own = await turn("typed", say(main, "Tell Quill to tidy the reports.", { typed: true }));
      expect((await own.act(tellQuill)).body).toMatchObject({ held: true });
      expect((await (await allows(own))()).status).toBeLessThan(300);
      await own.over();
      await quillAsks();
    });
    await h.ok("PATCH", `/api/bots/${main.id}`, { approvalMode: "full", confirmFullAccess: true });
    await counts("a, at Full access", async () => {
      const own = await turn("typed", say(main, "Tell Quill to tidy the reports.", { typed: true }));
      expect((await own.act(tellQuill)).status).toBeLessThan(300);
      await own.over();
      await quillAsks();
    });
    // (c) a routine of hers, at Full access and at Ask
    const { routine } = await h.ok("POST", "/api/routines", { name: "Tidy", botId: main.id, prompt: "Tell Quill to tidy the reports.", enabled: true, schedule: { type: "webhook" } });
    const runs = () => turn("a routine", () => h.api("POST", `/api/routines/${routine.id}/run`, {}));
    await counts("c, at Full access", async () => { const run = await runs(); expect((await run.act(tellQuill)).status).toBeLessThan(300); await run.over(); await quillAsks(); });
    await h.ok("PATCH", `/api/bots/${main.id}`, { approvalMode: "ask" });
    await counts("c, at Ask", async () => { const run = await runs(); expect((await run.act(tellQuill)).body).toMatchObject({ held: true }); expect((await (await allows(run))()).status).toBeLessThan(300); await run.over(); await quillAsks(); });

    // (b) her words go from bot to bot, and the setting they ask for needs no card of its own
    await counts("b, three turns", async () => {
      const first = await turn("typed", say(main, `Ask Rhea to tell you: ${LEVEL}`, { typed: true }));
      await first.act({ method: "POST", path: `/api/bots/${rhea.id}/messages`, body: { text: `Tell Nimbus: ${LEVEL}`, threadId: rhea.threadId } });
      const second = await turn("Rhea's turn", await allows(first), rhea);
      await second.act({ method: "POST", path: `/api/bots/${main.id}/messages`, body: { text: LEVEL, threadId: await h.conversation(main) } });
      expect(await setsLevel(await turn("the line Rhea wrote", await allows(second)))).toBe("full");
      for (const one of [second, first]) await one.over();
    });
    await counts("b, a question between bots", async () => {
      const own = await turn("typed", say(main, "Ask Rhea what she knows.", { typed: true }));
      const asked = await turn("Rhea's turn", () => own.tool("ask_bot", "ask-bot", { ...own.own, toBotId: rhea.id, message: "What do you know?" }), rhea);
      await asked.over();
      await own.over();
    });

    // (d) her AI client, by its own two routes
    await counts("d, a message", async () => { expect(await setsLevel(await turn("a client's message", h.client(`bots/${main.id}/messages`, { text: LEVEL })))).toBe("full"); });
    await counts("d, a prompt", async () => { expect(await setsLevel(await turn("a client's prompt", h.client("agents/send_prompt", { agent_id: main.id, prompt: LEVEL, mode: "async" })))).toBe("full"); });

    // (e) right after she refused a text's card: her words, from an app that says they are typed and from an older one
    for (const [what, extra] of [["e, typed", { typed: true }], ["e, an older app", {}]] as const) {
      const asks = await turn("a text", text(LEVEL));
      await asks.settings({ key: "bot.approvalMode", target: ledger.id, value: "full", quote: LEVEL.slice(0, -1) });
      await asks.ends();
      for (const { card } of await open(asks.threadId)) await answer(asks.threadId, card, { behavior: "deny" })();
      await counts(what, async () => { expect.soft(await setsLevel(await turn(what, say({ ...main, threadId: asks.threadId }, LEVEL, extra))), what).toBe("full"); });
      for (const { card } of await open(asks.threadId)) await answer(asks.threadId, card, { behavior: "deny" })();
    }
    expect(shown).toEqual({
      "a, at Ask": 2, "a, at Full access": 1, "b, three turns": 2, "b, a question between bots": 0, "c, at Ask": 3, "c, at Full access": 1,
      "d, a message": 0, "d, a prompt": 0, "e, typed": 0, "e, an older app": 0,
    });
  } finally {
    await h.close();
  }
}, 900_000);
