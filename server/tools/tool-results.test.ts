import { describe, expect, it } from "vitest";
import { ToolResults, TOOL_RESULT_MAX_CHARS, TOOL_RESULT_PREVIEW_CHARS, TOOL_RESULT_QUERY_MAX_CHARS } from "./tool-results.ts";

const owner = { botId: "a", threadId: "chat" };

describe("temporary agent tool results", () => {
  it("pages losslessly across emoji boundaries and redacts before retaining", () => {
    const results = new ToolResults();
    const secret = `sk-test-${"s".repeat(30)}`;
    const text = `${"a".repeat(15_999)}🌱${"b".repeat(18_000)} ${secret}`;
    const saved = results.save(owner, text);
    let reconstructed = "";
    let offset = 0;
    while (offset < saved.length) {
      const page = results.read(owner, saved.id, offset)!;
      expect(Buffer.from(page.text).toString()).toBe(page.text);
      expect(page.text.length).toBeLessThanOrEqual(TOOL_RESULT_PREVIEW_CHARS);
      reconstructed += page.text;
      expect(page.nextOffset).toBeGreaterThan(offset);
      offset = page.nextOffset;
    }
    expect(reconstructed).toBe(text.replace(secret, `«redacted ${secret.length} chars»`));
    expect(results.read(owner, saved.id, 16_000)?.offset).toBe(15_999);
    expect(results.read(owner, saved.id, saved.length)?.text).toBe("");
  });

  it("scopes reads to both the bot and conversation, including room speakers", () => {
    const results = new ToolResults();
    const saved = results.save(owner, "private result");
    expect(results.read({ ...owner, botId: "peer" }, saved.id, 0)).toBeNull();
    expect(results.read({ ...owner, threadId: "sibling" }, saved.id, 0)).toBeNull();
    expect(results.read(owner, saved.id, 0)?.text).toBe("private result");
    expect(results.read(owner, "../chat", 0)).toBeNull();
    for (const offset of [-1, 0.5, Infinity, NaN, 10_000]) expect(results.read(owner, saved.id, offset)).toBeNull();
  });

  it("keeps a result for the life of its thread, not for an hour (#5657)", () => {
    const results = new ToolResults();
    const saved = results.save(owner, "held while the conversation lives");
    // Nothing on the entry can expire: retention is the thread, not a clock,
    // and a read renews nothing because there is nothing to renew.
    const second = results.save(owner, "second");
    expect(results.read(owner, saved.id, 0)?.text).toBe("held while the conversation lives");
    expect(results.read(owner, second.id, 0)?.text).toBe("second");
    expect(results.read(owner, saved.id, 0)).not.toHaveProperty("expiresAt");
    // The thread ends: what was held for it goes, its neighbours stay.
    const sibling = { ...owner, threadId: "other" };
    const neighbour = results.save(sibling, "sibling thread");
    expect(results.dropThread(owner.threadId)).toEqual({ dropped: 2 });
    expect(results.read(owner, saved.id, 0)).toBeNull();
    expect(results.read(sibling, neighbour.id, 0)?.text).toBe("sibling thread");
    expect(results.dropThread(owner.threadId)).toEqual({ dropped: 0 });
    // A restart starts empty: this was never another history store.
    expect(new ToolResults().read(owner, saved.id, 0)).toBeNull();
  });

  it("marks storage truncation rather than claiming the whole result survives", () => {
    const results = new ToolResults();
    const saved = results.save(owner, `${"x".repeat(TOOL_RESULT_MAX_CHARS - 1)}🌱tail`);
    expect(saved).toMatchObject({ truncated: true, length: TOOL_RESULT_MAX_CHARS - 1 });
    expect(results.save(owner, "already cut upstream", true).truncated).toBe(true);
    expect(results.read(owner, saved.id, 0)?.truncated).toBe(true);
  });

  it("evicts the owner's oldest entries before neighbours and bounds total count", () => {
    const results = new ToolResults();
    const other = { ...owner, botId: "other" };
    const neighbour = results.save(other, "neighbour");
    const first = results.save(owner, "first");
    for (let i = 0; i < 16; i++) results.save(owner, String(i));
    expect(results.read(owner, first.id, 0)).toBeNull();
    expect(results.read(other, neighbour.id, 0)).not.toBeNull();
    for (let i = 0; i < 128; i++) results.save({ botId: String(i), threadId: "new" }, "small");
    expect(results.read(other, neighbour.id, 0)).toBeNull();
  });

  it("bounds owner and global UTF-8 bytes, not just the number of entries", () => {
    const results = new ToolResults();
    const text = "界".repeat(TOOL_RESULT_MAX_CHARS);
    const first = results.save(owner, text);
    for (let i = 0; i < 5; i++) results.save(owner, text);
    expect(results.read(owner, first.id, 0)).toBeNull();
    const oldest = results.save({ botId: "global", threadId: "old" }, text);
    for (let i = 0; i < 43; i++) results.save({ botId: "global", threadId: String(i) }, text);
    expect(results.read({ botId: "global", threadId: "old" }, oldest.id, 0)).toBeNull();
  });
});

