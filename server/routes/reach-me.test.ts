// "Me joindre" on the bot page (2026-10-26), through the route table on a
// real HTTP server: each person reads and saves their own choice for a bot,
// no admin; Telegram's token is write only.
import { mkdtempSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { json, readBody } from "../harness/http.ts";
import { ReachTelegram } from "../reach-me/telegram.ts";
import { createReachMeStore } from "../reach-me/store.ts";
import { createReachMeRoutes } from "./reach-me.ts";
import { dispatchRoutes } from "./table.ts";

const servers: Server[] = [];
const dirs: string[] = [];
afterEach(async () => {
  await Promise.all(servers.splice(0).map((server) => new Promise((done) => server.close(done))));
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const TOKEN = `123456789:${"B".repeat(35)}`;

async function serve(person: string | null = "pr_member", live?: (store: ReturnType<typeof createReachMeStore>) => ReachTelegram) {
  const dir = mkdtempSync(join(tmpdir(), "sagax-reach-route-"));
  dirs.push(dir);
  const settings = createReachMeStore(dir);
  const tokens: string[] = [];
  const whatsapp: Array<{ call: string; args: unknown }> = [];
  const groups: unknown[] = [];
  const channels: unknown[] = [];
  const routes = [createReachMeRoutes({
    person: () => person ?? undefined,
    bot: (id) => (id === "bot_abc" ? { id } : null),
    settings,
    channelStatus: () => ({ push: { ready: true, devices: 1 }, sms: { ready: false, reason: "x" }, teams: { ready: true }, telegram: { ready: false }, whatsapp: { ready: false } }),
    telegram: live?.(settings) ?? {
      connect: async (_person, _bot, token) => { tokens.push(token); return { ok: true, username: "my_bot", link: "https://t.me/my_bot?start=abc" }; },
      disconnect: () => {},
      chooseGroup: async () => false,
      refreshGroups: async () => [],
      groups: {
        choices: () => [],
        link: (...args) => { groups.push(["link", ...args]); return args[2] === "team-design" ? { ok: true, link: "https://t.me/my_bot?startgroup=abc" } : { ok: false, status: 404, error: "No such team, or you may not post in it." }; },
        unlink: (...args) => { groups.push(["unlink", ...args]); },
      },
    },
    teamsChannel: {
      view: () => ({ ready: false, connected: false }),
      connect: async (...args) => { channels.push(["connect", ...args]); return args[2].includes("logic.azure.com") ? { ok: true } : { ok: false, status: 400, error: "This address is not accepted." }; },
      disconnect: (...args) => { channels.push(["disconnect", ...args]); },
    },
    whatsapp: {
      connect: async (_person, _bot, input) => { whatsapp.push({ call: "connect", args: input }); return { ok: true }; },
      update: async (_person, _bot, input) => { whatsapp.push({ call: "update", args: input }); return { ok: true }; },
      disconnect: () => { whatsapp.push({ call: "disconnect", args: null }); },
      renewLink: () => { whatsapp.push({ call: "renewLink", args: null }); return { ok: true }; },
      sendCode: async (_person, _bot, number) => { whatsapp.push({ call: "sendCode", args: number }); return { ok: true }; },
      confirm: (_person, _bot, code) => { whatsapp.push({ call: "confirm", args: code }); return code === "K7Q2WX" ? { ok: true } : { ok: false, status: 400, error: "That is not the code." }; },
    },
  })];
  const server = createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", "http://localhost");
    const handled = await dispatchRoutes(routes, { req, res, url, path: url.pathname, method: req.method ?? "GET", auth: { kind: "loopback", scopes: ["client"] }, json, readBody });
    if (!handled) json(res, 404, { from: "inline routes" });
  });
  servers.push(server);
  await new Promise<void>((ready) => server.listen(0, "127.0.0.1", ready));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const call = async (method: string, path: string, body?: unknown) => {
    const response = await fetch(`${base}${path}`, { method, headers: { "content-type": "application/json" }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
    return { status: response.status, body: await response.json() as Record<string, unknown> };
  };
  return { call, settings, tokens, whatsapp, groups, channels };
}

describe("Reach me routes", () => {
  it("the default is push at any hour; a member saves their own choice", async () => {
    const { call, settings } = await serve();
    const first = await call("GET", "/api/bots/bot_abc/reach-me");
    expect(first).toMatchObject({ status: 200, body: { saved: false, settings: { channels: ["push"], hours: { always: true } } } });
    const saved = await call("PUT", "/api/bots/bot_abc/reach-me", { channels: ["telegram", "sms"], smsNumber: "+1 514 555 0123", hours: { always: true } });
    expect(saved).toMatchObject({ status: 200, body: { saved: true, settings: { channels: ["telegram", "sms"], smsNumber: "+15145550123" } } });
    expect(settings.get("pr_member", "bot_abc")?.channels).toEqual(["telegram", "sms"]);
  });
  it("refuses a bad body with the field, an unknown bot, and a caller who is no person", async () => {
    const { call } = await serve();
    expect(await call("PUT", "/api/bots/bot_abc/reach-me", { channels: ["sms"] })).toMatchObject({ status: 400, body: { field: "smsNumber" } });
    expect((await call("GET", "/api/bots/bot_nope/reach-me")).status).toBe(404);
    const anonymous = await serve(null);
    expect((await anonymous.call("GET", "/api/bots/bot_abc/reach-me")).status).toBe(403);
  });
  it("a Teams channel: the address goes in, never comes back; a refused one says why", async () => {
    const { call, channels } = await serve();
    const address = "https://prod-1.westus.logic.azure.com/workflows/a?sig=FAKE";
    const path = "/api/bots/bot_abc/reach-me/teams-channel";
    const connected = await call("POST", path, { address });
    expect(connected).toMatchObject({ status: 200, body: { ok: true } });
    expect(JSON.stringify(connected.body)).not.toContain("sig=");
    expect(await call("POST", path, { address: "https://example.com" })).toMatchObject({ status: 400, body: { error: "This address is not accepted." } });
    expect((await call("DELETE", path)).status).toBe(200);
    expect(channels).toEqual([["connect", "pr_member", "bot_abc", address, "Sagax"], ["connect", "pr_member", "bot_abc", "https://example.com", "Sagax"], ["disconnect", "pr_member", "bot_abc"]]);
  });
  it("a Teams channel that connects is on for this bot at once, no Save needed; a refused one changes nothing", async () => {
    const { call, settings } = await serve();
    const path = "/api/bots/bot_abc/reach-me/teams-channel";
    await call("POST", path, { address: "https://example.com" });
    expect(settings.get("pr_member", "bot_abc")).toBeNull();
    const connected = await call("POST", path, { address: "https://prod-1.westus.logic.azure.com/workflows/a?sig=FAKE" });
    expect(connected).toMatchObject({ body: { saved: true, settings: { channels: ["push", "teamschannel"] } } });
    expect(settings.get("pr_member", "bot_abc")?.channels).toEqual(["push", "teamschannel"]);
  });
  it("Telegram: the token goes in, never comes back", async () => {
    const { call, tokens } = await serve();
    const linked = await call("POST", "/api/bots/bot_abc/reach-me/telegram", { token: TOKEN });
    expect(linked).toMatchObject({ status: 200, body: { ok: true, username: "my_bot", link: "https://t.me/my_bot?start=abc" } });
    expect(JSON.stringify(linked.body)).not.toContain(TOKEN);
    expect(tokens).toEqual([TOKEN]);
    expect((await call("DELETE", "/api/bots/bot_abc/reach-me/telegram")).status).toBe(200);
  });
  it("Telegram: a group link for a team, and unlinking it", async () => {
    const { call, groups, tokens } = await serve();
    const path = "/api/bots/bot_abc/reach-me/telegram";
    expect(await call("POST", path, { team: "team-design" })).toMatchObject({ status: 200, body: { ok: true, link: "https://t.me/my_bot?startgroup=abc" } });
    expect(await call("POST", path, { team: "nope" })).toMatchObject({ status: 404 });
    expect((await call("POST", path, { team: "team-design", unlink: true })).status).toBe(200);
    expect(groups).toEqual([["link", "pr_member", "bot_abc", "team-design"], ["link", "pr_member", "bot_abc", "nope"], ["unlink", "pr_member", "bot_abc", "team-design"]]);
    expect(tokens).toEqual([]);
  });
  it("WhatsApp: the person connects their own number, the token and app secret never come back, the code proves their number", async () => {
    const { call, whatsapp } = await serve();
    const accessToken = "FAKEACCESSTOKENFORTESTS0123456789";
    const appSecret = "0123456789abcdef0123456789abcdef";
    expect((await call("POST", "/api/bots/bot_abc/reach-me/whatsapp", { accessToken })).status).toBe(400);
    const connected = await call("POST", "/api/bots/bot_abc/reach-me/whatsapp", { accessToken, phoneNumberId: "106540352242922", appSecret, templateName: "sagax_card", templateLanguage: "fr" });
    expect(connected.status).toBe(200);
    expect(JSON.stringify(connected.body)).not.toContain(accessToken);
    expect(JSON.stringify(connected.body)).not.toContain(appSecret);
    expect(whatsapp[0]).toEqual({ call: "connect", args: { accessToken, phoneNumberId: "106540352242922", appSecret, templateName: "sagax_card", templateLanguage: "fr" } });
    expect((await call("PUT", "/api/bots/bot_abc/reach-me/whatsapp", { templateName: "sagax_card_v2" })).status).toBe(200);
    expect((await call("POST", "/api/bots/bot_abc/reach-me/whatsapp/link", {})).status).toBe(200);
    expect((await call("POST", "/api/bots/bot_abc/reach-me/whatsapp/link", { number: "+1 514 555 0123" })).status).toBe(200);
    expect(await call("POST", "/api/bots/bot_abc/reach-me/whatsapp/link", { code: "WRONG1" })).toMatchObject({ status: 400 });
    expect((await call("POST", "/api/bots/bot_abc/reach-me/whatsapp/link", { code: "K7Q2WX" })).status).toBe(200);
    expect((await call("DELETE", "/api/bots/bot_abc/reach-me/whatsapp")).status).toBe(200);
    expect(whatsapp.map((entry) => entry.call)).toEqual(["connect", "update", "renewLink", "sendCode", "confirm", "confirm", "disconnect"]);
  });
});

it("requires a signed-in person and a valid group selection", async () => {
  const path = "/api/me/telegram-groups";
  expect((await (await serve(null)).call("POST", path, { team: "team-design" })).status).toBe(403);
  expect((await (await serve()).call("POST", path, { action: "link", team: "team-design" })).status).toBe(400);
});

it("delivers the selected group through the Apps API and ignores later updates after unlink", async () => {
  const received: string[] = [];
  const group = { id: -123, type: "supergroup", title: "Planning" };
  let updateId = 0;
  let member = true;
  let messages: unknown[] = [{ chat: group, from: { id: 123 } }];
  const { call } = await serve("pr_member", settings => {
    settings.setTelegram("pr_member", "bot_abc", { username: "demo", chatId: 123 });
    return new ReachTelegram({
      settings, language: () => "en", waiting: () => false, schedule: () => () => {},
      onReply: async () => ({ handled: false, outcome: "no_code" }),
      secrets: { telegramToken: () => TOKEN, setTelegramToken: () => {} },
      teams: {
        has: () => true,
        find: (person, team) => person === "pr_member" && team === "team" ? { name: "Design", threadId: "design" } : null,
        post: (thread, line) => received.push(thread + "/" + line.text),
      },
      fetch: async input => {
        const result = String(input).endsWith("/getChatMember") ? { status: member ? "member" : "left" }
          : messages.splice(0).map(message => ({ update_id: ++updateId, message }));
        return Response.json({ ok: true, result });
      },
    });
  });
  const post = (action: string) => call("POST", "/api/me/telegram-groups", { team: "team", botId: "bot_abc", chatId: group.id, action });
  expect((await post("refresh")).body.groups).toEqual([{ title: "Planning", chatId: -123, botId: "bot_abc", linked: false }]);
  member = false;
  expect((await post("link")).status).toBe(409);
  member = true;
  expect((await post("link")).body.groups).toMatchObject([{ title: "Planning", linked: true }]);
  messages = [{ chat: group, text: "before", message_id: 1 }, { chat: { ...group, id: -456 }, text: "elsewhere", message_id: 2 }];
  await post("refresh");
  expect(received).toEqual(["design/before"]);
  expect((await post("unlink")).body.groups).toEqual([]);
  messages = [{ chat: group, text: "after", message_id: 3 }];
  await post("refresh");
  expect(messages).toEqual([]);
  expect(received).toEqual(["design/before"]);
});
