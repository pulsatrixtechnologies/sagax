// The drawing several people and a bot share on one Page
// (server/pages/page-board.ts, server/routes/page-board.ts): the real route
// over a temporary store. Every read after a restart opens the files again.
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, onTestFinished } from "vitest";

import type { RequestAuth } from "../auth/request-auth.ts";
import { requiredScope } from "../auth/request-auth.ts";
import { confidentialPagePath } from "../backup/confidential-research-backup.ts";
import { PageBoards } from "../pages/page-board.ts";
import { attachPageLifecycle } from "../pages/page-lifecycle.ts";
import { PageLive } from "../pages/page-live.ts";
import { PublishedPages } from "../pages/published-pages.ts";
import { BOT_ACT_ROUTE_HEADER } from "../../shared/agent-tool-headers.ts";
import { PAGE_LIMITS } from "../../shared/published-pages.ts";
import { policyFor } from "../tools/tool-policy.ts";
import { createPublishedPageRoutes } from "./published-pages.ts";
import { PASS, type RouteContext } from "./table.ts";

const create = (shapeId: string, x: number) => ({ id: `create-${shapeId}`, kind: "create", shapeId, baseVersion: 0, x, y: 0 }) as const;
const move = (id: string, shapeId: string, dx: number, baseVersion = 1) => ({ id, kind: "move", shapeId, baseVersion, dx, dy: 0 }) as const;
const remove = (id: string, shapeId: string, baseVersion = 1) => ({ id, kind: "delete", shapeId, baseVersion }) as const;

function world() {
  const dir = mkdtempSync(join(tmpdir(), "sagax-board-"));
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
  const pages = new PublishedPages(dir, () => 1_800_000_000_000);
  const made = pages.propose({ botId: "bot1", threadId: "t1", title: "Plan", kind: "html", content: "plan", ownerId: "pr_ada" });
  if (!made.ok) throw new Error(made.error);
  const pageId = made.page.id;
  pages.setEditors(pageId, ["pr_bo"], "pr_ada");
  const live = new PageLive();
  const { pageBoards: boards } = attachPageLifecycle(dir, { onChange: () => () => {} }, pages, () => false, live);
  const open = () => new PageBoards(join(dir, "published-pages"), pages, live);
  const routes = createPublishedPageRoutes({
    pages, boards, live,
    boardBot: () => ({ name: "Pico", ask: async () => JSON.stringify([[[0,0],[10,0],[20,20]],[[0,0],[10,0],[20,20]]]) }),
    owner: (who) => who.kind === "session" ? who.session.principalId : undefined,
    isPerson: () => true,
    origin: () => "http://127.0.0.1",
    reachable: () => true,
    reader: (who) => who.kind === "session" && who.session.principalId ? { principalId: who.session.principalId, computerOwner: false } : null,
  });
  const call = async (principalId: string, method: string, path = "board", body?: unknown, beforeBody?: () => void, headers: Record<string, string> = {}) => {
    const sent: { status: number; body: any }[] = [];
    const frames: string[] = [];
    const url = new URL(`http://x/api/pages/${pageId}/${path}`);
    const res = { setHeader() {}, writeHead(status: number) { sent.push({ status, body: null }); }, write(frame: string) { frames.push(frame); return true; }, end() {}, on() {} };
    const result = await routes({
      req: { headers, on() {} } as unknown as IncomingMessage,
      res: res as unknown as ServerResponse,
      url, path: url.pathname, method,
      auth: { kind: "session", via: "cookie", scopes: ["client"], session: { principalId } } as unknown as RequestAuth,
      json: ((_res: unknown, status: number, payload: unknown) => { sent.push({ status, body: payload }); }) as RouteContext["json"],
      readBody: (async () => { beforeBody?.(); return body; }) as RouteContext["readBody"],
    });
    return { result, frames, status: sent[0]?.status, body: sent[0]?.body };
  };
  const edit = (who: string, ...operations: unknown[]) => call(who, "POST", "board", { operations });
  return { dir, pages, pageId, boards, open, live, call, edit };
}

