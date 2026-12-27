import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ENGLISH_WORDS } from "../../shared/approval-describe.ts";
import { liveCardKind } from "../../shared/live-approval.ts";
import { isPersistentQuestionCard } from "../../shared/ask-question.ts";
import { alwaysDenyOffered } from "../../shared/approval-rule-card.ts";
import { skippedCardPatch } from "./waiting-card-skip.ts";
import { openTurnRequestCard } from "../safe-point-preempt.ts";
import { approvalTypeOf } from "./approval-type.ts";
import { serverApprovalWords } from "./approval-words.ts";
import { exactCandidate, sameExactScope } from "./unproven-rule.ts";
import { mailToolRule } from "./mail-rule.ts";
import { goOnAnswered } from "./answered-in-app.ts";
import { createConfinedWrites, type ConfinedRule, type ConfinedWriteRequest, type ConfinedWritesDeps } from "./confined-writes.ts";

const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });

const KEY = Buffer.alloc(32, 7);
/** The person's own rules: what "Always allow" kept, by its tool and its exact request. */
function rules() {
  const kept = new Set<string>();
  const of = ({ tool, scope }: { tool: string; scope: Record<string, string> }) => JSON.stringify([tool, scope]);
  return { kept, keep: (rule: any) => kept.add(of(rule)), always: (_from: unknown, request: ConfinedRule) => ({ offered: request, ...(kept.has(of(request)) ? { kept: { id: "rule-1" } } : {}) }) };
}

function setup(over: Partial<ConfinedWritesDeps> = {}, dir = mkdtempSync(join(tmpdir(), "confined-writes-")), rows: any[] = []) {
  dirs.push(dir);
  const notify = vi.fn(), journal = vi.fn(), yes = vi.fn((_payload: unknown, _secret?: unknown): { ok: true } | { ok: false; status?: number; error: string } => ({ ok: true }));
  const file = join(dir, "confined-writes.json");
  const writes = createConfinedWrites({
    file, notify, journal, always: rules().always, key: () => ({ kind: "key", key: KEY }), confined: (threadId) => threadId === "mail", bot: () => ({ id: "b", name: "Nimbus", color: "blue" }), words: () => ENGLISH_WORDS,
    messages: (threadId) => rows.filter((row) => row.threadId === threadId),
    append: (threadId, message) => { const row = { id: `m${rows.length}`, threadId, ...message }; rows.push(row); return row; },
    patch: (_threadId, id, patch) => { Object.assign(rows.find((row) => row.id === id), patch); },
    ...over,
  });
  writes.carries("memory", { yes });
  return { writes, rows, notify, journal, yes, file, dir };
}
const request = (text: string): ConfinedWriteRequest => ({ kind: "memory", payload: { botId: "b", update: { action: "append", text, until: undefined } }, text, input: { action: "append", text } });
const from = { botId: "b", threadId: "mail" };

