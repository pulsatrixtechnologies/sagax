import { afterEach, describe, expect, it, vi } from "vitest";
import { pageActionsFixture } from "../../scripts/capture/fixtures/page-actions/fixture.ts";
import { pageActionsDemo } from "../../src/gallery/page-actions/demo.ts";

const fixtures: ReturnType<typeof pageActionsFixture>[] = [];
function fixture(published = true) {
  const stack = pageActionsFixture(published);
  fixtures.push(stack);
  const base = `/api/pages/${stack.id}`;
  const run = (body: Record<string, unknown>, person?: string, botAct?: boolean, version = 1) => stack.request(`${base}/actions/run?version=${version}`, { method: "POST", body, person, botAct });
  const status = (requestId: string) => stack.request(`${base}/actions/status?version=1`, { method: "POST", body: { requestId } });
  const answer = (id: unknown) => stack.request(`${base}/data-approvals/${String(id)}`, { method: "POST", body: { answer: "once" } });
  return { ...stack, run, status, answer };
}

afterEach(() => fixtures.splice(0).forEach((entry) => entry.close()));

const original = "Imprimante du deuxième étage";
const request = { name: "renameTicket", rowId: 42, values: { summary: "Imprimante en réparation" }, expected: { summary: original }, requestId: "rename-ticket-0001", click: true };

