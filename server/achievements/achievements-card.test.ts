// The person's card in the achievement store and on its routes (my profile
// v2, lot 2): kept and read back, written by the settings PUT, its public
// part narrowed per viewer, its images readable by whom the card is shown
// to; the sound switch; the named steps of a rule of kind `all`; and an
// older client (the released iPhone app, an older desktop) that sends
// `settings` alone and never loses the card.
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { ACHIEVEMENTS } from "../../shared/achievements-catalog.ts";
import { ruleSteps, type AchievementDefinition } from "../../shared/achievements.ts";
import { removeTempDir } from "../testing/cleanup.ts";
import { ACHIEVEMENTS_PATH, createAchievementRoutes } from "../routes/achievements.ts";
import { PASS } from "../routes/table.ts";
import { createAchievementStore } from "./achievements.ts";
import type { ProfileCardAccess } from "./profile-card.ts";

const ANN = "pr_ann";
const BEN = "pr_ben";
const CY = "pr_cy";
const image = (name: string) => `/api/attachments/${name}`;

const dirs: string[] = [];
afterEach(async () => { await Promise.all(dirs.splice(0).map((dir) => removeTempDir(dir))); });

function setup() {
  const dir = mkdtempSync(join(tmpdir(), "sagax-card-"));
  dirs.push(dir);
  let clock = Date.parse("2026-12-01T15:00:00Z");
  const store = createAchievementStore({ dataDir: dir, now: () => (clock += 3_000), persistDelayMs: 0 });
  return { dir, store };
}

/** Ann owns nimbus (shared with Ben) and quiet (hers only); her app reads for Ben; her files are hers. */
const access: ProfileCardAccess = {
  ownsBot: (person, id) => person === ANN && (id === "nimbus" || id === "quiet"),
  seesBot: (viewer, owner, id) => owner === ANN && (viewer === ANN || (viewer === BEN && id === "nimbus")),
  ownsPage: (person, id) => person === ANN && id === "page_app01",
  seesPage: (viewer, owner, id) => owner === ANN && id === "page_app01" && (viewer === ANN || viewer === BEN),
  images: { stored: (url) => url.startsWith("/api/attachments/ann-"), reads: (person, url) => person === ANN && url.startsWith("/api/attachments/ann-") },
};

type Answer = { status: number; body: any };
function call(route: ReturnType<typeof createAchievementRoutes>, input: { method: string; person: string; body?: unknown; path?: string }): Promise<Answer | "PASS"> {
  let answer: Answer | null = null;
  const path = input.path ?? ACHIEVEMENTS_PATH;
  return route({
    req: { headers: { "content-type": "application/json" } } as never,
    res: { setHeader: () => undefined } as never,
    url: new URL(`http://x${path}`),
    path: path.split("?")[0]!,
    method: input.method,
    auth: { person: input.person } as never,
    json: ((_res: unknown, status: number, body: unknown) => { answer = { status, body }; }) as never,
    readBody: (async () => input.body) as never,
  }).then((out) => (out === PASS ? "PASS" : answer!));
}

function routes(store: ReturnType<typeof createAchievementStore>, card: ProfileCardAccess | null = access) {
  return createAchievementRoutes({ store, person: (auth) => (auth as unknown as { person: string }).person, unlocked: () => undefined, ...(card ? { card } : {}) });
}

const put = (route: ReturnType<typeof routes>, person: string, body: unknown) => call(route, { method: "PUT", path: `${ACHIEVEMENTS_PATH}/settings`, person, body });
const publicOf = (route: ReturnType<typeof routes>, viewer: string, ids: string[]) => call(route, { method: "GET", path: `/api/achievements/public?ids=${ids.join(",")}`, person: viewer }) as Promise<Answer>;