describe("what a confined turn wants to write", () => {
  it("waits on one card, kept through a restart, and is carried out once by the yes", async () => {
    const s = setup();
    expect(s.writes.waits("mail")).toBe(true);
    expect(s.writes.waits("own")).toBe(false);
    expect(s.writes.ask(from, request("The blue door"))).toMatchObject({ status: 202, body: { code: "waits_for_person" } });
    s.writes.ask(from, request("The blue door"));
    expect(s.rows).toHaveLength(1);
    expect(s.notify).toHaveBeenCalledTimes(1);
    const card = s.rows[0].card;
    expect(card).toMatchObject({ options: ["Allow", "Deny"], tool: "memory_update", confinedRequest: { kind: "memory" } });
    expect(card.subtitle).toBe("While it handled an email, a phone message or an event it received, Nimbus asks to write this in its memory: “The blue door”");
    expect(card.ownerRule, "Always allow, for this very request").toMatchObject({ tool: "confined:memory_update", scope: { call: expect.stringMatching(/^[0-9a-f]{32}$/) }, description: expect.stringContaining("The blue door") });
    expect(s.yes).not.toHaveBeenCalled();
    const again = setup({}, s.dir, s.rows);
    expect(again.writes.settle("other", card.requestId, "allow"), "another conversation's").toBeNull();
    expect(await again.writes.settle("mail", card.requestId, "answer")).toMatchObject({ status: 400 });
    expect(await again.writes.settle("mail", card.requestId, "allow")).toEqual({ status: 200, body: { ok: true, outcome: "allowed-once" } });
    expect(again.yes).toHaveBeenCalledExactlyOnceWith({ botId: "b", update: { action: "append", text: "The blue door" } }, undefined);
    expect(await again.writes.settle("mail", card.requestId, "allow")).toMatchObject({ status: 409 });
    expect(again.yes).toHaveBeenCalledTimes(1);
    expect(JSON.parse(readFileSync(s.file, "utf8")).rows).toEqual([]);
    expect(s.journal.mock.calls.concat(again.journal.mock.calls).map(([row]) => row.decision)).toEqual(["card-shown", "user-approved"]);
  });

  it("leaves nothing after a refusal, nor once its card was closed another way (a skip, its age)", async () => {
    const s = setup();
    s.writes.ask(from, request("One"));
    expect(await s.writes.settle("mail", s.rows[0].card.requestId, "deny")).toMatchObject({ body: { outcome: "rejected" } });
    s.writes.ask(from, request("Two"));
    s.rows[1].card = { ...s.rows[1].card, expired: true, options: [] };
    expect(await s.writes.settle("mail", s.rows[1].card.requestId, "allow")).toMatchObject({ status: 409 });
    s.writes.ask(from, request("Two"));
    expect(s.rows, "asked again: a new card").toHaveLength(3);
    expect(JSON.parse(readFileSync(s.file, "utf8")).rows).toHaveLength(1);
    s.rows[2].card = skippedCardPatch(s.rows[2].card);
    expect(await s.writes.settle("mail", s.rows[2].card.requestId, "allow")).toMatchObject({ status: 409 });
    s.writes.forgetClosed();
    expect(JSON.parse(readFileSync(s.file, "utf8")).rows, "nor what was asked").toEqual([]);
    expect(s.yes).not.toHaveBeenCalled();
  });

  it("account deletion drops what waits for the person's bots and in their conversations, never what waits elsewhere", async () => {
    const s = setup();
    s.writes.ask(from, request("Theirs, by its conversation"));
    s.writes.ask({ botId: "theirs", threadId: "shared" }, request("Theirs, by its bot"));
    s.writes.ask({ botId: "other", threadId: "others" }, request("Another person's"));
    const saved = () => (JSON.parse(readFileSync(s.file, "utf8")).rows as Array<{ botId: string; threadId: string }>).map((row) => `${row.botId} ${row.threadId}`);
    expect(saved()).toEqual(["b mail", "theirs shared", "other others"]);
    s.writes.forget(new Set(["theirs"]), new Set(["mail"]));
    expect(saved()).toEqual(["other others"]);
    expect(readFileSync(s.file, "utf8")).not.toContain("Theirs");
    // a card of theirs that a shared place still shows carries nothing out
    expect(await s.writes.settle("shared", s.rows[1].card.requestId, "allow")).toMatchObject({ status: 409 });
    expect(s.yes).not.toHaveBeenCalled();
    // read again from the file, as after a restart; the other person's yes still works
    const again = setup({}, s.dir, s.rows);
    expect(await again.writes.settle("others", s.rows[2].card.requestId, "allow")).toMatchObject({ status: 200 });
    expect(again.yes).toHaveBeenCalledTimes(1);
    again.writes.forget(new Set(), new Set());
    expect(saved(), "an account already erased: nothing left to find").toEqual([]);
  });

  it("a yes that could not be carried out leaves the card open, and says why", async () => {
    const s = setup();
    s.writes.ask(from, request("One"));
    s.yes.mockReturnValueOnce({ ok: false, status: 413, error: "Too long." });
    const { requestId } = s.rows[0].card;
    expect(await s.writes.settle("mail", requestId, "allow")).toEqual({ status: 413, body: { error: "Too long." } });
    expect(s.rows[0].card.answered).toBeUndefined();
    expect(await s.writes.settle("mail", requestId, "allow")).toMatchObject({ status: 200 });
  });

  it("a card whose write is gone closes, and carries nothing out", async () => {
    const s = setup();
    s.writes.ask(from, request("One"));
    rmSync(s.file);
    const after = setup({}, s.dir, s.rows);
    expect(await after.writes.settle("mail", s.rows[0].card.requestId, "allow")).toMatchObject({ status: 409 });
    expect(s.rows[0].card).toMatchObject({ expired: true, options: [] });
    expect(after.yes).not.toHaveBeenCalled();
  });

  it("shows the whole of what is written, a secret masked, a long text cut in the sentence only", () => {
    const s = setup();
    const key = "ghp_" + "a1B2".repeat(9);
    s.writes.ask(from, request(`${"long ".repeat(200)} ${key}`));
    const { subtitle, toolInput } = s.rows[0].card;
    expect(subtitle.length).toBeLessThan(800);
    expect(subtitle).toContain("…");
    expect(JSON.parse(toolInput).text.length).toBeGreaterThan(1_000);
    expect(toolInput).not.toContain(key);
  });

  it("is a durable card read on the screen: no Stop closes it, no call and no console answers it", () => {
    const s = setup();
    s.writes.ask(from, request("One"));
    const { card } = s.rows[0];
    expect(openTurnRequestCard(card)).toBe(false);
    expect(isPersistentQuestionCard(card)).toBe(false);
    expect(liveCardKind(card)).toBe("review");
    expect(approvalTypeOf(card)).toBe("other");
    expect(alwaysDenyOffered(card), "a deny would answer nothing").toBe(false);
  });

  it("speaks the person's language", () => {
    const s = setup({ words: () => serverApprovalWords("fr", {}) });
    s.writes.ask(from, request("La porte bleue"));
    expect(s.rows[0].card.subtitle).toBe("Pendant le traitement d'un courriel, d'un message téléphonique ou d'un événement reçu, Nimbus demande d'écrire ceci dans sa mémoire : « La porte bleue »");
  });

  it("goes on with no card once the person said Always allow to that very request, and to no other [D-20261222-102, M-20261224-016]", () => {
    const own = rules();
    const s = setup({ always: own.always });
    expect(s.writes.ask(from, request("The blue door"))).toMatchObject({ status: 202 });
    own.keep(s.rows[0].card.ownerRule);
    expect(s.writes.ask(from, request("The blue door"))).toBeNull();
    expect(s.journal).toHaveBeenLastCalledWith(expect.objectContaining({ decision: "auto-approved", source: "owner-rule", rule: "rule-1" }));
    expect(s.rows).toHaveLength(1);
    // in another conversation of the bot's too
    expect(s.writes.ask({ botId: "b", threadId: "mail-2" }, request("The blue door"))).toBeNull();
    for (const other of [request("The red door"), { ...request("The blue door"), kind: "rules" as const }, { ...request("The blue door"), exact: { groupId: "g" } }]) expect(s.writes.ask(from, other), other.kind).toMatchObject({ status: 202 });
  });

  it("offers no Always allow while none would hold", () => {
    const s = setup({ always: () => ({}) });
    s.writes.ask(from, request("One"));
    expect(s.rows[0].card).not.toHaveProperty("ownerRule");
  });

  it("asks nothing more of a request the person allowed in the app: one action, one card [D-20261222-102]", async () => {
    const s = setup();
    await new Promise<void>((done) => { setImmediate(() => {
      goOnAnswered("mail", { once: () => undefined });
      expect(s.writes.waits("mail")).toBe(false);
      expect(s.writes.waits("own")).toBe(false);
      done();
    }); });
    expect(s.writes.waits("mail"), "the next one").toBe(true);
  });

  it("keeps a key sealed while it waits, and gives it back to the yes only", async () => {
    const s = setup();
    const key = "parcels-" + "k3y".repeat(6);
    const asks = (value: string) => s.writes.ask(from, { ...request("parcels"), secret: { env: { PARCELS_KEY: value } } });
    asks(key); asks(key); asks(`${key}2`);
    expect(s.rows, "another key is another request").toHaveLength(2);
    expect(readFileSync(s.file, "utf8") + JSON.stringify(s.rows)).not.toContain(key);
    expect(await s.writes.settle("mail", s.rows[0].card.requestId, "allow")).toMatchObject({ status: 200 });
    expect(s.yes).toHaveBeenCalledExactlyOnceWith(expect.anything(), { env: { PARCELS_KEY: key } });
    const shut = setup({ key: () => ({ kind: "unavailable", reason: "locked" }) });
    expect(shut.writes.ask(from, { ...request("parcels"), secret: { token: key } })).toMatchObject({ status: 503 });
    expect(shut.rows).toEqual([]);
  });

  it("two answers at once carry it out once", async () => {
    const s = setup();
    s.writes.carries("memory", { yes: async () => { await new Promise((done) => { setTimeout(done, 5); }); return s.yes(null); } });
    s.writes.ask(from, request("One"));
    const { requestId } = s.rows[0].card;
    const both = await Promise.all([s.writes.settle("mail", requestId, "allow"), s.writes.settle("mail", requestId, "deny")]);
    expect(both.map((one) => one!.status)).toEqual([200, 409]);
    expect(s.yes).toHaveBeenCalledTimes(1);
    expect(s.rows[0].card.answered).toBe("allow");
  });
});