/** #5657: the model queries the held result instead of paging it blind. */
describe("querying a saved result (#5657)", () => {
  /** Wide enough that one answer needs two pages: 70 x 303 characters. */
  const roster = { bots: Array.from({ length: 70 }, (_, i) => ({ id: `bot-${i}`, name: `Roster-${i}`, title: "t".repeat(300) })), total: 70 };

  /** An answer, or a test failure naming its refusal. */
  const asked = (results: ToolResults, id: string, expression: string, offset?: number) => {
    const out = results.query(owner, id, expression, offset);
    if (!out) throw new Error(`saved result ${id} was not held for this owner`);
    if ("refusal" in out) throw new Error(`query refused: ${out.refusal}`);
    return out;
  };
  /** A refusal, or a test failure naming the answer that came instead. */
  const refused = (results: ToolResults, id: string, expression: string, offset?: number) => {
    const out = results.query(owner, id, expression, offset);
    if (!out || !("refusal" in out)) throw new Error(`query answered: ${JSON.stringify(out).slice(0, 160)}`);
    return out.refusal;
  };

  it("answers a JMESPath selection with only the part it selected", () => {
    const results = new ToolResults();
    const saved = results.save(owner, JSON.stringify(roster));
    const page = asked(results, saved.id, "bots[0:3].{id: id, name: name}");
    expect(JSON.parse(page.text)).toEqual([{ id: "bot-0", name: "Roster-0" }, { id: "bot-1", name: "Roster-1" }, { id: "bot-2", name: "Roster-2" }]);
    expect(page).toMatchObject({ id: saved.id, query: "bots[0:3].{id: id, name: name}", offset: 0, truncated: false });
    expect(JSON.parse(asked(results, saved.id, "length(bots)").text)).toBe(70);
    // One narrow query costs the model far less than the preview it replaced.
    expect(page.text.length).toBeLessThan(results.read(owner, saved.id, 0)!.text.length);
  });

  it("pages an answer wider than a preview, naming where the next page starts", () => {
    const results = new ToolResults();
    const saved = results.save(owner, JSON.stringify(roster));
    const first = asked(results, saved.id, "bots[].title");
    expect(first.length).toBeGreaterThan(TOOL_RESULT_PREVIEW_CHARS);
    expect(first.text.length).toBe(TOOL_RESULT_PREVIEW_CHARS);
    const rest = asked(results, saved.id, "bots[].title", first.nextOffset);
    expect(rest.offset).toBe(first.nextOffset);
    expect(JSON.parse(first.text + rest.text)).toEqual(roster.bots.map((bot) => bot.title));
    expect(rest.nextOffset).toBe(rest.length);
    expect(asked(results, saved.id, "bots[].title", rest.length).text).toBe("");
  });

  it("refuses in words the model can act on", () => {
    const results = new ToolResults();
    const json = results.save(owner, JSON.stringify(roster));
    const prose = results.save(owner, "total 4\ndrwxr-xr-x  12 root root 3840 Nov 29 06:00 work");
    expect(refused(results, json.id, "bots[?name")).toContain("Invalid JMESPath query");
    expect(refused(results, json.id, "bots[?name")).toMatch(/is object\{bots, total\}; bots: 70 items\{id, name, title\}/);
    expect(refused(results, json.id, "missing[].id")).toContain("selected nothing");
    expect(refused(results, prose.id, "bots[0]")).toContain("is not JSON");
    expect(refused(results, prose.id, "bots[0]")).toContain("offset");
    expect(refused(results, json.id, "   ")).toContain("keys(@)");
    expect(refused(results, json.id, `"${"q".repeat(TOOL_RESULT_QUERY_MAX_CHARS + 1)}"`)).toContain(`${TOOL_RESULT_QUERY_MAX_CHARS} characters`);
    const wide = asked(results, json.id, "bots[].title");
    expect(refused(results, json.id, "bots[].title", wide.length + 1)).toContain("past its end");
  });

  it("scopes a query to the owning bot and conversation, and cannot return a redacted secret", () => {
    const results = new ToolResults();
    const secret = `sk-test-${"s".repeat(30)}`;
    const saved = results.save(owner, JSON.stringify({ token: secret, items: [{ id: 1 }, { id: 2 }] }));
    expect(results.query({ ...owner, botId: "peer" }, saved.id, "items")).toBeNull();
    expect(results.query({ ...owner, threadId: "sibling" }, saved.id, "items")).toBeNull();
    expect(results.query(owner, "r-00000000-0000-4000-8000-000000000009", "items")).toBeNull();
    const token = asked(results, saved.id, "token");
    expect(token.text).not.toContain(secret);
    expect(token.text).toContain("redacted");
    expect(asked(results, saved.id, "items[].id").text).toBe("[1,2]");
  });

  it("stops answering a query once its thread is gone", () => {
    const results = new ToolResults();
    const saved = results.save(owner, JSON.stringify(roster));
    expect(results.dropThread(owner.threadId)).toEqual({ dropped: 1 });
    expect(results.query(owner, saved.id, "length(bots)")).toBeNull();
  });
});

