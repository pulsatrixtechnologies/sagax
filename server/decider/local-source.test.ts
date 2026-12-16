// #8129: a local decision model as the source of the decision model. Every
// call goes through a mocked fetch; nothing here reaches a real server.
import { mkdtempSync, readFileSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

import type { AppConfig } from "../config.ts";
import { parseConfigPatch } from "../config.ts";
import { createDecider, DEFAULT_DECIDER_TIMEOUT_MS, deciderJobOn, deciderReady, deciderSavePatch, describeDecider } from "./index.ts";
import { localEndpoint } from "./local.ts";
import { DECIDER_LOG_DIR, flushDeciderLog } from "./log.ts";
import { setDeciderLocalSources, type DeciderLocalSource } from "./sources.ts";

const JEV_KEY = "tsk_unit_secret_key_0123456789abcdef";
const BASE = "http://127.0.0.1:8100/v1";
const SOURCE: DeciderLocalSource = { id: "server:office", model: "clef-flash", server: "Office server", baseUrl: BASE };
const CHOICE = { id: SOURCE.id, model: SOURCE.model };
const LOCAL: AppConfig = { decider: { enabled: true, provider: "local", source: CHOICE, jobs: { roomRouting: true } } };
const OPTIONS = { maya: "Maya, Product Designer bot.", theo: "Theo, Frontend Engineer bot." };
const QUESTION = { instructions: "Which bot should answer `new_message`?", options: OPTIONS };
const STATE = { new_message: { from: "Ada", text: "the navbar overlaps" } };

type FetchMock = ReturnType<typeof vi.fn<typeof fetch>>;
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const choice = (picked: string, probabilities: Record<string, number>) => ({ model: "clef-flash", answers: { answer: { type: "choice", choice: picked, probabilities } } });
const decider = (config: AppConfig, fetchImpl: FetchMock, dataDir?: string) =>
  createDecider({ config: () => config, fetch: fetchImpl as unknown as typeof fetch, ...(dataDir ? { dataDir } : {}) });
const announce = (...sources: DeciderLocalSource[]) => setDeciderLocalSources(() => sources);

afterEach(() => {
  setDeciderLocalSources(null);
  vi.restoreAllMocks();
});

describe("the local decision model's endpoint", () => {
  it("is <api>/systemone on the announced source's own base, with no credentials in the address", () => {
    expect(localEndpoint(BASE)?.href).toBe("http://127.0.0.1:8100/v1/systemone");
    expect(localEndpoint("https://models.example.test/v1/")?.href).toBe("https://models.example.test/v1/systemone");
    expect(localEndpoint("http://user:pass@127.0.0.1:8100/v1")).toBeNull();
    expect(localEndpoint("ftp://127.0.0.1/v1")).toBeNull();
    expect(localEndpoint("")).toBeNull();
    expect(localEndpoint(undefined)).toBeNull();
  });
});

describe("a local decision model as the source", () => {
  it("sends Jev's request to the announced source, naming the announced model, with no key when it takes none", async () => {
    announce(SOURCE);
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(json(choice("theo", { theo: 0.9, maya: 0.1 })));
    const result = await decider(LOCAL, fetchImpl).choose("roomRouting", STATE, QUESTION);
    expect(result).toMatchObject({ ok: true, provider: "local", answers: { choice: "theo", pTop: 0.9 } });
    const [url, init] = fetchImpl.mock.calls[0]!;
    expect(String(url)).toBe(`${BASE}/systemone`);
    expect(init?.redirect).toBe("error");
    expect((init!.headers as Record<string, string>).authorization).toBeUndefined();
    expect(JSON.parse(String(init?.body))).toEqual({
      state: STATE, model: "clef-flash",
      questions: { answer: { type: "choice", instructions: QUESTION.instructions, criteria: OPTIONS } },
    });
  });

  it("reads a score and a yes or no with the same strict validator", async () => {
    announce(SOURCE);
    const scored = vi.fn<typeof fetch>().mockResolvedValue(json({ answers: { answer: { type: "score", score: 1.2, probabilities: { 0: 0.1, 1: 0.6, 2: 0.3 } } } }));
    expect(await decider(LOCAL, scored).score("roomRouting", STATE, { instructions: "How hard?", levels: ["easy", "medium", "hard"] }))
      .toMatchObject({ ok: true, provider: "local", answers: { level: 1 } });
    const said = vi.fn<typeof fetch>().mockResolvedValue(json({ answers: { answer: { type: "noul", noul: 0.8 } } }));
    expect(await decider(LOCAL, said).yesNo("roomRouting", STATE, "Is it?")).toMatchObject({ ok: true, answers: { p: 0.8 } });
  });

  it("sends the source's own key when it has one", async () => {
    announce({ ...SOURCE, key: "sk-office-server" });
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(json(choice("maya", { maya: 0.8, theo: 0.2 })));
    await decider(LOCAL, fetchImpl).choose("roomRouting", STATE, QUESTION);
    expect((fetchImpl.mock.calls[0]![1]!.headers as Record<string, string>).authorization).toBe("Bearer sk-office-server");
  });

  it.each([
    ["a choice that was never offered", choice("zed", { zed: 1 })],
    ["a choice that is not the most likely", choice("theo", { theo: 0.2, maya: 0.8 })],
    ["no answers", { ok: true }],
  ])("an invalid answer (%s) is malformed: the usual rule decides", async (_name, body) => {
    announce(SOURCE);
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(json(body));
    expect(await decider(LOCAL, fetchImpl).choose("roomRouting", STATE, QUESTION)).toMatchObject({ ok: false, provider: "local", reason: "malformed" });
  });

  it("a server that does not answer is unreachable, and one that is slow times out on the same 1.5 s budget", async () => {
    announce(SOURCE);
    const dead = vi.fn<typeof fetch>().mockRejectedValue(new Error("ECONNREFUSED"));
    expect(await decider(LOCAL, dead).choose("roomRouting", STATE, QUESTION)).toMatchObject({ ok: false, provider: "local", reason: "unreachable" });
    expect(DEFAULT_DECIDER_TIMEOUT_MS).toBe(1_500);
    vi.useFakeTimers();
    try {
      const slow = vi.fn<typeof fetch>(() => new Promise<Response>(() => undefined));
      const pending = decider(LOCAL, slow).choose("roomRouting", STATE, QUESTION);
      await vi.advanceTimersByTimeAsync(1_499);
      let settled = false;
      void pending.then(() => { settled = true; });
      await Promise.resolve();
      expect(settled).toBe(false);
      await vi.advanceTimersByTimeAsync(2);
      expect(await pending).toMatchObject({ ok: false, provider: "local", reason: "timeout" });
    } finally {
      vi.useRealTimers();
    }
  });

  it("a chosen source that is no longer announced asks nobody, not even Jev with a saved key", async () => {
    announce();
    const config: AppConfig = { decider: { ...LOCAL.decider, key: JEV_KEY } };
    const fetchImpl = vi.fn<typeof fetch>();
    expect(await decider(config, fetchImpl).choose("roomRouting", STATE, QUESTION)).toEqual({ ok: false, reason: "no_key" });
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(deciderReady(config, "roomRouting")).toBe(false);
    // another model of the same server is not the chosen one
    announce({ ...SOURCE, model: "other-model" });
    expect(deciderReady(config, "roomRouting")).toBe(false);
    announce(SOURCE);
    expect(deciderReady(config, "roomRouting")).toBe(true);
  });

  it("Jev stays the source while a local model is only announced: nothing switches by itself", async () => {
    announce(SOURCE);
    const config: AppConfig = { decider: { enabled: true, key: JEV_KEY, jobs: { roomRouting: true } } };
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(json(choice("theo", { theo: 0.9, maya: 0.1 })));
    expect(await decider(config, fetchImpl).choose("roomRouting", STATE, QUESTION)).toMatchObject({ ok: true, provider: "jev" });
    expect(String(fetchImpl.mock.calls[0]![0])).toBe("https://api.typesafe.ai/v1/systemone");
    expect(JSON.parse(String(fetchImpl.mock.calls[0]![1]?.body)).model).toBe("jev-latest");
    // and with no key, an announced model does not turn anything on
    expect(deciderReady({ decider: { enabled: true } }, "roomRouting")).toBe(false);
  });

  it("the hidden decider.baseUrl still points Jev's own backend elsewhere", async () => {
    const config: AppConfig = { decider: { enabled: true, key: JEV_KEY, baseUrl: "http://127.0.0.1:9911" } };
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(json(choice("theo", { theo: 0.9, maya: 0.1 })));
    expect(await decider(config, fetchImpl).choose("roomRouting", STATE, QUESTION)).toMatchObject({ ok: true, provider: "jev" });
    expect(String(fetchImpl.mock.calls[0]![0])).toBe("http://127.0.0.1:9911/v1/systemone");
  });

  it("the log names the backend that really answered", async () => {
    announce(SOURCE);
    const dataDir = mkdtempSync(join(tmpdir(), "decider-local-"));
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(json(choice("theo", { theo: 0.9, maya: 0.1 })));
    await decider(LOCAL, fetchImpl, dataDir).choose("roomRouting", STATE, QUESTION);
    await flushDeciderLog(dataDir);
    const dir = join(dataDir, DECIDER_LOG_DIR);
    const row = JSON.parse(readFileSync(join(dir, readdirSync(dir)[0]!), "utf8").trim());
    expect(row).toMatchObject({ seam: "roomRouting", provider: "local", ok: true, choice: "theo" });
    expect(JSON.stringify(row)).not.toContain(BASE);
  });

  it("this computer's grant is read when a decision is made, kept for the next ones, and issued again once refused", async () => {
    let issued = 0;
    setDeciderLocalSources((list) => {
      const source: DeciderLocalSource = { id: "computer", model: "clef-flash", server: "", baseUrl: BASE, grant: true };
      return [list ? source : Object.defineProperty(source, "key", { get: () => `grant-${++issued}` })];
    });
    const config: AppConfig = { decider: { enabled: true, provider: "local", source: { id: "computer", model: "clef-flash" } } };
    const fetchImpl = vi.fn<typeof fetch>(async () => json(choice("theo", { theo: 0.9, maya: 0.1 })));
    const local = decider(config, fetchImpl);
    describeDecider(config);
    expect(deciderReady(config, "roomRouting")).toBe(true);
    expect(issued).toBe(0);
    await local.choose("roomRouting", STATE, QUESTION);
    await local.choose("roomRouting", STATE, QUESTION);
    expect(issued).toBe(1);
    const sent = () => fetchImpl.mock.calls.map(([, init]) => (init!.headers as Record<string, string>).authorization);
    expect(sent()).toEqual(["Bearer grant-1", "Bearer grant-1"]);
    fetchImpl.mockResolvedValueOnce(json({}, 403));
    expect(await local.choose("roomRouting", STATE, QUESTION)).toMatchObject({ ok: false, reason: "rejected" });
    await local.choose("roomRouting", STATE, QUESTION);
    expect(sent().at(-1)).toBe("Bearer grant-2");
  });

  it("a resolver that throws announces nothing", () => {
    setDeciderLocalSources(() => { throw new Error("boom"); });
    expect(describeDecider(LOCAL)).toMatchObject({ provider: "local", configured: false, enabled: false });
  });
});

describe("the Test button against the chosen source", () => {
  it("makes the same tiny yes or no call on the local source", async () => {
    announce(SOURCE);
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(json({ answers: { answer: { type: "noul", noul: 0.99 } } }));
    expect(await decider({ decider: { provider: "local", source: CHOICE } }, fetchImpl).testKey()).toMatchObject({ ok: true, provider: "local" });
    expect(String(fetchImpl.mock.calls[0]![0])).toBe(`${BASE}/systemone`);
    expect(JSON.parse(String(fetchImpl.mock.calls[0]![1]?.body)).model).toBe("clef-flash");
  });

  it("says unreachable, without a call, when the chosen source is gone", async () => {
    announce();
    const fetchImpl = vi.fn<typeof fetch>();
    expect(await decider({ decider: { provider: "local", source: CHOICE, key: JEV_KEY } }, fetchImpl).testKey()).toEqual({ ok: false, provider: "local", reason: "unreachable" });
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});

describe("what Settings is told", () => {
  it("is exactly as before while no local decision model is announced", () => {
    announce();
    expect(describeDecider({ decider: { enabled: true, key: JEV_KEY } })).toEqual({
      provider: "jev", configured: true, enabled: true, jobs: { roomRouting: true, taskClass: false },
    });
  });

  it("names each announced model and its server, never an address or a key", () => {
    announce({ ...SOURCE, key: "sk-office-server" }, { id: "computer", model: "clef-mini", server: "", baseUrl: "http://127.0.0.1:9/v1", grant: true });
    const described = describeDecider({ decider: { enabled: true, key: JEV_KEY } });
    expect(described).toMatchObject({ provider: "jev", configured: true });
    expect(described.sources).toEqual([
      { id: "server:office", model: "clef-flash", server: "Office server" },
      { id: "computer", model: "clef-mini", server: "" },
    ]);
    expect(described).not.toHaveProperty("source");
    expect(JSON.stringify(described)).not.toMatch(/sk-office-server|127\.0\.0\.1/);
  });

  it("keeps the chosen source by name while it is gone, as not configured", () => {
    announce();
    expect(describeDecider({ decider: { ...LOCAL.decider, key: JEV_KEY } })).toEqual({
      provider: "local", sources: [], source: CHOICE, configured: false, enabled: false, jobs: { roomRouting: true, taskClass: false },
    });
    announce(SOURCE);
    expect(describeDecider(LOCAL)).toMatchObject({ provider: "local", source: CHOICE, configured: true, enabled: true });
  });

  it("sorting Auto mode's requests stays off until switched on, whatever the source [D-20261216-002]", () => {
    announce(SOURCE);
    expect(deciderJobOn(LOCAL, "taskClass")).toBe(false);
    expect(deciderReady(LOCAL, "taskClass")).toBe(false);
    expect(describeDecider(LOCAL).jobs).toEqual({ roomRouting: true, taskClass: false });
    expect(deciderReady({ decider: { ...LOCAL.decider, jobs: { taskClass: true } } }, "taskClass")).toBe(true);
  });
});

describe("saving the source", () => {
  it("the config takes a provider and the chosen announced model, and nothing that looks like an address", () => {
    expect(parseConfigPatch({ decider: { provider: "local", source: CHOICE } }).decider).toEqual({ provider: "local", source: CHOICE });
    expect(() => parseConfigPatch({ decider: { provider: "local", source: { id: "", model: "clef-flash" } } })).toThrow();
    expect(() => parseConfigPatch({ decider: { provider: "elsewhere" } })).toThrow();
  });

  it("picking an announced model is saved as it is announced and flips no switch", () => {
    announce(SOURCE);
    expect(deciderSavePatch({ provider: "local", source: CHOICE }, { enabled: false })).toEqual({ ok: true, patch: { provider: "local", source: CHOICE } });
    expect(deciderSavePatch({ provider: "local", source: CHOICE }, { enabled: true, key: JEV_KEY, jobs: { roomRouting: false } }))
      .toEqual({ ok: true, patch: { provider: "local", source: CHOICE } });
  });

  it("refuses a model that is not announced now, or a local source with no model named", () => {
    announce(SOURCE);
    expect(deciderSavePatch({ provider: "local", source: { id: "server:office", model: "ghost" } }, undefined)).toMatchObject({ ok: false });
    expect(deciderSavePatch({ provider: "local" }, undefined)).toMatchObject({ ok: false });
    announce();
    expect(deciderSavePatch({ provider: "local", source: CHOICE }, undefined)).toMatchObject({ ok: false });
  });

  it("with a local source chosen the master switch needs no key; back on Jev it needs one again", () => {
    announce(SOURCE);
    expect(deciderSavePatch({ enabled: true }, { provider: "local", source: CHOICE })).toEqual({ ok: true, patch: { enabled: true } });
    expect(deciderSavePatch({ enabled: true }, { provider: "jev", source: CHOICE })).toMatchObject({ ok: false });
    expect(deciderSavePatch({ provider: "jev" }, { provider: "local", source: CHOICE, enabled: true })).toEqual({ ok: true, patch: { provider: "jev" } });
    announce();
    expect(deciderSavePatch({ enabled: true }, { provider: "local", source: CHOICE })).toMatchObject({ ok: false });
  });
});