describe("the card in the store", () => {
  it("is empty until written, kept across a restart, and part of the person's own snapshot", () => {
    const { dir, store } = setup();
    expect(store.snapshot(ANN).card).toEqual({});
    store.record(ANN, [{ type: "message.sent" }], "server");
    const written = store.updateCard(ANN, { banner: { bannerPreset: "waves" }, showcase: { achievements: ["first-words"], botId: "quiet" }, avatar: { animate: false } });
    expect(written).toEqual({ ok: true, card: { banner: { bannerPreset: "waves" }, showcase: { achievements: ["first-words"], botId: "quiet" }, avatar: { animate: false } } });
    const again = createAchievementStore({ dataDir: dir, persistDelayMs: 0 });
    expect(again.snapshot(ANN).card).toEqual(written.ok && written.card);
    expect(again.cardOf(ANN)).toEqual(written.ok && written.card);
    expect(again.updateCard(ANN, { banner: null, showcase: null, avatar: null })).toEqual({ ok: true, card: {} });
  });

  it("refuses a featured achievement not unlocked, and writes nothing", () => {
    const { store } = setup();
    expect(store.updateCard(ANN, { showcase: { achievements: ["platinum"] } })).toMatchObject({ ok: false, status: 400, body: { code: "card_achievement" } });
    expect(store.cardOf(ANN)).toEqual({});
  });

  it("keeps the sound switch: absent until set, then the person's own choice", () => {
    const { store } = setup();
    expect(store.snapshot(ANN).settings.sound).toBeUndefined();
    expect(store.updateSettings(ANN, { sound: false }).sound).toBe(false);
    expect(store.updateSettings(ANN, { sound: "loud" }).sound).toBe(false);
    expect(store.snapshot(ANN).settings.sound).toBe(false);
    expect(store.settingsOf(ANN).sound).toBe(false);
    expect(store.updateSettings(ANN, { sound: true }).sound).toBe(true);
    // never on a colleague's card
    expect(JSON.stringify(store.publicPoints([ANN]))).not.toContain("sound");
  });

  it("puts the public part on the public card only with a projection, only while the card is public", () => {
    const { store } = setup();
    store.record(ANN, [{ type: "message.sent" }], "server");
    store.updateCard(ANN, { showcase: { achievements: ["first-words"] } });
    expect(store.publicPoints([ANN])[ANN]).not.toHaveProperty("card");
    const project = (_owner: string, card: { showcase?: { achievements?: string[] } }, unlocked: (id: string) => boolean) => ({ showcase: { achievements: (card.showcase?.achievements ?? []).filter(unlocked) } });
    expect(store.publicPoints([ANN], project)[ANN]!.card).toEqual({ showcase: { achievements: ["first-words"] } });
    // a person without a card gets no card key
    store.record(BEN, [{ type: "message.sent" }], "server");
    expect(store.publicPoints([BEN], project)[BEN]).not.toHaveProperty("card");
    store.updateSettings(ANN, { public: false });
    expect(store.publicPoints([ANN], project)[ANN]).toBeUndefined();
  });

  it("lets a card image be read by its person always, by others only while the card is public and shows it", () => {
    const { store } = setup();
    store.updateCard(ANN, { banner: { bannerUrl: image("ann-wide.png") }, avatar: { animatedUrl: image("ann-moves.gif") } });
    expect(store.cardImageSeen(image("ann-wide.png"), BEN)).toBe(true);
    expect(store.cardImageSeen(image("ann-moves.gif"), BEN)).toBe(true);
    expect(store.cardImageSeen(image("other.png"), BEN)).toBe(false);
    // her switch off: the animated file is hers again
    store.updateCard(ANN, { avatar: { animate: false } });
    expect(store.cardImageSeen(image("ann-moves.gif"), BEN)).toBe(false);
    expect(store.cardImageSeen(image("ann-moves.gif"), ANN)).toBe(true);
    // a private card shows nothing to anyone else
    store.updateSettings(ANN, { public: false });
    expect(store.cardImageSeen(image("ann-wide.png"), BEN)).toBe(false);
    expect(store.cardImageSeen(image("ann-wide.png"), ANN)).toBe(true);
    // but the card uses it still, for anyone but her
    expect([undefined, BEN, ANN].map((except) => store.cardImageUsed(image("ann-wide.png"), except))).toEqual([true, true, false]);
    expect(store.cardImageUsed(image("other.png"))).toBe(false);
  });
});

