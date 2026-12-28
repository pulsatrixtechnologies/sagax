import { join } from "node:path";
import { expect, it } from "vitest";
import { BOT_ACT_ROUTE_HEADER } from "../../shared/agent-tool-headers.ts";
import { startOrgServer } from "../testing/org-server-harness.ts";
import type { FakeOidcUser } from "../testing/fake-oidc-provider.ts";
import { PublishedPages } from "./published-pages.ts";

const owner: FakeOidcUser = { sub: "drawing-ada", email: "ada@example.test", name: "Ada", preferred_username: "ada", role: "employee" };
const editor: FakeOidcUser = { sub: "drawing-bo", email: "bo@example.test", name: "Bo", preferred_username: "bo", role: "employee" };

it("keeps both editors' gestures across a disconnect and enforces selection and revocation", async () => {
  const org = await startOrgServer({ user: owner });
  try {
    const a = await org.signIn(owner);
    const b = await org.signIn(editor);
    const ownerId = (await org.api("GET", "/api/config", a)).body.viewer.principalId;
    const editorId = (await org.api("GET", "/api/config", b)).body.viewer.principalId;
    expect(editorId).not.toBe(ownerId);
    const pages = new PublishedPages(join(org.home, ".sagax"));
    const made = pages.propose({ ownerId, botId: "b1", threadId: "t1", title: "Lake", kind: "html", content: "<p>Plan</p>" });
    if (!made.ok) throw new Error(made.error);
    const path = "/api/pages/" + made.page.id;
    const board = path + "/board";
    expect((await org.api("GET", board, b)).status).toBe(404);
    expect((await org.api("PATCH", path, a, { editors: [editorId] })).status).toBe(200);
    const create = (shapeId: string) => ({ kind: "create", id: "draw-" + shapeId, shapeId, baseVersion: 0, x: 0, y: 0 });
    const move = (shapeId: string) => ({ kind: "move", id: "move-" + shapeId, shapeId, baseVersion: 1, dx: 4, dy: 2 });
    const send = (who: typeof a, shape: string) => org.api("POST", board, who, { operations: [move(shape)] });
    expect((await org.api("POST", board, a, { operations: [create("box"), create("line")] })).status).toBe(200);
    const stream = await fetch(org.base + board, { headers: { cookie: b.cookie, accept: "text/event-stream" }, signal: AbortSignal.timeout(15000) });
    expect(stream.status).toBe(200);
    await stream.body!.cancel();
    const results = await Promise.all([send(a, "box"), send(b, "line")]);
    for (const result of results) expect(result.body.statuses).toEqual(["applied"]);
    expect((await send(b, "line")).body.statuses).toEqual(["duplicate"]);
    const remove = { kind: "delete", shapeId: "box", id: "erase", baseVersion: 2 };
    expect((await org.api("POST", board, b, { operations: [remove] }, { [BOT_ACT_ROUTE_HEADER]: "1" })).status).toBe(403);
    expect((await org.api("POST", board, b, { selection: ["line"], operations: [remove] })).body.statuses).toEqual(["outside"]);
    const both = { version: 2, x: 4, y: 2 };
    for (const who of [a, b]) expect((await org.api("GET", board, who)).body).toEqual({ revision: 4, shapes: { box: both, line: both } });
    expect((await org.api("PATCH", path, a, { editors: [] })).status).toBe(200);
    expect((await org.api("GET", board, b)).status).toBe(404);
    expect((await org.api("POST", board, b, { operations: [remove] })).status).toBe(404);
    expect((await org.api("GET", board, a)).body.revision).toBe(4);
  } finally {
    await org.close();
  }
}, 120_000);