/** A box and an arrow, both at version 1. */
async function drawn() {
  const w = world();
  expect((await w.edit("pr_ada", create("box", 10), create("arrow", 50))).body.statuses).toEqual(["applied", "applied"]);
  return w;
}

describe("a shared drawing", () => {
  it("keeps two edits made at the same time, for both editors and after a refresh", async () => {
    const w = await drawn();
    const ada = await w.call("pr_ada", "GET", "live");
    const bo = await w.call("pr_bo", "GET", "live");
    expect([ada.status, bo.status]).toEqual([200, 200]);
    const [first, second] = await Promise.all([w.edit("pr_ada", move("a1", "box", 4)), w.edit("pr_bo", move("b1", "arrow", -3))]);
    expect([first.body.statuses, second.body.statuses]).toEqual([["applied"], ["applied"]]);
    // both open editors are told to read the drawing again, with nothing of it in the event
    for (const editor of [ada, bo]) expect(editor.frames.filter((frame) => frame === "event: board\ndata: {}\n\n")).toHaveLength(2);

    const shapes = { box: { version: 2, x: 14, y: 0 }, arrow: { version: 2, x: 47, y: 0 } };
    for (const who of ["pr_ada", "pr_bo"]) expect((await w.call(who, "GET")).body).toEqual({ revision: 4, shapes });
    expect(w.open().read(w.pageId)).toMatchObject({ ok: true, board: { revision: 4, shapes } });
  });

  it("answers a retry and a competing edit without changing the drawing or waking the editors", async () => {
    const w = await drawn();
    await w.edit("pr_ada", move("a1", "box", 4));
    const { frames } = await w.call("pr_ada", "GET", "live");
    const late = await w.edit("pr_bo", move("a1", "box", 4), move("b1", "box", 9));
    expect(late.body).toMatchObject({ statuses: ["duplicate", "conflict"], revision: 3, shapes: { box: { version: 2, x: 14, y: 0 } } });
    expect(frames.join("")).not.toContain("event: board");
  });

  it("lets the bot change the selected shapes only", async () => {
    const w = await drawn();
    const { frames } = await w.call("pr_bo", "GET", "live");
    const answer = w.boards.editSelection(w.pageId, ["box"], [move("s1", "box", 5), move("s2", "arrow", 5), remove("s3", "arrow"), create("extra", 0)]);
    expect(answer).toMatchObject({ ok: true, statuses: ["applied", "outside", "outside", "outside"] });
    expect(w.open().read(w.pageId)).toMatchObject({ board: { revision: 3 } });
    expect((await w.call("pr_ada", "GET")).body.shapes).toEqual({ box: { version: 2, x: 15, y: 0 }, arrow: { version: 1, x: 50, y: 0 } });
    // nothing selected is nothing to change
    expect(w.boards.editSelection(w.pageId, [], [move("s4", "box", 5, 2)])).toMatchObject({ statuses: ["outside"] });
    expect(frames.filter((frame) => frame.startsWith("event: board"))).toHaveLength(1);
  });

  it("does not let a bot go around the selection through its person's own route", async () => {
    const w = await drawn();
    const act = { [BOT_ACT_ROUTE_HEADER]: "1" };
    const refused = await w.call("pr_ada", "POST", "board", { operations: [move("s1", "arrow", 5)] }, undefined, act);
    expect(refused).toMatchObject({ status: 403, body: { code: "selection_only" } });
    expect(policyFor("POST", `/api/pages/${w.pageId}/board`).defaultEnabled).toBe(false);
    // it may still look at the drawing
    expect((await w.call("pr_ada", "GET", "board", undefined, undefined, act)).body.revision).toBe(2);
  });

  it("does not bring a deleted shape back when the bot answers late, even after a restart", async () => {
    const w = await drawn();
    await w.edit("pr_ada", remove("a1", "box"));
    const late = w.open().editSelection(w.pageId, ["box"], [move("s1", "box", 5), { ...create("box", 10), id: "s2" }]);
    expect(late).toMatchObject({ ok: true, statuses: ["conflict", "conflict"] });
    expect((await w.call("pr_bo", "GET")).body.shapes).toEqual({ arrow: { version: 1, x: 50, y: 0 } });
  });
});

