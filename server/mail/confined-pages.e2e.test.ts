// What a confined turn (a run an email woke) does to the person's pages, through the real server: what a page refreshes
// itself with and a page's deletion wait for the person's yes on a card; a page's document is written at once, and an
// ordinary turn does all of it at once, as before. The rule is in server/approvals/confined-writes.ts. The same on an
// organization server: confined-pages-org.e2e.test.ts.
import { afterEach, describe, expect, it } from "vitest";

import { closeMailServers, mailServer as server } from "../testing/confined-mail-server.ts";

afterEach(closeMailServers);

const SOURCE = { kind: "tool", tool: "parcels__list", args: { door: "blue" } };

describe.skipIf(process.platform === "win32")("what a confined turn does to the person's pages", () => {
  it("what a page runs again and a deletion wait for the person's yes; its document does not; an ordinary turn waits for nothing", async () => {
    const s = await server();
    const pages = async () => ((await s.api("GET", `/api/bots/${s.bot}/artifacts`)).body.artifacts as any[]).map((one) => one.title).sort();
    const page = async (id: string) => (await s.api("GET", `/api/bots/${s.bot}/artifacts/${id}`)).body.artifact;

    const own = await s.says("Make my board.");
    const made = await own.call("artifacts", { tool: "save_artifact", args: { title: "Board", html: "<p>Board</p>" } });
    expect(made, JSON.stringify(made.body)).toMatchObject({ status: 201 });
    const board = made.body.artifact.id as string;
    await s.ends(own.threadId);
    expect(await s.waiting(own.threadId)).toEqual([]);

    const run = await s.mail();
    expect(run.restricted).toBe(true);
    const WAITS = { status: 202, body: { code: "waits_for_person" } };
    expect.soft(await run.call("artifacts", { tool: "update_artifact", args: { artifact_id: board, source: SOURCE, interval_seconds: 60, favorite: true } }), "a source on her page").toMatchObject(WAITS);
    expect.soft(await run.call("artifacts", { tool: "save_artifact", args: { title: "Parcels", html: "<p>Parcels</p>", source: SOURCE } }), "a new page with a source").toMatchObject(WAITS);
    expect.soft(await run.call("artifacts", { tool: "delete_page", args: { page_id: board } }), "a deletion").toMatchObject(WAITS);
    expect.soft(await run.call("artifacts", { tool: "delete_artifact", args: { artifact_id: board } }), "the same under its old name: the same card").toMatchObject(WAITS);
    // (soft: on a server that asks nothing, each of the four says so)
    // what waits for nothing: a read, a document, a page that runs nothing, and what no yes could save
    expect((await run.call("artifacts", { tool: "list_pages", args: {} })).status).toBe(200);
    expect((await run.call("artifacts", { tool: "update_artifact", args: { artifact_id: board, html: "<p>Board, read</p>" } })).status).toBe(200);
    expect((await run.call("artifacts", { tool: "save_artifact", args: { title: "Notes", html: "<p>Notes</p>" } })).status).toBe(201);
    expect((await run.call("artifacts", { tool: "update_artifact", args: { artifact_id: board, source: { kind: "nothing" } } })).status).toBe(400);
    expect((await run.call("artifacts", { tool: "update_artifact", args: { artifact_id: board, interval_seconds: 60 } })).status, "an interval with nothing to run").toBe(400);
    expect((await run.call("artifacts", { tool: "delete_page", args: { page_id: "art_none" } })).status).toBe(404);
    await s.ends(run.threadId);

    expect(await pages(), "nothing ran before her yes").toEqual(["Board", "Notes"]);
    expect(await page(board)).toMatchObject({ html: "<p>Board, read</p>", favorite: false });
    expect((await page(board)).source).toBeUndefined();
    expect((await page(board)).intervalSeconds).toBeUndefined();

    const cards = await s.waiting(run.threadId);
    expect(cards.map((row: any) => row.card.tool).sort()).toEqual(["delete_page", "update_artifact", "update_artifact"]);
    for (const row of cards) expect(row.confinedTurn).toBe(true);
    const of = (tool: string, words: string) => cards.find((row: any) => row.card.tool === tool && row.card.subtitle.includes(words) && String(row.card.toolInput).includes(words)).card.requestId as string;
    const first = cards.find((row: any) => row.card.subtitle.includes("Board") && row.card.subtitle.includes("parcels__list"));
    expect(first.card.subtitle, "the card says what would run, and how often").toContain("60 s");

    // a refusal leaves her page as it is
    expect((await s.respond(run.threadId, cards.find((row: any) => row.card.tool === "delete_page").card.requestId, "deny")).body).toMatchObject({ ok: true, outcome: "rejected" });
    expect(await pages()).toEqual(["Board", "Notes"]);
    // her yes does exactly what was asked
    expect((await s.respond(run.threadId, first.card.requestId, "allow")).body).toMatchObject({ ok: true, outcome: "allowed-once" });
    expect(await page(board)).toMatchObject({ source: SOURCE, intervalSeconds: 60, favorite: true });
    expect((await s.respond(run.threadId, of("update_artifact", "Parcels"), "allow")).status).toBe(200);
    expect(await pages()).toEqual(["Board", "Notes", "Parcels"]);

    // her own turn: at once, with no card
    const next = await s.says("Change my board.");
    expect(next.restricted).toBe(false);
    expect((await next.call("artifacts", { tool: "update_artifact", args: { artifact_id: board, source: { kind: "tool", tool: "parcels__count", args: {} }, interval_seconds: 120 } })).status).toBe(200);
    expect(await page(board)).toMatchObject({ source: { tool: "parcels__count" }, intervalSeconds: 120 });
    expect((await next.call("artifacts", { tool: "delete_page", args: { page_id: board } })).status).toBe(200);
    await s.ends(next.threadId);
    expect(await pages()).toEqual(["Notes", "Parcels"]);
    expect(await s.waiting(next.threadId)).toEqual([]);

    // a yes on a deletion asked by another email's run: the page goes then
    const again = await s.mail();
    const notes = ((await again.call("artifacts", { tool: "list_pages", args: {} })).body.pages as any[]).find((one) => one.title === "Notes").id as string;
    expect(await again.call("artifacts", { tool: "delete_page", args: { page_id: notes } })).toMatchObject(WAITS);
    await s.ends(again.threadId);
    const [card, ...more] = await s.waiting(again.threadId);
    expect(more).toEqual([]);
    expect(card.card.subtitle).toContain("Notes");
    expect((await s.respond(again.threadId, card.card.requestId, "allow")).status).toBe(200);
    expect(await pages()).toEqual(["Parcels"]);
  }, 300_000);
});
