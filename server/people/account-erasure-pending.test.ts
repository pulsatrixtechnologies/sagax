// What a deletion that did not finish keeps for its next try
// (server/people/account-erasure-pending.ts).
import { existsSync, mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { removeTempDir } from "../testing/cleanup.ts";
import { PendingErasures, type ErasureThread } from "./account-erasure-pending.ts";

let dir = "";
const file = () => join(dir, "account-erasures.json");
const none = { ownedBotIds: [], botIds: [], threadIds: [], browserProfileIds: [], threads: [] };
const thread = (threadId: string, more: Partial<ErasureThread> = {}): ErasureThread => ({ botId: "b9", threadId, own: false, confidential: false, attachments: [], engineKeys: [threadId], staged: [], ...more });

beforeEach(() => { dir = mkdtempSync(join(tmpdir(), "omb-pending-erasures-")); });
afterEach(async () => { await removeTempDir(dir); });

describe("the ids of an account deletion that is not complete", () => {
  it("are kept from one try to the next, each person's own, until theirs is done", () => {
    const first = new PendingErasures(dir);
    expect(first.remember("p1", { ...none, ownedBotIds: ["b1"], botIds: ["b1", "b9"], threadIds: ["t1", "t2"], browserProfileIds: ["w1"] }).threadIds).toEqual(["t1", "t2"]);
    first.remember("p2", { ...none, threadIds: ["t7"] });
    // the next try, after a restart: their bot, conversations and settings are gone
    const again = new PendingErasures(dir);
    expect(again.remember("p1", { ...none, botIds: ["b9"] })).toEqual({ ownedBotIds: ["b1"], botIds: ["b1", "b9"], threadIds: ["t1", "t2"], browserProfileIds: ["w1"], threads: [] });
    // the owner's file only
    if (process.platform !== "win32") expect(statSync(file()).mode & 0o777).toBe(0o600);
    again.done("p1");
    expect(JSON.parse(readFileSync(file(), "utf8"))).toEqual({ version: 1, people: { p2: { ...none, threadIds: ["t7"] } } });
    again.done("p2");
    expect(existsSync(file())).toBe(false);
  });

  it("name every person whose deletion started, so a start goes on with it", () => {
    const pending = new PendingErasures(dir);
    // a first try, even of a person with no bot, conversation or browser profile: a stop may cut it anywhere
    pending.remember("p1", { ...none, botIds: ["b9"] });
    pending.remember("p2", { ...none, threadIds: ["t7"] });
    expect(new PendingErasures(dir).people()).toEqual(["p1", "p2"]);
    pending.done("p1");
    expect(new PendingErasures(dir).people()).toEqual(["p2"]);
    pending.done("p2");
    expect([new PendingErasures(dir).people(), existsSync(file())]).toEqual([[], false]);
  });

  it("write nothing for an account already marked erased that has nothing left to lose track of", () => {
    const pending = new PendingErasures(dir);
    expect(pending.remember("p1", { ...none, botIds: ["b9"] }, true)).toEqual({ ...none, botIds: ["b9"] });
    expect(existsSync(file())).toBe(false);
    pending.done("p1");
    expect(existsSync(file())).toBe(false);
    // beside someone whose deletion waits: still no entry of their own
    pending.remember("p2", { ...none, threadIds: ["t7"] });
    pending.remember("p1", { ...none, botIds: ["b9"] }, true);
    expect(pending.people()).toEqual(["p2"]);
    // with something left it is written, erased or not
    pending.remember("p1", { ...none, ownedBotIds: ["b1"] }, true);
    expect(pending.people()).toEqual(["p2", "p1"]);
  });

  it("keep, for each conversation, what its removal needs, and add what a later try reads of it", () => {
    const first = new PendingErasures(dir);
    first.remember("p1", { ...none, threadIds: ["t1", "t2"], threads: [
      thread("t1", { attachments: ["a1.png"], staged: ["inbox/someone/notes.txt"] }),
      thread("t2", { botId: "b1", own: true, confidential: true }),
    ] });
    // the next try: t1 left the roster, t2 is still there and has one more file, t3 is new
    const again = new PendingErasures(dir);
    const kept = again.remember("p1", { ...none, threadIds: ["t2", "t3"], threads: [thread("t2", { botId: "b1", own: true, confidential: true, attachments: ["a2.png"], engineKeys: ["t2", "s2"] }), thread("t3")] });
    expect(kept.threadIds).toEqual(["t1", "t2", "t3"]);
    expect(kept.threads).toEqual([
      thread("t1", { attachments: ["a1.png"], staged: ["inbox/someone/notes.txt"] }),
      thread("t2", { botId: "b1", own: true, confidential: true, attachments: ["a2.png"], engineKeys: ["t2", "s2"] }),
      thread("t3"),
    ]);
    expect(new PendingErasures(dir).remember("p1", none).threads).toEqual(kept.threads);
    // another person's conversations are their own
    again.remember("p2", { ...none, threadIds: ["t9"], threads: [thread("t9")] });
    again.done("p1");
    expect(new PendingErasures(dir).remember("p2", none).threads).toEqual([thread("t9")]);
  });

  it("read ids only: an entry that is not text is left out", () => {
    writeFileSync(file(), JSON.stringify({ version: 1, people: { p1: { ownedBotIds: ["b1", 7, null, { id: "b2" }], botIds: "b9", threadIds: ["t1", ["t2"]] } } }));
    expect(new PendingErasures(dir).remember("p1", none)).toEqual({ ownedBotIds: ["b1"], botIds: [], threadIds: ["t1"], browserProfileIds: [], threads: [] });
    // a conversation record needs its bot and its id; what else is not text is left out of it
    writeFileSync(file(), JSON.stringify({ version: 1, people: { p1: { threads: [{ botId: "b9", threadId: "t1", own: "yes", attachments: ["a1.png", 3], engineKeys: null }, { threadId: "t2" }, "t3", null] } } }));
    expect(new PendingErasures(dir).remember("p1", none).threads).toEqual([thread("t1", { attachments: ["a1.png"], engineKeys: [] })]);
  });

  it("name apart a person with only their keys left, until those are gone or a new deletion is complete", () => {
    const pending = new PendingErasures(dir);
    pending.remember("p1", { ...none, ownedBotIds: ["b1"] });
    pending.remember("p2", { ...none, threadIds: ["t7"] });
    pending.onlyKeysLeft("p1");
    expect([pending.people(), pending.keys()]).toEqual([["p2"], ["p1"]]);
    pending.done("p2");
    expect(new PendingErasures(dir).keys()).toEqual(["p1"]);
    // deleted again: what the earlier deletion read is not theirs any more, and this one is whole again
    expect(pending.remember("p1", { ...none, ownedBotIds: ["b7"] }).ownedBotIds).toEqual(["b7"]);
    expect([pending.people(), pending.keys()]).toEqual([["p1"], ["p1"]]);
    // the earlier keys go: the new deletion keeps what it read
    pending.keysGone("p1");
    expect([pending.people(), pending.keys(), pending.remember("p1", none).ownedBotIds]).toEqual([["p1"], [], ["b7"]]);
    pending.done("p1");
    expect(existsSync(file())).toBe(false);
    pending.onlyKeysLeft("p1");
    pending.keysGone("p1");
    expect(existsSync(file())).toBe(false);
  });

  it("go on from what is read now when the file does not read", () => {
    writeFileSync(file(), "{ not json");
    const pending = new PendingErasures(dir);
    expect(pending.remember("p1", { ...none, ownedBotIds: ["b1"] }).ownedBotIds).toEqual(["b1"]);
    expect(JSON.parse(readFileSync(file(), "utf8")).people.p1.ownedBotIds).toEqual(["b1"]);
  });
});