describe("private published page actions", () => {
  it("requires the version's publication consent and a human owner", async () => {
    const f = fixture(false);
    expect(f.activate(false)).toMatchObject({ code: "action_consent" });
    expect(await f.run(request)).toMatchObject({ status: 403 });
    expect(f.calls()).toBe(0);
    expect(f.activate(true)).toMatchObject({ status: "published" });
    f.pages.update(f.id, { access: "org" });
    expect(await f.run(request, "person-b")).toMatchObject({ status: 403 });
    expect(await f.run(request, "person-a", true)).toMatchObject({ status: 403 });
    expect(await f.run({ ...request, click: false })).toMatchObject({ status: 400 });
    expect(await f.run({ ...request, rowId: 17 })).toMatchObject({ status: 400 });
    expect(await f.run({ ...request, values: { summary: "Title", status: "Closed" } })).toMatchObject({ status: 400 });
    expect(f.product.writes()).toBe(0);
    expect(f.turns()).toBe(0);
  });

  it("allows a permitted edit and returns a previous result for a duplicate click", async () => {
    const f = fixture();
    f.rule("allow");
    const [first, duplicate] = await Promise.all([f.run(request), f.run(request)]);
    expect([first, duplicate]).toContainEqual(expect.objectContaining({ body: expect.objectContaining({ state: "accepted" }) }));
    expect(await f.status(request.requestId)).toMatchObject({ body: { state: "accepted", current: request.values.summary } });
    expect(await f.run({ ...request, values: { summary: "Another title" } })).toMatchObject({ body: { state: "refused", reason: "request_id_reused" } });
    expect(f.product.writes()).toBe(1);
    expect(f.turns()).toBe(0);
  });

  it("opens a card for Ask and binds Allow once to one exact change", async () => {
    const f = fixture();
    f.rule("ask");
    const confirmation = await f.run(request);
    const approvalId = (confirmation?.body as { approvalId: string } | undefined)?.approvalId;
    expect(confirmation).toMatchObject({ status: 409, body: { code: "ask_first" } });
    expect(f.calls()).toBe(0);
    expect(await f.status(request.requestId)).toMatchObject({ body: { state: "pending", reason: "ask_first" } });
    expect(await f.answer(approvalId)).toMatchObject({ status: 200 });
    expect(await f.run({ ...request, values: { summary: "Other text" } })).toMatchObject({ body: { state: "refused", reason: "request_id_reused" } });
    expect(await f.run({ ...request, requestId: "rename-ticket-0002" })).toMatchObject({ status: 409 });
    expect(await f.run(request)).toMatchObject({ body: { state: "accepted" } });
    expect(f.product.writes()).toBe(1);
    expect(f.turns()).toBe(0);
  });

  it("keeps a declined card as the intention's final status", async () => {
    const f = fixture();
    f.rule("ask");
    const confirmation = await f.run(request);
    const approvalId = (confirmation?.body as { approvalId: string } | undefined)?.approvalId;
    expect(await f.request(`/api/pages/${f.id}/data-approvals/${approvalId}`, { method: "POST", body: { answer: "deny" } })).toMatchObject({ status: 200 });
    f.rule("allow");
    expect(await f.status(request.requestId)).toMatchObject({ body: { state: "refused", reason: "declined" } });
    expect(await f.run(request)).toMatchObject({ body: { state: "refused", reason: "declined" } });
    expect(f.product.writes()).toBe(0);
  });

  it("refuses when Deny takes effect while an approval card is open", async () => {
    const f = fixture();
    f.rule("ask");
    const confirmation = await f.run(request);
    expect(await f.answer((confirmation?.body as { approvalId: string } | undefined)?.approvalId)).toMatchObject({ status: 200 });
    f.rule("deny");
    expect(await f.run(request)).toMatchObject({ body: { state: "refused", reason: "person_rule" } });
    expect(f.product.writes()).toBe(0);
    expect(f.turns()).toBe(0);
  });

  it("shows a concurrent product edit and never overwrites it from a stale form", async () => {
    const f = fixture();
    f.product.changeDirectly(42, "summary", "Imprimante remplacée");
    expect(await f.run(request)).toMatchObject({ body: { state: "conflict", current: "Imprimante remplacée" } });
    expect(f.product.writes()).toBe(0);
    expect(f.turns()).toBe(0);
  });

  it("reconciles a dropped connector response by reading without repeating the write", async () => {
    const f = fixture();
    f.product.dropResponse();
    expect(await f.run(request)).toMatchObject({ body: { state: "unknown" } });
    expect(await f.run(request)).toMatchObject({ body: { state: "unknown", reason: "value_matches_after_loss", current: request.values.summary } });
    expect(f.product.writes()).toBe(1);
    expect(f.turns()).toBe(0);
  });

  it("keeps the previous live version until an expansion is explicitly published", async () => {
    const f = fixture();
    f.pages.setKeepUpdated(f.id, true);
    const expanded = pageActionsDemo().replace('"targets":[42]', '"targets":[42,43]');
    const propose = (content: string) => f.pages.propose({
      pageId: f.id, ownerId: "person-a", title: "Service", kind: "html", content, botId: "demo-bot", threadId: "demo-thread",
    });
    expect(propose(expanded)).toMatchObject({ ok: true, version: { n: 2, state: "proposed" } });
    expect(f.pages.get(f.id)?.currentVersion).toBe(1);
    expect(await f.run(request, undefined, false, 2)).toMatchObject({ status: 403 });
    expect(f.activate(false, 2)).toMatchObject({ code: "action_consent" });
    expect(f.activate(true, 2)).toMatchObject({ currentVersion: 2 });
    expect(await f.run(request)).toMatchObject({ status: 403 });
    expect(propose(pageActionsDemo())).toMatchObject({ ok: true, version: { n: 3, state: "published" } });
    expect(f.pages.get(f.id)?.currentVersion).toBe(3);
    expect(f.product.writes()).toBe(0);
  });

  it("updates time notes including an empty note", async () => {
    const f = fixture();
    const result = await f.run({
      ...request, requestId: "update-note-0000001", name: "updateTimeNote", rowId: 17,
      values: { notes: "" }, expected: { notes: "Vérification de la connexion au bureau." },
    });
    expect(result).toMatchObject({ body: { state: "accepted", current: "" } });
    expect(f.product.writes()).toBe(1);
  });

  it("never hands the product's or the transport's error text to the page", async () => {
    const marker = "SECRET-MARKER-9f3a";
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    try {
      const f = fixture();
      f.rule("allow");
      const answers = [
        { ok: true as const, isError: true, value: { ok: false, error: { code: marker, message: marker } } },
        { ok: false as const, code: "rpc_error" as const, error: marker },
        { ok: false as const, code: "unreachable" as const, error: marker },
      ];
      for (const [index, answer] of answers.entries()) {
        f.product.session.callExact = async () => answer;
        const write = await f.run({ ...request, requestId: `rename-ticket-err${index}0` });
        expect(JSON.stringify(write)).not.toContain(marker);
        expect(write?.body).toMatchObject({ state: expect.stringMatching(/refused|unknown/), reason: expect.any(String) });
        expect(write?.body).not.toHaveProperty("message");
        const read = await f.request(`/api/pages/${f.id}/actions/read?version=1`, { method: "POST", body: { name: "renameTicket", rowId: 42 } });
        expect(JSON.stringify(read)).not.toContain(marker);
        expect(read?.body).not.toHaveProperty("message");
      }
      // the detail stays in the server log
      expect(warn.mock.calls.some((call) => String(call[0]).includes(marker))).toBe(true);
    } finally {
      warn.mockRestore();
    }
  });
});