describe("who reaches a drawing, and what is kept", () => {
  it("answers anyone who may not edit the Page as a missing one", async () => {
    const w = await drawn();
    for (const method of ["GET", "POST"]) expect(await w.call("pr_cy", method, "board", { operations: [remove("c1", "box")] })).toMatchObject({ status: 404 });
    expect((await w.call("pr_cy", "GET", "live")).status).toBe(404);
    // an editor removed while the request was arriving writes nothing
    const removed = await w.call("pr_bo", "POST", "board", { operations: [remove("b1", "box")] }, () => { w.pages.setEditors(w.pageId, [], "pr_ada"); });
    expect(removed.status).toBe(404);
    expect((await w.call("pr_ada", "GET")).body.revision).toBe(2);
    expect((await w.call("pr_ada", "PUT")).result).toBe(PASS);
    for (const method of ["GET", "POST"]) expect(requiredScope(method, `/api/pages/${w.pageId}/board`, {})).toBe("client");
  });

  it("stops sending drawing changes to a removed draft editor", async () => {
    const w = await drawn();
    const { frames } = await w.call("pr_bo", "GET", "live");
    w.pages.setEditors(w.pageId, [], "pr_ada");
    await w.edit("pr_ada", move("a1", "box", 4));
    expect(frames.join("")).not.toContain("event: board");
    expect(w.live.isOpen(w.pageId, "pr_bo")).toBe(false);
  });

  it("refuses a body that is not a list of operations and applies none of it", async () => {
    const w = await drawn();
    const good = move("a1", "box", 4);
    for (const bad of [{ ...good, dx: "4" }, { ...good, dx: 1e300 }, { ...good, kind: "paint" }, { ...good, shapeId: "" }, { ...good, baseVersion: -1 }, { ...create("new", 1), baseVersion: 2 }, null]) {
      expect(await w.edit("pr_ada", good, bad)).toMatchObject({ status: 400, body: { code: "bad_body" } });
    }
    expect((await w.call("pr_ada", "POST", "board", null)).status).toBe(400);
    expect((await w.call("pr_ada", "GET")).body.revision).toBe(2);
  });

  it("counts in the Page's room and leaves with the Page", async () => {
    const w = await drawn();
    const file = join(w.dir, "published-pages", w.pageId, "board.json");
    expect(w.boards.bytes(w.pageId)).toBe(readFileSync(file).length);
    expect(confidentialPagePath(`published-pages/${w.pageId}/board.json`, new Set([w.pageId]))).toBe(true);
    w.pages.countKeptBytes(() => PAGE_LIMITS.bytesPerOwner);
    expect(await w.edit("pr_ada", move("a1", "box", 4))).toMatchObject({ status: 409, body: { code: "owner_full" } });
    expect((await w.call("pr_ada", "GET")).body.revision).toBe(2);
    await w.pages.drop(w.pageId);
    expect(() => readFileSync(file)).toThrow();
    expect(w.boards.editSelection(w.pageId, ["box"], [move("s1", "box", 5)])).toMatchObject({ ok: false, status: 404 });
  });

  it("never replaces a drawing it cannot read with an empty one", async () => {
    const w = await drawn();
    const file = join(w.dir, "published-pages", w.pageId, "board.json");
    writeFileSync(file, "{ cut");
    expect(await w.call("pr_ada", "GET")).toMatchObject({ status: 409, body: { code: "board_unreadable" } });
    expect(await w.edit("pr_ada", create("new", 1))).toMatchObject({ status: 409, body: { code: "board_unreadable" } });
    expect(readFileSync(file, "utf8")).toBe("{ cut");
  });
});