it("names the conversation on the request", () => {
  for (const [language, phrase] of [["en", "the meeting or conversation"], ["fr", "la réunion ou de la conversation"]] as const) {
    const s = setup({ source: () => "a9910119abcdef", words: () => serverApprovalWords(language) });
    s.writes.ask(from, request("Friday"));
    expect.soft(s.rows[0].card.subtitle).toContain(phrase);
  }
});

it.each([
  ["email", "email", "memory", "write this in its memory", "handles an email"],
  ["text", "ab12cd34", "memory", "write this in its memory", "same number by text or phone"],
  ["meeting", "a9910119abcdef", "memory", "write this in its memory", "same meeting or conversation"],
  ["event", "event:calendar", "memory", "write this in its memory", "event of the same kind"],
  ["recipient", "a9910119abcdef", "person-message", "write this to a person", "same meeting or conversation"],
  ["page", "event:github", "page-source", "set what a page refreshes", "event of the same kind"],
  ["deletion", "ab12cd34", "page-delete", "delete this page", "same number by text or phone"],
] as const)("shows the action and scopes Always allow for %s", (_, source, kind, action, limit) => {
  const s = setup({
    source: () => source,
    always: (_, rule, exact) => ({ offered: exactCandidate(rule, exact, source, ENGLISH_WORDS) }),
  });
  const ask = (text: string) => {
    s.writes.ask(from, { ...request(text), kind });
    return s.rows.at(-1).card;
  };
  const card = ask("Friday");
  const intro = source.startsWith("a9910119") ? "While summarizing the meeting or conversation" : "While it handled an email, a phone message or an event it received";
  expect(card.subtitle).toContain(`${intro}, Nimbus asks to ${action}`);
  const { scope, description, tool } = card.ownerRule;
  expect(description).toContain(limit);
  expect(scope.source).toBe(source);
  expect(sameExactScope(scope, ask("Friday").ownerRule.scope)).toBe(true);
  expect(sameExactScope(scope, ask("Monday").ownerRule.scope)).toBe(false);
  expect(sameExactScope(scope, { ...scope, source: source + "2" })).toBe(false);
  expect(sameExactScope(mailToolRule(tool).scope, scope)).toBe(source === "email");
});
