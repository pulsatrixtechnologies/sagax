/** [#9621] Whose turn reaches an address saved on a solo server, and how: the
 * people who saved it and their bots directly, everyone else by the share. */
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer, request } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it } from "vitest";
import { applyClaudeInject, applyOpenAIInject, clearOwnInjectHosts, encodeInjectId, mergeLocalInject, ownInjectHostId } from "../drivers/local-inject.ts";
import { speakerPrincipal } from "../engines/engine-access.ts";
import { sandboxPrincipalForTurn } from "../sandbox/user-sandbox-routing.ts";
import { DesktopLocalModels } from "./desktop-local-models.ts";
import { beginDeviceAskTurn, desktopModelApiKey, withDesktopModelPerson } from "./desktop-model-grant.ts";
import { LocalModelEndpointKeys } from "./local-model-endpoint-keys.ts";

const cleanup: Array<() => void> = [];
afterEach(() => { for (const close of cleanup.splice(0)) close(); clearOwnInjectHosts(); });

const LONG_ANSWER = "z".repeat(4_000_000);
const HOST = ownInjectHostId("ada", "desk9001");
const MODEL = encodeInjectId(HOST, "demo-chat");
const CHAT_PATHS = ["/chat/completions", "/responses", "/messages", "/completions", "/messages/count_tokens"];

async function setup() {
  const seen: Array<{ url?: string; key?: string }> = [];
  const model = createServer((req, res) => {
    req.resume();
    req.on("end", () => {
      res.setHeader("content-type", "application/json");
      if (req.method === "GET" && req.url === "/v1/models") { res.end(JSON.stringify({ data: [{ id: "demo-chat", context_length: 8192 }] })); return; }
      seen.push({ url: req.url, key: req.headers.authorization });
      if (req.url === "/v1/responses") { res.setHeader("content-type", "text/event-stream"); res.end(LONG_ANSWER); return; }
      res.end("{\"ok\":true}");
    });
  });
  await new Promise<void>((resolve) => model.listen(0, "127.0.0.1", resolve));
  const baseUrl = `http://127.0.0.1:${(model.address() as AddressInfo).port}/v1`;
  const dir = mkdtempSync(join(tmpdir(), "sagax-solo-address-"));
  const bridge = { connected: () => false, current: () => null, request: async () => ({}) };
  const service = new DesktopLocalModels(dir, bridge, () => "", () => [], Date.now, () => "en", { solo: true, keys: new LocalModelEndpointKeys(dir, () => ({ kind: "key", key: Buffer.alloc(32, 7) })) });
  await service.listen();
  cleanup.push(() => { service.close(); model.closeAllConnections(); model.close(); rmSync(dir, { recursive: true, force: true }); });
  const save = (person: string, id: string, key?: string) =>
    expect(service.update(person, { endpoints: [{ id, label: "Demo", baseUrl }], ...(key ? { keys: { [id]: key } } : {}) }).ok).toBe(true);
  save("ada", "desk9001", "fixture-key");
  const list = async (person: string) => {
    const models = await mergeLocalInject({ default: "", options: [] }, { SAGAX_PROBE_LOCAL_INJECT: "1" }, async (url, init) =>
      new URL(String(url)).port === new URL(baseUrl).port ? fetch(url, init) : new Response("", { status: 500 }));
    return service.overlay([{ models }], person)[0]!.models.options.map((row) => row.id);
  };
  /** One request of a turn: `person` speaks to a bot of `botOwner`, as the dispatch runs it. */
  const turn = async (person: string | null, botOwner = person ?? "", path = "/chat/completions") => {
    const env = withDesktopModelPerson(person, () => {
      const out: Record<string, string | undefined> = {};
      applyOpenAIInject(out, MODEL);
      return out;
    }, undefined, beginDeviceAskTurn("demo-bot", "demo-thread", null, botOwner));
    const answer = await fetch(env.OPENAI_BASE_URL + path, { method: "POST", headers: { authorization: `Bearer ${env.OPENAI_API_KEY}` }, body: "{}" });
    return { status: answer.status, bytes: (await answer.arrayBuffer()).byteLength, base: env.OPENAI_BASE_URL };
  };
  const raw = (method: string, path: string, headers: Record<string, string>) => new Promise<number>((resolve) => {
    const out = request({ host: "127.0.0.1", port: service.portNumber(), method, path, headers }, (res) => { res.resume(); res.on("end", () => resolve(res.statusCode ?? 0)); });
    out.on("error", () => resolve(-1));
    out.end(method === "GET" || method === "HEAD" ? undefined : "{}");
  });
  return { service, seen, baseUrl, save, list, turn, raw };
}

const token = (person: string, botOwner?: string, desktopId?: string) =>
  withDesktopModelPerson(person, desktopModelApiKey, desktopId, beginDeviceAskTurn("demo-bot", "demo-thread", null, botOwner));
const bearer = (value: string) => ({ authorization: `Bearer ${value}` });

it("keeps the person who saved the address on it, with every route it serves", async () => {
  const { list, turn, baseUrl } = await setup();
  expect(await list("ada")).toContain(MODEL);
  for (const path of ["/chat/completions", "/embeddings", "/audio/speech"]) expect(await turn("ada", "ada", path), path).toMatchObject({ status: 200, base: baseUrl });
  expect(await turn("ada", "ada", "/responses")).toEqual({ status: 200, bytes: LONG_ANSWER.length, base: baseUrl });
  const env: Record<string, string | undefined> = {};
  withDesktopModelPerson("ada", () => applyClaudeInject(env, MODEL));
  expect(env).toMatchObject({ ANTHROPIC_BASE_URL: baseUrl.replace("/v1", ""), ANTHROPIC_API_KEY: "fixture-key" });
});