it("previews without writing, accepts only selected strokes and refuses a stale batch", async () => {
  const { edit, call } = world();
  const stroke = { type: "stroke", points: [[0, 0], [20, 20]] };
  const ids = ["first", "second", "other"];
  await edit("pr_ada", ...ids.map(id => ({ ...create(id, 0), art: stroke })));
  const selection = ["first", "second"];
  const post = (body: unknown) => call("pr_ada", "POST", "board", body);
  const proposal = await post({ selection, request: "Bend both lines" });
  expect(proposal.status).toBe(200);
  expect(proposal.body.operations).toHaveLength(2);
  // Refusal discards the preview without a write.
  expect((await call("pr_bo", "GET")).body.revision).toBe(3);
  const again = await post({ selection, request: "Bend both lines" });
  await edit("pr_bo", move("m", "second", 5));
  expect((await post({ selection, operations: again.body.operations })).body.revision).toBe(4);
  const fresh = await post({ selection, request: "Bend both lines" });
  const accepted = await post({ selection, operations: [...fresh.body.operations, move("bad", "other", 8)] });
  expect(accepted.body.shapes.other.x).toBe(0);
  expect(accepted.body.shapes.first.art.points[1]).toEqual([10, 0]);
  expect(accepted.body.revision).toBe(6);
});

it("keeps drawing presence separate and identifies who moved a reviewed stroke", async () => {
  const w = world();
  const enter = (who: string) => w.call(who, "GET", "board", undefined, undefined, { accept: "text/event-stream" });
  const ada = await enter("pr_ada");
  await enter("pr_bo");
  const reader = await w.call("pr_ada", "GET", "live");
  expect(ada.frames.join("")).toContain("pr_bo");
  expect(reader.frames.join("")).not.toContain("pr_bo");
  await w.edit("pr_ada", create("road", 0));
  await w.edit("pr_bo", move("west", "road", -1));
  expect(ada.frames.at(-1)).toContain('"movedBy":"pr_bo"');
  expect(ada.frames.at(-1)).toContain('"road"');
});

it("removes the drawing with its owner's pages on account erasure", async () => {
  const w = await drawn();
  expect(w.boards.bytes(w.pageId)).toBeGreaterThan(0);
  w.pages.forgetPerson("pr_ada");
  expect(w.boards.bytes(w.pageId)).toBe(0);
});

it("stops board events and cursors for removed editors while the owner stays connected", async () => {
  const w = await drawn();
  const enter = (who: string) => w.call(who, "GET", "board", undefined, undefined, { accept: "text/event-stream" });
  const owner = await enter("pr_ada");
  const editor = await enter("pr_bo");
  w.pages.setEditors(w.pageId, [], "pr_ada");
  await w.call("pr_ada", "POST", "board", { cursor: [[3, 4]] });
  await w.edit("pr_ada", move("a1", "box", 4));
  expect(editor.frames.join("")).not.toMatch(/event: (cursor|board)/);
  expect(owner.frames.join("")).toContain("event: cursor");
  expect(owner.frames.join("")).toContain("event: board");
});

it("refreshes the open board for a direct selection edit and closes it on deletion", async () => {
  const w = await drawn();
  const owner = await w.call("pr_ada", "GET", "board", undefined, undefined, { accept: "text/event-stream" });
  w.boards.editSelection(w.pageId, ["box"], [move("s1", "box", 5)]);
  expect(owner.frames.filter(frame => frame.startsWith("event: board"))).toHaveLength(1);
  w.pages.forgetPerson("pr_ada");
  expect(w.live.isOpen("board:" + w.pageId, "pr_ada")).toBe(false);
});

it("refuses a new shape even when a selection names its prospective id", async () => {
  const w = await drawn();
  const result = await w.call("pr_bo", "POST", "board", {
    selection: ["extra"], operations: [create("extra", 1)],
  });
  expect(result.body).toMatchObject({ statuses: ["conflict"], revision: 2 });
  expect(w.open().read(w.pageId)).toMatchObject({ board: { revision: 2 } });
});