describe("the steps of a rule of kind all", () => {
  it("are named on the snapshot's item, each done or not", () => {
    const { store } = setup();
    const steps = () => store.snapshot(ANN).items.find((item) => item.id === "great-power")!.steps;
    expect(steps()).toEqual([{ id: "fullaccess.granted", done: false }, { id: "fullaccess.revoked", done: false }]);
    store.record(ANN, [{ type: "fullaccess.granted" }], "client");
    expect(steps()).toEqual([{ id: "fullaccess.granted", done: true }, { id: "fullaccess.revoked", done: false }]);
    // only that kind carries steps
    expect(store.snapshot(ANN).items.filter((item) => item.steps).map((item) => item.id)).toEqual(ACHIEVEMENTS.filter((item) => item.rule.kind === "all").map((item) => item.id));
  });

  it("a locked secret names none; once unlocked every step is done", () => {
    const secret: AchievementDefinition = { id: "hidden-pair", category: "secrets", name: { en: "x", fr: "x" }, description: { en: "x", fr: "x" }, icon: "Star", points: 10, hidden: true, rule: { kind: "all", events: ["konami", "mascot.pet"] }, rewards: [] };
    expect(ruleSteps(secret, { counters: { konami: 1 }, unlocked: {} })).toBeUndefined();
    expect(ruleSteps(secret, { counters: {}, unlocked: { "hidden-pair": 1 } })).toEqual([{ id: "konami", done: true }, { id: "mascot.pet", done: true }]);
    expect(ruleSteps(ACHIEVEMENTS.find((item) => item.id === "first-words")!, { counters: {}, unlocked: {} })).toBeUndefined();
  });
});

describe("PUT /api/me/achievements/settings with a card", () => {
  it("writes a card alone, settings alone, or both, and answers both", async () => {
    const { store } = setup();
    const route = routes(store);
    store.record(ANN, [{ type: "message.sent" }], "server");
    const card = await put(route, ANN, { card: { banner: { bannerUrl: image("ann-wide.png"), bannerEffects: { darken: true } }, showcase: { achievements: ["first-words"], botId: "quiet", pageId: "page_app01" } } });
    expect(card).toEqual({ status: 200, body: { settings: expect.objectContaining({ public: true }), card: { banner: { bannerUrl: image("ann-wide.png"), bannerEffects: { darken: true } }, showcase: { achievements: ["first-words"], botId: "quiet", pageId: "page_app01" } } } });
    const both = await put(route, ANN, { settings: { sound: false }, card: { avatar: { animatedUrl: image("ann-moves.gif") } } });
    expect(both).toMatchObject({ status: 200, body: { settings: { sound: false }, card: { avatar: { animatedUrl: image("ann-moves.gif") } } } });
    const own = await call(route, { method: "GET", person: ANN });
    expect(own).toMatchObject({ status: 200, body: { settings: { sound: false }, card: { banner: { bannerUrl: image("ann-wide.png") }, avatar: { animatedUrl: image("ann-moves.gif") } } } });
  });

  it("an older client's PUT of settings alone leaves the card as it is", async () => {
    const { store } = setup();
    const route = routes(store);
    await put(route, ANN, { card: { banner: { bannerPreset: "grid" }, avatar: { animate: false } } });
    // the released iPhone app's body (AchievementSettingsPatch) and the desktop's
    for (const body of [{ settings: { showPoints: false } }, { settings: { toasts: false, title: null } }]) {
      const answer = await put(route, ANN, body);
      expect(answer).toMatchObject({ status: 200, body: { settings: expect.any(Object) } });
      expect(store.cardOf(ANN)).toEqual({ banner: { bannerPreset: "grid" }, avatar: { animate: false } });
    }
    expect(store.settingsOf(ANN)).toMatchObject({ showPoints: false, toasts: false });
  });

  it("a refused card writes neither the card nor the settings beside it", async () => {
    const { store } = setup();
    const route = routes(store);
    const refused = await put(route, BEN, { settings: { showPoints: false }, card: { showcase: { botId: "nimbus" } } });
    expect(refused).toEqual({ status: 400, body: { code: "card_bot", error: "card.showcase.botId must be one of your own bots" } });
    expect(store.settingsOf(BEN).showPoints).toBe(true);
    expect(await put(route, BEN, { card: { banner: { bannerUrl: image("ann-wide.png") } } })).toMatchObject({ status: 400, body: { code: "card_image" } });
    expect(await put(route, BEN, { card: { showcase: { pageId: "page_app01" } } })).toMatchObject({ status: 400, body: { code: "card_page" } });
    expect(await put(route, BEN, { card: { avatar: { mascotLook: { character: "frog" } } } })).toMatchObject({ status: 403, body: { code: "look_locked" } });
    expect(await put(route, BEN, { card: { title: "Free text" } })).toMatchObject({ status: 400, body: { code: "card_invalid" } });
    expect(await put(route, BEN, { card: "banner" })).toMatchObject({ status: 400, body: { code: "card_invalid" } });
    expect(await put(route, BEN, {})).toMatchObject({ status: 400, body: { error: "settings must be an object" } });
    expect(await put(route, BEN, { settings: [] })).toMatchObject({ status: 400 });
    expect(store.cardOf(BEN)).toEqual({});
  });
});

