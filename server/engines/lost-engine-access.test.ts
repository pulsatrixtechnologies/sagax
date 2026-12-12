// [D-20261211-016] A refused engine access is one Inbox notice for the bot
// really stopped, for the person whose access it is, until it works again.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { SIGNED_OUT_STRETCH_MS } from "./engine-refusals.ts";
import { createLostEngineAccess, lostEngineAccessCause, type LostEngineAccess } from "./lost-engine-access.ts";

const ACCOUNT = JSON.stringify(["subscription", "pr_ada", "primary"]);
const refused = (patch: Partial<LostEngineAccess> = {}): LostEngineAccess => ({
  botId: "bot-scout", cause: "plan_access", engine: "engine-a", account: ACCOUNT, person: "pr_ada", at: 100, ...patch,
});
const always = () => true;

let dir: string | undefined;
afterEach(() => { if (dir) rmSync(dir, { recursive: true, force: true }); dir = undefined; });

// The fixtures use timestamps near zero. Keep them live now that expiry also runs between restarts.
const liveBook = () => createLostEngineAccess({ now: () => 1_000 });

describe("lost engine access (D-20261211-016)", () => {
  it("names the cause from the engine layer's own facts, never from prose", () => {
    expect(lostEngineAccessCause({ planAccess: true, key: false })).toBe("plan_access");
    expect(lostEngineAccessCause({ planAccess: true, key: true })).toBe("plan_access");
    expect(lostEngineAccessCause({ planAccess: false, key: true })).toBe("key_refused");
    expect(lostEngineAccessCause({ planAccess: false, key: false })).toBe("signed_out");
  });

  it("three refused turns of one bot for one cause are one row, for the bot really stopped; the bot that only reported it has none", () => {
    const book = liveBook();
    expect(book.note(refused({ at: 100 }))).toBe(true);
    expect(book.note(refused({ at: 200 }))).toBe(false);
    expect(book.note(refused({ at: 300 }))).toBe(false);
    const rows = book.listFor("pr_ada", always);
    // one notice, not three, and it keeps the time its stretch began
    expect(rows).toEqual([refused({ at: 100 })]);
    // the bot whose reply mentioned the refusal ran fine: nothing names it
    expect(rows.some((row) => row.botId === "bot-atlas")).toBe(false);
  });

  it("one row per bot and per cause", () => {
    const book = liveBook();
    book.note(refused());
    book.note(refused({ cause: "signed_out", at: 150 }));
    book.note(refused({ botId: "bot-other", at: 160 }));
    expect(book.listFor("pr_ada", always).map((row) => `${row.botId}:${row.cause}`)).toEqual(["bot-scout:plan_access", "bot-scout:signed_out", "bot-other:plan_access"]);
  });

  it("another person never reads the row, whatever the case of the id; nobody is told a row with no person", () => {
    const book = liveBook();
    book.note(refused());
    expect(book.listFor("pr_bob", always)).toEqual([]);
    expect(book.listFor("", always)).toEqual([]);
    expect(book.listFor("PR_ADA", always)).toHaveLength(1);
    expect(book.note(refused({ botId: "bot-x", person: " " }))).toBe(false);
    expect(book.listFor(" ", always)).toEqual([]);
  });

  it("clears when the access works again: the engine account works, the bot answers on that engine, or the bot left it", () => {
    const book = liveBook();
    book.note(refused());
    // another account of the same engine working says nothing of this one
    expect(book.worksAgain("engine-a", JSON.stringify(["subscription", "pr_bob", "primary"]))).toBe(0);
    expect(book.worksAgain("engine-a", ACCOUNT)).toBe(1);
    expect(book.listFor("pr_ada", always)).toEqual([]);

    book.note(refused({ at: 400 }));
    // another bot answering on that engine is not this bot's access
    expect(book.botAnswered("bot-atlas", "engine-a", "pr_ada")).toBe(0);
    // the bot answered on that engine by another account (a key connected since)
    expect(book.botAnswered("bot-scout", "engine-a", "pr_ada")).toBe(1);
    expect(book.listFor("pr_ada", always)).toEqual([]);

    book.note(refused({ at: 500 }));
    // the bot was moved to another engine, or deleted: over, and gone for good
    expect(book.listFor("pr_ada", () => false)).toEqual([]);
    expect(book.listFor("pr_ada", always)).toEqual([]);
    // lost again later: a new stretch, said once more
    expect(book.note(refused({ at: 900 }))).toBe(true);
    expect(book.listFor("pr_ada", always)).toEqual([refused({ at: 900 })]);
  });

  it("keeps refusals and answers of a shared bot separate by payer", () => {
    const book = liveBook();
    book.note(refused());
    book.note(refused({ person: "pr_bob", account: "other" }));
    expect(book.botAnswered("bot-scout", "engine-a", "pr_bob")).toBe(1);
    expect(book.listFor("pr_ada", always)).toEqual([refused()]);
    expect(book.listFor("pr_bob", always)).toEqual([]);
  });

  it("expires a stretch on read or a fresh refusal without a restart", () => {
    let now = 100;
    const book = createLostEngineAccess({ now: () => now });
    book.note(refused());
    book.note(refused({ botId: "other" }));
    now += SIGNED_OUT_STRETCH_MS;
    expect(book.note(refused({ at: now }))).toBe(true);
    expect(book.listFor("pr_ada", always)).toEqual([refused({ at: now })]);
  });

  it("a restart neither loses the row nor says it a second time; a stretch long over is forgotten", () => {
    dir = mkdtempSync(join(tmpdir(), "lost-access-"));
    const file = join(dir, "lost-engine-access.json");
    const first = createLostEngineAccess({ file, now: () => 1_000 });
    first.note(refused({ at: 900 }));
    const second = createLostEngineAccess({ file, now: () => 2_000 });
    expect(second.listFor("pr_ada", always)).toEqual([refused({ at: 900 })]);
    expect(second.note(refused({ at: 1_900 }))).toBe(false);
    second.worksAgain("engine-a", ACCOUNT);
    expect(createLostEngineAccess({ file, now: () => 3_000 }).listFor("pr_ada", always)).toEqual([]);

    first.note(refused({ botId: "bot-old", at: 900 }));
    expect(createLostEngineAccess({ file, now: () => 900 + SIGNED_OUT_STRETCH_MS }).listFor("pr_ada", always)).toEqual([]);
  });
});
