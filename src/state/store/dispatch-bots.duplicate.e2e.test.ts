// Duplicate, through the real server: the app's own requests make the copy,
// and the copy's access level is read back from the server.
import { afterAll, afterEach, beforeAll, expect, it, vi } from "vitest";
import { launchVerificationServer } from "../../../scripts/control-omb";
import { dispatchBotsEffects } from "./dispatch-bots";
import type { DispatchEnv } from "./dispatch-types";
import type { Action, Bot } from "./model";

let fixture: Awaited<ReturnType<typeof launchVerificationServer>>;
const realFetch = globalThis.fetch;

beforeAll(async () => { fixture = await launchVerificationServer(); }, 90_000);
afterAll(async () => { await fixture?.close(); });
afterEach(() => { vi.unstubAllGlobals(); });

async function server(method: string, path: string, body?: unknown): Promise<any> {
  const response = await realFetch(fixture.info.url + path, {
    method, headers: { "content-type": "application/json" }, ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const answer = await response.json();
  expect(response.ok, `${method} ${path}: ${JSON.stringify(answer)}`).toBe(true);
  return answer;
}
const readBot = async (id: string): Promise<Bot> => (await server("GET", "/api/bots")).bots.find((bot: Bot) => bot.id === id);

/** Runs the app's Duplicate on the source and answers the copy as the server has it. */
async function duplicate(source: Bot, config: unknown = null): Promise<Bot> {
  vi.stubGlobal("fetch", (path: string, init?: RequestInit) => realFetch(fixture.info.url + path, init));
  const copy = await new Promise<Bot>((resolve, reject) => {
    dispatchBotsEffects({ type: "duplicateBot", botId: source.id }, {
      stateRef: { current: { bots: [source], config } },
      rawDispatch: (action: Action) => { if (action.type === "botAdded") resolve(action.bot as Bot); },
      showError: reject,
    } as unknown as DispatchEnv);
  });
  return readBot(copy.id);
}

it.each(["ask", "edits", "auto", "full"] as const)("a copy of a bot keeps its access level: %s", async (approvalMode) => {
  const { bot } = await server("POST", "/api/bots", { name: `Source ${approvalMode}` });
  await server("PATCH", `/api/bots/${bot.id}`, { approvalMode });
  const copy = await duplicate(await readBot(bot.id));
  expect(copy).toMatchObject({ name: `Source ${approvalMode} copy`, approvalMode });
});

it("a copy of an Approve for me bot on this computer keeps both", async () => {
  const { bot } = await server("POST", "/api/bots", { name: "Local source" });
  await server("PATCH", `/api/bots/${bot.id}`, { approvalMode: "auto", computer: "local", acknowledgeLocalAuto: true });
  expect(await duplicate(await readBot(bot.id))).toMatchObject({ name: "Local source copy", approvalMode: "auto", computer: "local" });
});

it("a copy keeps its source's level and computer over the saved New bot defaults", async () => {
  const { bot } = await server("POST", "/api/bots", { name: "Cloud source" });
  await server("PATCH", `/api/bots/${bot.id}`, { approvalMode: "auto" });
  const source = await readBot(bot.id);
  await server("PATCH", "/api/config", { newBotDefaults: { profile: { computer: "local", approvalMode: "full" } } });
  try {
    const copy = await duplicate(source);
    expect(copy).toMatchObject({ name: "Cloud source copy", approvalMode: "auto" });
    expect(copy.computer).not.toBe("local");
  } finally {
    await server("PATCH", "/api/config", { newBotDefaults: { profile: {} } });
  }
});

it("a copy of a Full access bot elsewhere does not land on this computer through the saved defaults", async () => {
  const { bot } = await server("POST", "/api/bots", { name: "Full source" });
  await server("PATCH", `/api/bots/${bot.id}`, { approvalMode: "full" });
  const source = await readBot(bot.id);
  await server("PATCH", "/api/config", { newBotDefaults: { profile: { computer: "local" } } });
  try {
    const copy = await duplicate(source);
    expect(copy).toMatchObject({ name: "Full source copy", approvalMode: "full" });
    expect(copy.computer).not.toBe("local");
  } finally {
    await server("PATCH", "/api/config", { newBotDefaults: { profile: {} } });
  }
});

it("a copy of a Custom bot starts on Ask, as Custom is set only on the desktop's private channel", async () => {
  const { bot } = await server("POST", "/api/bots", { name: "Custom source" });
  expect(await duplicate({ ...await readBot(bot.id), approvalMode: "custom" })).toMatchObject({ name: "Custom source copy", approvalMode: "ask" });
});

it("a member who may not set the level still gets their copy", async () => {
  const { bot } = await server("POST", "/api/bots", { name: "Member source" });
  await server("PATCH", `/api/bots/${bot.id}`, { approvalMode: "ask" });
  const sent: unknown[] = [];
  const source = await readBot(bot.id);
  vi.stubGlobal("fetch", async (_path: string, init?: RequestInit) => {
    sent.push(JSON.parse(String(init?.body)));
    return new Response(JSON.stringify({ bot: { ...source, id: "copy", messages: [] } }));
  });
  await new Promise<void>((resolve, reject) => {
    dispatchBotsEffects({ type: "duplicateBot", botId: source.id }, {
      stateRef: { current: { bots: [source], config: { viewer: { role: "member", principalId: "p1", permissions: [] } } } },
      rawDispatch: () => resolve(), showError: reject,
    } as unknown as DispatchEnv);
  });
  expect(sent).toHaveLength(2);
  expect(JSON.stringify(sent)).not.toMatch(/approvalMode|acknowledgeLocalAuto/);
});
