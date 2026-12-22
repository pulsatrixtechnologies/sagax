// A signed JSON event on `/hooks/<id>`, through the real listener and the
// real stores: sent twice, sent wrong, and sent again after a restart.
import { createHmac } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";

import { RoutineManager } from "../routines/routines.ts";
import { AuthFailureLimiter, listenWebhookIngress, WEBHOOK_AUTH_FAILURE_LIMIT, type WebhookIngress } from "./webhook-ingress.ts";
import { WebhookManager } from "./webhooks.ts";

let dir: string;
let routines: RoutineManager;
let webhooks: WebhookManager;
let ingress: WebhookIngress;

async function start(limit = 1_000) {
  routines = new RoutineManager({
    file: join(dir, "routines.json"), botState: () => "busy", createTask: () => null, startTurn: async () => {},
  });
  webhooks = new WebhookManager({
    file: join(dir, "webhooks.json"),
    botState: () => "busy",
    enqueue: (event) => routines.enqueueWebhook(event),
    findRun: (webhookId, deliveryId) => routines.webhookRunReceipt(webhookId, deliveryId),
  });
  ingress = await listenWebhookIngress(webhooks, { port: 0, limiter: new AuthFailureLimiter(limit) });
}
const stop = () => new Promise<void>((resolve) => ingress.server.close(() => resolve()));
const restart = async (limit?: number) => { await stop(); await start(limit); };

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), "sagax-signed-event-"));
  await start();
});
afterEach(async () => {
  await stop();
  rmSync(dir, { recursive: true, force: true });
});

const hook = (name = "Orders", botId = "ada") => {
  const { webhook, secret } = webhooks.create({ name, prompt: "Handle the order", botId });
  return { id: webhook.id, endpointId: webhook.endpointId, token: secret };
};
const seconds = (offset = 0) => String(Math.floor(Date.now() / 1000) + offset);
// Written out rather than imported: this is what an outside sender computes.
const sign = (key: string, timestamp: string, body: string) =>
  `v1=${createHmac("sha256", key).update(`${timestamp}.${body}`).digest("hex")}`;

interface Sent { token?: string; key?: string; body?: string; sentBody?: string; timestamp?: string; headers?: Record<string, string | undefined> }
async function send(target: { endpointId: string; token: string }, options: Sent = {}) {
  const token = options.token ?? target.token;
  const timestamp = options.timestamp ?? seconds();
  const body = options.body ?? JSON.stringify({ id: "evt-1", order: 42 });
  const headers = Object.entries({
    "content-type": "application/json",
    authorization: `Bearer ${token}`,
    "x-sagax-timestamp": timestamp,
    "x-sagax-signature": sign(options.key ?? token, timestamp, body),
    ...options.headers,
  }).filter((entry): entry is [string, string] => entry[1] !== undefined);
  const response = await fetch(`${ingress.baseUrl}/hooks/${target.endpointId}`, { method: "POST", headers, body: options.sentBody ?? body });
  return { status: response.status, body: await response.json() as Record<string, unknown> };
}
const refused = { status: 401, body: { error: "Unauthorized" } };

it("leaves exactly one task after the same event twice, an invalid one and a restart", async () => {
  const target = hook();
  const first = await send(target);
  expect(first).toMatchObject({ status: 202, body: { accepted: true, duplicate: false, deliveryId: "evt-1" } });
  expect(await send(target)).toMatchObject({ status: 202, body: { duplicate: true, runId: first.body.runId } });
  expect(await send(target, { key: "not-the-token", body: JSON.stringify({ id: "evt-2" }) })).toEqual(refused);

  await restart();
  expect(routines.listRuns().map((run) => run.id)).toEqual([first.body.runId]);
  expect(routines.listRuns()[0]).toMatchObject({ webhookId: target.id, deliveryId: "evt-1", botId: "ada" });

  // A later retry is signed again with a new timestamp: still the same event.
  expect(await send(target, { timestamp: seconds(5) })).toMatchObject({ status: 202, body: { duplicate: true, runId: first.body.runId } });
  expect(routines.listRuns()).toHaveLength(1);
});

it("creates one task when the same event arrives twice at once", async () => {
  const target = hook();
  const answers = await Promise.all([send(target), send(target)]);
  expect(answers.map((answer) => answer.body.duplicate).sort()).toEqual([false, true]);
  expect(routines.listRuns()).toHaveLength(1);
});

it("identifies the event by its signed body, never by a header", async () => {
  const target = hook();
  await send(target, { headers: { "idempotency-key": "header-1" } });
  expect(await send(target, { headers: { "idempotency-key": "header-2" } })).toMatchObject({ body: { duplicate: true, deliveryId: "evt-1" } });
  expect(await send(target, { body: JSON.stringify({ id: "evt-2" }), headers: { "idempotency-key": "header-1" } })).toMatchObject({ body: { duplicate: false } });
  expect(routines.listRuns()).toHaveLength(2);
});

