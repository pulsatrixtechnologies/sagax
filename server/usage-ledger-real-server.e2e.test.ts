// #10557: the usage ledger books a successful direct turn under the model that
// really ran it, read back from the ledger on disk. A bus subscriber registered
// before handleTurnCompleted (limitFailover.turnSucceeded) clears the dispatch
// entry first, so a turn on the conversation's own model, or on Auto's pick
// while its bot is pinned, has no dispatch left to read.
// Synthetic fixtures only: a local HTTP stand-in and made-up model names.
import { createServer } from "node:http";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it, beforeAll, afterAll, describe } from "vitest";
import { launchVerificationServer, runControlOmb } from "../scripts/control-omb.ts";

const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");
let f: any, upstream: any, fail = false;
const got: any[] = [];
const api = async (method: string, path: string, body?: unknown, loose = false) => {
  const r = await fetch(f.info.url + path, { method, headers: { "content-type": "application/json", origin: f.info.url }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  const j = await r.json() as any;
  if (loose) return { status: r.status, body: j };
  expect(r.ok, `${method} ${path} ${JSON.stringify(j).slice(0, 400)}`).toBe(true);
  return j;
};
const control = (...a: string[]) => runControlOmb([...a, "--url", f.info.url]) as any;
function ledger(threadId: string): any[] {
  const out: any[] = [];
  const walk = (dir: string) => { for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) { if (/usage/i.test(e.name)) walk(p); } else if (e.name.endsWith(".jsonl") && /usage/i.test(p)) for (const l of readFileSync(p, "utf8").split("\n")) if (l.trim()) { try { const r = JSON.parse(l); if (r.threadId === threadId) out.push(r); } catch {} }
  } };
  walk(f.info.dataDir);
  return out;
}
const attach = async (text: string) => {
  const up = await fetch(f.info.url + "/api/attachments", { method: "POST", headers: { "content-type": "image/png" }, body: new Uint8Array(PNG) });
  const { path } = await up.json() as any;
  return `${text}\n\n<attached-image path="${path}" name="tiny.png" />`;
};
beforeAll(async () => {
  upstream = createServer(async (req, res) => {
    if (req.url === "/v1/models") { res.setHeader("content-type", "application/json"); res.end(JSON.stringify({ data: [
      { id: "sight-model", input_modalities: ["text", "image"], context_length: 64000 }, { id: "words-model", input_modalities: ["text"] }, { id: "quiet-model" } ] })); return; }
    let body = ""; for await (const c of req) body += c;
    if (!body.trim()) { res.writeHead(404); res.end("{}"); return; }
    const q = JSON.parse(body); got.push(q);
    if (fail) { res.writeHead(400, { "content-type": "application/json" }); res.end(JSON.stringify({ error: { message: "fixture refusal" } })); return; }
    if (!q.stream) { res.setHeader("content-type", "application/json"); res.end(JSON.stringify({ choices: [{ index: 0, message: { role: "assistant", content: "[]" }, finish_reason: "stop" }] })); return; }
    res.writeHead(200, { "content-type": "text/event-stream" });
    res.end(`data: ${JSON.stringify({ choices: [{ index: 0, delta: { content: "I see a dot." }, finish_reason: "stop" }], usage: { prompt_tokens: 77, completion_tokens: 5 } })}\n\ndata: [DONE]\n\n`);
  });
  await new Promise<void>((r) => upstream.listen(0, "127.0.0.1", r));
  f = await launchVerificationServer();
  await api("PATCH", "/api/config", { openaiCompat: { key: "synthetic-fixture-key", url: `http://127.0.0.1:${upstream.address().port}/v1`, model: "sight-model" } });
  await api("POST", "/api/instances/openaiCompat/refresh-models", {});
}, 500_000);
afterAll(async () => { await f?.close(); upstream?.closeAllConnections(); upstream?.close(); });

const settleRow = async (thread: string, n = 1) => { await expect.poll(() => ledger(thread).length, { timeout: 60000 }).toBeGreaterThanOrEqual(n); await new Promise((r) => setTimeout(r, 800)); return ledger(thread); };
const newBot = async (name: string) => (await control("new-bot", "--name", name)).bot;

