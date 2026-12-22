import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ENGLISH_WORDS } from "../../shared/approval-describe.ts";
import { liveCardKind } from "../../shared/live-approval.ts";
import { isPersistentQuestionCard } from "../../shared/ask-question.ts";
import { openTurnRequestCard } from "../safe-point-preempt.ts";
import { approvalTypeOf } from "./approval-type.ts";
import { serverApprovalWords } from "./approval-words.ts";
import { createConfinedWrites, type ConfinedWriteRequest, type ConfinedWritesDeps } from "./confined-writes.ts";

const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });

function setup(over: Partial<ConfinedWritesDeps> = {}, dir = mkdtempSync(join(tmpdir(), "confined-writes-")), rows: any[] = []) {
  dirs.push(dir);
  const notify = vi.fn(), journal = vi.fn(), yes = vi.fn((_payload: unknown): { ok: true } | { ok: false; status?: number; error: string } => ({ ok: true })), no = vi.fn();
  const file = join(dir, "confined-writes.json");
  const writes = createConfinedWrites({
    file, notify, journal, confined: (threadId) => threadId === "mail", bot: () => ({ id: "b", name: "Nimbus", color: "blue" }), words: () => ENGLISH_WORDS,
    messages: (threadId) => rows.filter((row) => row.threadId === threadId),
    append: (threadId, message) => { const row = { id: `m${rows.length}`, threadId, ...message }; rows.push(row); return row; },
    patch: (_threadId, id, patch) => { Object.assign(rows.find((row) => row.id === id), patch); },
    ...over,
  });
  writes.carries("memory", { yes, no });
  return { writes, rows, notify, journal, yes, no, file, dir };
}
const request = (text: string): ConfinedWriteRequest => ({ kind: "memory", payload: { botId: "b", update: { action: "append", text, until: undefined } }, text, input: { action: "append", text } });
const from = { botId: "b", threadId: "mail" };

describe("what a confined turn wants to write", () => {
  it("waits on one card, kept through a restart, and is carried out once by the yes", () => {
    const s = setup();
    expect(s.writes.waits("mail")).toBe(true);
    expect(s.writes.waits("own")).toBe(false);
    expect(s.writes.ask(from, request("The blue door"))).toMatchObject({ status: 202, body: { code: "waits_for_person" } });
    s.writes.ask(from, request("The blue door"));
    expect(s.rows).toHaveLength(1);
    expect(s.notify).toHaveBeenCalledTimes(1);
    const card = s.rows[0].card;
    expect(card).toMatchObject({ options: ["Allow", "Deny"], tool: "memory_update", confinedRequest: { kind: "memory" } });
    expect(card.subtitle).toBe("While it handled an email or a phone message it received, Nimbus asks to write this in its memory: “The blue door”");
    expect(card).not.toHaveProperty("ownerRule");
    expect(s.yes).not.toHaveBeenCalled();
    const again = setup({}, s.dir, s.rows);
    expect(again.writes.settle("other", card.requestId, "allow"), "another conversation's").toBeNull();
    expect(again.writes.settle("mail", card.requestId, "answer")).toMatchObject({ status: 400 });
    expect(again.writes.settle("mail", card.requestId, "allow")).toEqual({ status: 200, body: { ok: true, outcome: "allowed-once" } });
    expect(again.yes).toHaveBeenCalledExactlyOnceWith({ botId: "b", update: { action: "append", text: "The blue door" } });
    expect(again.writes.settle("mail", card.requestId, "allow")).toMatchObject({ status: 409 });
    expect(again.yes).toHaveBeenCalledTimes(1);
    expect(JSON.parse(readFileSync(s.file, "utf8")).rows).toEqual([]);
    expect(s.journal.mock.calls.concat(again.journal.mock.calls).map(([row]) => row.decision)).toEqual(["card-shown", "user-approved"]);
  });

  it("leaves nothing after a refusal, nor once its card was closed another way", () => {
    const s = setup();
    s.writes.ask(from, request("One"));
    expect(s.writes.settle("mail", s.rows[0].card.requestId, "deny")).toMatchObject({ body: { outcome: "rejected" } });
    expect(s.no).toHaveBeenCalledTimes(1);
    s.writes.ask(from, request("Two"));
    s.rows[1].card = { ...s.rows[1].card, expired: true, options: [] };
    expect(s.writes.settle("mail", s.rows[1].card.requestId, "allow")).toMatchObject({ status: 409 });
    s.writes.ask(from, request("Two"));
    expect(s.rows, "asked again: a new card").toHaveLength(3);
    expect(JSON.parse(readFileSync(s.file, "utf8")).rows).toHaveLength(1);
    expect(s.yes).not.toHaveBeenCalled();
  });

  it("a yes that could not be carried out leaves the card open, and says why", () => {
    const s = setup();
    s.writes.ask(from, request("One"));
    s.yes.mockReturnValueOnce({ ok: false, status: 413, error: "Too long." });
    const { requestId } = s.rows[0].card;
    expect(s.writes.settle("mail", requestId, "allow")).toEqual({ status: 413, body: { error: "Too long." } });
    expect(s.rows[0].card.answered).toBeUndefined();
    expect(s.writes.settle("mail", requestId, "allow")).toMatchObject({ status: 200 });
  });

  it("a card whose write is gone closes, and carries nothing out", () => {
    const s = setup();
    s.writes.ask(from, request("One"));
    rmSync(s.file);
    const after = setup({}, s.dir, s.rows);
    expect(after.writes.settle("mail", s.rows[0].card.requestId, "allow")).toMatchObject({ status: 409 });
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
  });

  it("speaks the person's language", () => {
    const s = setup({ words: () => serverApprovalWords("fr", {}) });
    s.writes.ask(from, request("La porte bleue"));
    expect(s.rows[0].card.subtitle).toBe("Pendant le traitement d'un courriel ou d'un message téléphonique reçu, Nimbus demande d'écrire ceci dans sa mémoire : « La porte bleue »");
  });
});