/** Review of #5708: a teammate's long report is held under its assignment's
 * own id, once, and comes back from the runtime after a restart. */
describe("a result held under its own id", () => {
  const reportId = "r-11111111-1111-4111-8111-111111111111";

  it("takes one entry however often it is held again, so the conversation's other results stay", () => {
    const results = new ToolResults();
    const others = Array.from({ length: 15 }, (_, at) => results.save(owner, `other result ${at}`).id);
    for (let resume = 0; resume < 20; resume++) {
      expect(results.saveAs(owner, reportId, `the whole report, resume ${resume}`)).toMatchObject({ id: reportId });
    }
    expect(results.read(owner, reportId, 0)?.text).toBe("the whole report, resume 19");
    for (const id of others) expect(results.read(owner, id, 0)).not.toBeNull();
  });

  it("never takes over another owner's id, and takes only the id shape tool_result_read reads", () => {
    const results = new ToolResults();
    results.saveAs(owner, reportId, "the requester's report");
    expect(results.saveAs({ ...owner, botId: "peer" }, reportId, "someone else's text")).toBeNull();
    expect(results.read(owner, reportId, 0)?.text).toBe("the requester's report");
    expect(results.saveAs(owner, "as_1", "text")).toBeNull();
    expect(results.saveAs(owner, "../chat", "text")).toBeNull();
  });

  it("after a restart, reads the text again from its source, for its owner only, masked like any held result", () => {
    const secret = `sk-test-${"s".repeat(30)}`;
    const asked: Array<{ owner: { botId: string; threadId: string }; id: string }> = [];
    const restarted = new ToolResults({
      restore: (who, id) => {
        asked.push({ owner: who, id });
        return who.botId === owner.botId && who.threadId === owner.threadId && id === reportId
          ? `head ${"m".repeat(20_000)} key ${secret} tail`
          : undefined;
      },
    });
    const middle = restarted.read(owner, reportId, 5);
    expect(middle?.text.startsWith("mmm")).toBe(true);
    expect(middle?.length).toBe(`head ${"m".repeat(20_000)} key «redacted ${secret.length} chars» tail`.length);
    const query = restarted.query(owner, reportId, "length(@)");
    expect(query).toMatchObject({ refusal: expect.stringContaining("is not JSON") });
    const end = restarted.read(owner, reportId, 20_000);
    expect(end?.text).toContain("«redacted");
    expect(end?.text).not.toContain(secret);
    // Asked once: the rebuilt text is held again.
    expect(asked).toHaveLength(1);
    expect(restarted.read({ ...owner, threadId: "sibling" }, reportId, 0)).toBeNull();
    expect(restarted.read(owner, "r-00000000-0000-4000-8000-000000000009", 0)).toBeNull();
    const failing = new ToolResults({ restore: () => { throw new Error("store closed"); } });
    expect(failing.read(owner, reportId, 0)).toBeNull();
  });
});