describe("the real server's usage ledger books the turn that ran (#10557)", () => {
  it("text-only refused as photo model, sight and quiet accepted", async () => {
    const bot = await newBot("Check");
    const say = async (model: string) => (await api("PATCH", `/api/bots/${bot.id}`, { imageModelSelection: { instanceId: "openaiCompat", model } }, true)).status;
    expect({ words: await say("words-model"), sight: await say("sight-model"), quiet: await say("quiet-model") }).toEqual({ words: 400, sight: 200, quiet: 200 });
  }, 150_000);
  const show = (rows: any[]) => JSON.stringify(rows.map((r) => [r.instanceId, r.driverKind, r.model, r.input, r.output, r.trigger?.kind, r.outcome?.kind]));
  const compatBot = async (name: string, photo: any, model = "quiet-model") => {
    const bot = await newBot(name);
    await control("set-model", "--bot", bot.id, "--instance", "openaiCompat", "--model", model);
    await api("PATCH", `/api/bots/${bot.id}`, { approvalMode: "ask" }); await api("PATCH", `/api/bots/${bot.id}/tasks/${bot.activeTaskId}`, { approvalMode: "ask" });
    if (photo) await api("PATCH", `/api/bots/${bot.id}`, { imageModelSelection: photo });
    return bot;
  };
  const ran = () => got.filter((q) => q.stream).map((q) => q.model);
  it("P1 same engine, photo turn ok", async () => {
    const bot = await compatBot("P1", { instanceId: "openaiCompat", model: "sight-model" });
    const n = ran().length;
    await control("send", "--bot", bot.id, "--task", bot.activeTaskId, "--text", await attach("What is this?"));
    const rows = await settleRow(bot.activeTaskId);
    process.stderr.write(`P1 ran=${ran().slice(n)} booked=${show(rows)}\n`);
    expect(ran().slice(n)).toContain("sight-model");
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ instanceId: "openaiCompat", model: "sight-model" });
  }, 150_000);
  it.skip("P2 other engine, photo turn ok", async () => {
    const bot = await compatBot("P2", { instanceId: "claude", model: "claude-opus-5-6" });
    const n = ran().length;
    await control("send", "--bot", bot.id, "--task", bot.activeTaskId, "--text", await attach("What is this?"));
    const rows = await settleRow(bot.activeTaskId);
    process.stderr.write(`P2 compat ran=[${ran().slice(n)}] booked=${show(rows)}\n`);
    expect(ran().slice(n)).toEqual([]);
    expect(rows[0]).toMatchObject({ instanceId: "claude", model: "claude-opus-5-6" });
  }, 150_000);
  it("P3 same engine, photo turn fails", async () => {
    const bot = await compatBot("P3", { instanceId: "openaiCompat", model: "sight-model" });
    const n = ran().length; fail = true;
    try {
      await control("send", "--bot", bot.id, "--task", bot.activeTaskId, "--text", await attach("What is this?"));
      const rows = await settleRow(bot.activeTaskId);
      process.stderr.write(`P3 ran=${ran().slice(n)} booked=${show(rows)}\n`);
      expect(rows[0]).toMatchObject({ instanceId: "openaiCompat", model: "sight-model" });
    } finally { fail = false; }
  }, 150_000);
  it("P4 plain turn", async () => {
    const bot = await compatBot("P4", null);
    await control("send", "--bot", bot.id, "--task", bot.activeTaskId, "--text", "Hello there");
    const rows = await settleRow(bot.activeTaskId);
    process.stderr.write(`P4 booked=${show(rows)}\n`);
    expect(rows).toHaveLength(1); expect(rows[0]).toMatchObject({ model: "quiet-model" });
  }, 150_000);
  const autoBot = async (name: string) => {
    const bot = await newBot(name);
    const all = (await api("GET", "/api/bots")).bots.find((b: any) => b.id === bot.id);
    await api("PATCH", `/api/bots/${bot.id}`, { modelSelection: { instanceId: all.modelSelection.instanceId, model: "claude-haiku-4-5", auto: true } });
    return bot;
  };
  it("A1 Auto direct ok", async () => {
    const bot = await autoBot("A1");
    await control("send", "--bot", bot.id, "--task", bot.activeTaskId, "--text", "Design a careful multi step migration plan for a distributed database and prove each step.");
    const rows = await settleRow(bot.activeTaskId);
    const b = (await api("GET", "/api/bots")).bots.find((x: any) => x.id === bot.id);
    const picked = b.tasks.map((t: any) => t.autoModel).find(Boolean);
    process.stderr.write(`A1 base=${JSON.stringify(b.modelSelection)} picked=${picked?.model} booked=${show(rows)}\n`);
    expect(picked?.model).toBeTruthy(); expect(picked.model).not.toBe("claude-haiku-4-5");
    expect(rows[0]).toMatchObject({ model: picked.model });
  }, 150_000);
  it("R1 Auto in a room ok", async () => {
    const bot = await autoBot("R1");
    const ch = (await control("new-channel", "--name", "Room R1", "--members", bot.id)).channel;
    await control("send-channel", "--channel", ch.id, "--text", "Design a careful multi step migration plan for a distributed database and prove each step.");
    const rows = await settleRow(ch.activeTaskId);
    process.stderr.write(`R1 booked=${show(rows)}\n`);
    expect(rows).toHaveLength(1);
    expect(rows[0].model).not.toBe("claude-haiku-4-5");
  }, 150_000);
  const pinTask = async (bot: any, sel: any) => {
    await api("PATCH", `/api/bots/${bot.id}/tasks/${bot.activeTaskId}`, { modelSelection: sel });
    const b = (await api("GET", "/api/bots")).bots.find((x: any) => x.id === bot.id);
    return b.tasks.find((t: any) => t.threadId === bot.activeTaskId || t.id === bot.activeTaskId);
  };
  for (const bad of [false, true]) it(`T1 thread with its own model, photo turn ${bad ? "fails" : "ok"}`, async () => {
    const bot = await compatBot(`T1${bad}`, { instanceId: "openaiCompat", model: "sight-model" });
    const task = await pinTask(bot, { instanceId: "openaiCompat", model: "words-model" });
    const n = ran().length; fail = bad;
    try {
      await control("send", "--bot", bot.id, "--task", bot.activeTaskId, "--text", await attach("What is this?"));
      const rows = await settleRow(bot.activeTaskId);
      const after = (await api("GET", "/api/bots")).bots.find((x: any) => x.id === bot.id).tasks.find((t: any) => t.threadId === bot.activeTaskId || t.id === bot.activeTaskId);
      process.stderr.write(`T1 bad=${bad} follows=${task?.followsBotModel} ran=${ran().slice(n)} booked=${show(rows)} window=${JSON.stringify(after?.usage?.context ?? after?.usage)}\n`);
      expect(ran().slice(n)).toContain("sight-model");
      expect(rows[0]).toMatchObject({ instanceId: "openaiCompat", model: "sight-model" });
    } finally { fail = false; }
  }, 150_000);
  it("T2 thread put on Auto, bot pinned", async () => {
    const bot = await newBot("T2");
    const sel = (await api("GET", "/api/bots")).bots.find((b: any) => b.id === bot.id).modelSelection;
    await api("PATCH", `/api/bots/${bot.id}`, { modelSelection: { instanceId: sel.instanceId, model: "claude-haiku-4-5" } });
    await pinTask(bot, { instanceId: sel.instanceId, model: "claude-haiku-4-5", auto: true });
    await control("send", "--bot", bot.id, "--task", bot.activeTaskId, "--text", "Design a careful multi step migration plan for a distributed database and prove each step.");
    const rows = await settleRow(bot.activeTaskId);
    const b = (await api("GET", "/api/bots")).bots.find((x: any) => x.id === bot.id);
    const picked = b.tasks.map((t: any) => t.autoModel).find(Boolean);
    process.stderr.write(`T2 picked=${picked?.model} booked=${show(rows)} said=${JSON.stringify(b.messages?.filter((m: any) => m.role !== "user").map((m: any) => [m.kind, (m.text ?? m.tool?.name ?? "").slice(0, 60), m.turnId?.slice(-6)]))}\n`);
    expect(picked?.model).toBeTruthy();
    expect(rows[0]).toMatchObject({ model: picked.model });
  }, 150_000);
});