it.each<[string, () => Sent]>([
  ["a changed body", () => ({ sentBody: JSON.stringify({ id: "evt-1", order: 43 }) })],
  ["a changed timestamp", () => {
    const body = JSON.stringify({ id: "evt-1" });
    return { body, headers: { "x-sagax-timestamp": seconds(1) } };
  }],
  ["an expired timestamp", () => ({ timestamp: seconds(-301) })],
  ["a timestamp too far ahead", () => ({ timestamp: seconds(330) })],
  ["a timestamp that is not a number", () => ({ timestamp: "soon" })],
  ["no timestamp", () => ({ headers: { "x-sagax-timestamp": undefined } })],
  ["a timestamp without its signature", () => ({ headers: { "x-sagax-signature": undefined } })],
  ["an empty signature", () => ({ headers: { "x-sagax-signature": "" } })],
  ["a signature without its version", () => {
    const timestamp = seconds();
    const body = JSON.stringify({ id: "evt-1" });
    return { timestamp, body, headers: { "x-sagax-signature": "0".repeat(64) } };
  }],
  ["no bearer token", () => ({ headers: { authorization: undefined } })],
])("refuses %s and creates nothing", async (_name, options) => {
  const target = hook();
  expect(await send(target, options())).toEqual(refused);
  await restart();
  expect(routines.listRuns()).toEqual([]);
});

it("refuses another person's credential, a guessed endpoint and a regenerated token", async () => {
  const ada = hook("Ada", "ada");
  const lin = hook("Lin", "lin");
  expect(await send(ada, { token: lin.token })).toEqual(refused);
  expect(await send(ada, { key: lin.token })).toEqual(refused);
  expect(await send({ endpointId: "wh_guessed", token: ada.token })).toEqual(refused);
  webhooks.rotateSecret(ada.id);
  expect(await send(ada)).toEqual(refused);
  expect(routines.listRuns()).toEqual([]);
});

it("keeps the same event id apart between two webhooks", async () => {
  const ada = hook("Ada", "ada");
  const lin = hook("Lin", "lin");
  const first = await send(ada);
  const second = await send(lin);
  expect(second.body).toMatchObject({ duplicate: false });
  expect(second.body.runId).not.toBe(first.body.runId);
  expect(routines.listRuns().map((run) => run.botId).sort()).toEqual(["ada", "lin"]);
});

it.each([
  ["no id", JSON.stringify({ order: 42 })],
  ["a blank id", JSON.stringify({ id: "  " })],
  ["an id that is not text", JSON.stringify({ id: 42 })],
  ["an id too long to keep whole", JSON.stringify({ id: "x".repeat(201) })],
  ["an id of 108 characters that takes 208 units", JSON.stringify({ id: `${"😀".repeat(100)}-order-A` })],
  ["a list instead of an object", "[]"],
  ["a broken body", "{"],
])("answers 400 to a signed event with %s", async (_name, body) => {
  const target = hook();
  expect((await send(target, { body })).status).toBe(400);
  expect(routines.listRuns()).toEqual([]);
});

it("keeps two events apart when their ids fill the limit and differ only at the end", async () => {
  const target = hook();
  for (const end of ["aa", "bb"]) {
    const id = "😀".repeat(99) + end;
    expect(await send(target, { body: JSON.stringify({ id }) })).toMatchObject({ status: 202, body: { duplicate: false, deliveryId: id } });
  }
  expect(routines.listRuns()).toHaveLength(2);
});

it("counts bad signatures with the endpoint's other failed calls", async () => {
  await restart(WEBHOOK_AUTH_FAILURE_LIMIT);
  const target = hook();
  const other = hook("Other");
  for (let i = 0; i < WEBHOOK_AUTH_FAILURE_LIMIT; i += 1) expect(await send(target, { key: "guess" })).toEqual(refused);
  expect((await send(target)).status).toBe(429);
  expect((await send(other)).status).toBe(202);
});

it("keeps neither the token nor the signature in the stored files", async () => {
  const target = hook();
  const timestamp = seconds();
  const body = JSON.stringify({ id: "evt-1" });
  await send(target, { timestamp, body });
  await send(target, { key: "guess" });
  const kept = readFileSync(join(dir, "webhooks.json"), "utf8") + readFileSync(join(dir, "routines.json"), "utf8");
  expect(kept).not.toContain(target.token);
  expect(kept).not.toContain(sign(target.token, timestamp, body).slice(3));
});

it("leaves an unsigned call as it was: its id comes from the header", async () => {
  const target = hook();
  const unsigned = { "x-sagax-timestamp": undefined, "x-sagax-signature": undefined };
  await send(target, { headers: unsigned });
  await send(target, { headers: unsigned });
  expect(routines.listRuns()).toHaveLength(2);
});
