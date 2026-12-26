// What a deletion that did not finish keeps for its next try
// (server/people/account-erasure-pending.ts).
import { existsSync, mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { removeTempDir } from "../testing/cleanup.ts";
import { PendingErasures } from "./account-erasure-pending.ts";

let dir = "";
const file = () => join(dir, "account-erasures.json");
const none = { ownedBotIds: [], botIds: [], threadIds: [], browserProfileIds: [] };

beforeEach(() => { dir = mkdtempSync(join(tmpdir(), "omb-pending-erasures-")); });
afterEach(async () => { await removeTempDir(dir); });

describe("the ids of an account deletion that is not complete", () => {
  it("are kept from one try to the next, each person's own, until theirs is done", () => {
    const first = new PendingErasures(dir);
    expect(first.remember("p1", { ownedBotIds: ["b1"], botIds: ["b1", "b9"], threadIds: ["t1", "t2"], browserProfileIds: ["w1"] }).threadIds).toEqual(["t1", "t2"]);
    first.remember("p2", { ...none, threadIds: ["t7"] });
    // the next try, after a restart: their bot, conversations and settings are gone
    const again = new PendingErasures(dir);
    expect(again.remember("p1", { ...none, botIds: ["b9"] })).toEqual({ ownedBotIds: ["b1"], botIds: ["b1", "b9"], threadIds: ["t1", "t2"], browserProfileIds: ["w1"] });
    // the owner's file only
    if (process.platform !== "win32") expect(statSync(file()).mode & 0o777).toBe(0o600);
    again.done("p1");
    expect(JSON.parse(readFileSync(file(), "utf8"))).toEqual({ version: 1, people: { p2: { ...none, threadIds: ["t7"] } } });
    again.done("p2");
    expect(existsSync(file())).toBe(false);
  });

  it("write nothing for a person with no bot, conversation or browser profile to lose track of", () => {
    const pending = new PendingErasures(dir);
    expect(pending.remember("p1", { ...none, botIds: ["b9"] })).toEqual({ ...none, botIds: ["b9"] });
    expect(existsSync(file())).toBe(false);
    pending.done("p1");
    expect(existsSync(file())).toBe(false);
    // beside someone whose deletion waits: still no entry of their own
    pending.remember("p2", { ...none, threadIds: ["t7"] });
    pending.remember("p1", { ...none, botIds: ["b9"] });
    expect(Object.keys(JSON.parse(readFileSync(file(), "utf8")).people)).toEqual(["p2"]);
  });

  it("read ids only: an entry that is not text is left out", () => {
    writeFileSync(file(), JSON.stringify({ version: 1, people: { p1: { ownedBotIds: ["b1", 7, null, { id: "b2" }], botIds: "b9", threadIds: ["t1", ["t2"]] } } }));
    expect(new PendingErasures(dir).remember("p1", none)).toEqual({ ownedBotIds: ["b1"], botIds: [], threadIds: ["t1"], browserProfileIds: [] });
  });

  it("go on from what is read now when the file does not read", () => {
    writeFileSync(file(), "{ not json");
    const pending = new PendingErasures(dir);
    expect(pending.remember("p1", { ...none, ownedBotIds: ["b1"] }).ownedBotIds).toEqual(["b1"]);
    expect(JSON.parse(readFileSync(file(), "utf8")).people.p1.ownedBotIds).toEqual(["b1"]);
  });
});