it("answers everyone who writes to the owner's bot, and its routines", async () => {
  const { turn, seen, baseUrl } = await setup();
  const principal = sandboxPrincipalForTurn({ botOwnerPrincipalId: "ada", routine: false, speakerPrincipalId: speakerPrincipal({ origin: "person", principalId: "guest" }, "ada") });
  expect(principal).toBe("guest");
  expect(await turn(principal, "ada")).toMatchObject({ status: 200, base: baseUrl });
  expect(await turn(principal, " ADA ")).toMatchObject({ status: 200, base: baseUrl });
  expect(await turn(sandboxPrincipalForTurn({ botOwnerPrincipalId: "ada", routine: true }), "ada")).toMatchObject({ status: 200 });
  expect(seen).toHaveLength(3);
  // The guest's own bot, and a third person's, still follow the share.
  expect((await turn("guest", "guest")).status).toBe(403);
  expect((await turn("guest", "other")).status).toBe(403);
  expect(seen).toHaveLength(3);
});

it("counts everyone who saved the same address as an owner of it, with their own key", async () => {
  const { save, list, turn, seen } = await setup();
  save("ben", "desk9002", "second-key");
  expect(await list("ada")).toContain(MODEL);
  expect(await list("ben")).toContain(MODEL);
  expect((await turn("ben")).status).toBe(200);
  expect((await turn("guest", "ben")).status).toBe(200);
  expect(seen.map((row) => row.key)).toEqual(["Bearer second-key", "Bearer second-key"]);
  expect((await turn("ada")).status).toBe(200);
  expect(seen.at(-1)!.key).toBe("Bearer fixture-key");
  expect(await list("guest")).not.toContain(MODEL);
  expect((await turn("guest")).status).toBe(403);
});

it("does not lend a saved key to someone who saved the address without one", async () => {
  const { service, save, list, turn, seen } = await setup();
  save("ben", "desk9002");
  expect(await list("ben")).not.toContain(MODEL);
  expect((await turn("ben")).status).toBe(403);
  expect(seen).toHaveLength(0);
  expect(service.update("ada", { shareWith: { people: ["ben"], teams: [] } }).ok).toBe(true);
  expect(await list("ben")).toContain(MODEL);
  expect((await turn("ben")).status).toBe(200);
});

it("refuses a person who is not chosen on every route of the proxy", async () => {
  const { raw, seen } = await setup();
  const proxy = `/solo/${HOST}/v1`;
  const refused: Record<string, Record<string, string>> = {
    none: {}, desktop: bearer("desktop"), local: bearer("local"), savedKey: bearer("fixture-key"), unknown: bearer("a".repeat(64)),
    guest: bearer(token("guest")), guestApiKey: { "x-api-key": token("guest") }, computer: bearer(token("ada", undefined, "d1")),
    // Writing to the owner's bot opens nothing else: the grant is the guest's.
    guestOnOwnersBot: bearer(token("guest", "ada")),
  };
  for (const [name, headers] of Object.entries(refused)) {
    for (const path of CHAT_PATHS) expect(await raw("POST", proxy + path, headers), `${name} ${path}`).toBe(403);
    expect(await raw("GET", `${proxy}/models`, headers), `${name} /models`).toBe(403);
  }
  expect(seen).toHaveLength(0);
});

it("serves a chosen person the chat routes only, until the share is removed", async () => {
  const { service, raw, seen } = await setup();
  const proxy = `/solo/${HOST}/v1`;
  expect(service.update("ada", { shareWith: { people: ["friend"], teams: [] } }).ok).toBe(true);
  const friend = bearer(token("friend"));
  for (const path of CHAT_PATHS) expect(await raw("POST", proxy + path, friend), path).toBe(200);
  expect(await raw("GET", `${proxy}/models`, friend)).toBe(200);
  const served = seen.length;
  const odd = ["/../api/pull", "/%2e%2e/api/pull", "/chat/..%2f..%2fapi/pull", "//chat/completions", "/chat//completions", "/Chat/Completions", "/chat/completions/", "/chat/completions%00", "/chat/completions/../../../api/pull", "/../../ownzzzzzz9001/v1/chat/completions", "/images/generations", "/audio/speech", "/embeddings", "\\..\\api\\pull"].map((path) => proxy + path);
  for (const path of [...odd, `//example/solo/${HOST}/v1/chat/completions/x`, `/d/${HOST}/v1/chat/completions`, "/solo/desk123456/v1/chat/completions"]) {
    expect([403, 404, 405], path).toContain(await raw("POST", path, friend));
  }
  for (const method of ["PUT", "DELETE", "OPTIONS", "HEAD", "PATCH"]) expect(await raw(method, `${proxy}/chat/completions`, friend), method).toBe(405);
  expect(seen).toHaveLength(served);
  expect(service.update("ada", { shareWith: { people: [], teams: [] } }).ok).toBe(true);
  expect(await raw("POST", `${proxy}/chat/completions`, friend)).toBe(403);
  expect(await raw("GET", `${proxy}/models`, friend)).toBe(403);
});

it("names the bot's owner when a room member's turn starts, as a conversation's does", () => {
  // A conversation's own dispatch is run in server/turns/turn-clock-handoff.test.ts.
  const room = readFileSync(new URL("../turns/group-member-turn-launch-dispatch.ts", import.meta.url), "utf8");
  expect(room).toContain("beginDeviceAskTurn(readyBot.id, threadId, payingOwner, host.effectiveBotOwner(readyBot))");
});