describe("GET /api/achievements/public with a card", () => {
  async function annWithCard() {
    const { store } = setup();
    const route = routes(store);
    store.record(ANN, [{ type: "message.sent" }], "server");
    await put(route, ANN, { card: {
      banner: { bannerUrl: image("ann-wide.png"), bannerPreset: "dots" },
      showcase: { achievements: ["first-words"], botId: "quiet", pageId: "page_app01" },
      avatar: { animatedUrl: image("ann-moves.gif") },
    } });
    return { store, route };
  }

  it("gives each colleague only the bot and the app they may already see", async () => {
    const { store, route } = await annWithCard();
    const ben = await publicOf(route, BEN, [ANN]);
    expect(ben.body.points[ANN].card.showcase).toEqual({ achievements: ["first-words"], pageId: "page_app01" });
    const cy = await publicOf(route, CY, [ANN]);
    expect(cy.body.points[ANN].card.showcase).toEqual({ achievements: ["first-words"] });
    store.updateCard(ANN, { showcase: { botId: "nimbus" } });
    expect((await publicOf(route, BEN, [ANN])).body.points[ANN].card.showcase).toMatchObject({ botId: "nimbus" });
    expect((await publicOf(route, CY, [ANN])).body.points[ANN].card.showcase).not.toHaveProperty("botId");
  });

  it("never the mascot look, the switch or anything of a private card", async () => {
    const { store, route } = await annWithCard();
    await put(route, ANN, { card: { avatar: { mascotLook: { character: "owl" } } } });
    const shown = (await publicOf(route, BEN, [ANN])).body.points[ANN];
    expect(JSON.stringify(shown)).not.toMatch(/mascotLook|"animate"|sound/);
    store.updateCard(ANN, { avatar: { animate: false } });
    expect((await publicOf(route, BEN, [ANN])).body.points[ANN].card).not.toHaveProperty("avatar");
    store.updateSettings(ANN, { public: false });
    expect((await publicOf(route, BEN, [ANN])).body.points).toEqual({});
  });

  it("gives no card on a server that wires no check", async () => {
    const { store } = await annWithCard();
    expect((await publicOf(routes(store, null), BEN, [ANN])).body.points[ANN]).not.toHaveProperty("card");
  });
});
