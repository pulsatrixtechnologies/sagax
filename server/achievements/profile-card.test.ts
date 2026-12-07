// What a person's card may name and what a colleague receives of it
// (server/achievements/profile-card.ts): isolation between people
// (D-20261207-003, D-20261207-032, M-20261207-034, D-20261207-033).
import { describe, expect, it } from "vitest";

import { ACHIEVEMENTS } from "../../shared/achievements-catalog.ts";
import { parseProfileCardPatch, type ProfileCard, type ProfileCardPatch } from "../../shared/profile-card.ts";
import { cardAccessRefusal, cardRecordRefusal, publicProfileCard, type ProfileCardAccess } from "./profile-card.ts";

const ANN = "pr_ann";
const BEN = "pr_ben";
const image = (name: string) => `/api/attachments/${name}`;

function patch(input: unknown): ProfileCardPatch {
  const out = parseProfileCardPatch(input);
  if (!out.ok) throw new Error(out.error);
  return out.patch;
}

/** Ann owns nimbus (shared with Ben) and quiet (hers only); page_shared reads for Ben, page_mine does not. */
function access(overrides: Partial<ProfileCardAccess> = {}): ProfileCardAccess {
  const bots: Record<string, { owner: string; viewers: string[] }> = { nimbus: { owner: ANN, viewers: [ANN, BEN] }, quiet: { owner: ANN, viewers: [ANN] }, bens: { owner: BEN, viewers: [BEN] } };
  const pages: Record<string, { owner: string; readers: string[] }> = { page_shared: { owner: ANN, readers: [ANN, BEN] }, page_mine01: { owner: ANN, readers: [ANN] } };
  const files: Record<string, string[]> = { [image("ann.png")]: [ANN], [image("moves.gif")]: [ANN], [image("room.png")]: [ANN, BEN] };
  return {
    ownsBot: (person, id) => bots[id]?.owner === person,
    seesBot: (viewer, owner, id) => bots[id]?.owner === owner && bots[id]!.viewers.includes(viewer),
    ownsPage: (person, id) => pages[id]?.owner === person,
    seesPage: (viewer, owner, id) => pages[id]?.owner === owner && pages[id]!.readers.includes(viewer),
    images: { stored: (url) => url in files, reads: (person, url) => files[url]?.includes(person) ?? false },
    ...overrides,
  };
}

describe("cardAccessRefusal: a card names only the person's own things", () => {
  it("passes her own images, bot and app", () => {
    expect(cardAccessRefusal(ANN, patch({ banner: { bannerUrl: image("ann.png") }, showcase: { botId: "quiet", pageId: "page_mine01" }, avatar: { animatedUrl: image("moves.gif") } }), access())).toBeNull();
    // a file of a room she is in reads for her too
    expect(cardAccessRefusal(BEN, patch({ banner: { bannerUrl: image("room.png") } }), access())).toBeNull();
  });

  it("refuses an image she cannot already open or the server does not hold (#6675 for the card)", () => {
    expect(cardAccessRefusal(BEN, patch({ banner: { bannerUrl: image("ann.png") } }), access())).toMatchObject({ status: 400, body: { code: "card_image", error: expect.stringMatching(/^card\.banner\.bannerUrl must be an image you can already open/) } });
    expect(cardAccessRefusal(BEN, patch({ avatar: { animatedUrl: image("moves.gif") } }), access())).toMatchObject({ status: 400, body: { code: "card_image", error: expect.stringMatching(/^card\.avatar\.animatedUrl /) } });
    expect(cardAccessRefusal(ANN, patch({ banner: { bannerUrl: image("gone.png") } }), access())).toMatchObject({ body: { code: "card_image", error: expect.stringMatching(/existing stored image/) } });
  });

  it("refuses another person's bot or app, and one that does not exist, in the same words", () => {
    const bot = cardAccessRefusal(BEN, patch({ showcase: { botId: "nimbus" } }), access());
    expect(bot).toEqual({ status: 400, body: { code: "card_bot", error: "card.showcase.botId must be one of your own bots" } });
    expect(cardAccessRefusal(BEN, patch({ showcase: { botId: "nobody" } }), access())).toEqual(bot);
    const page = cardAccessRefusal(BEN, patch({ showcase: { pageId: "page_shared" } }), access());
    expect(page).toEqual({ status: 400, body: { code: "card_page", error: "card.showcase.pageId must be one of your own published apps" } });
  });

  it("writes no image, bot or app on a server that wires no check; clearing them stays possible", () => {
    expect(cardAccessRefusal(ANN, patch({ banner: { bannerUrl: image("ann.png") } }), undefined)).toMatchObject({ body: { code: "card_image" } });
    expect(cardAccessRefusal(ANN, patch({ showcase: { botId: "quiet" } }), undefined)).toMatchObject({ body: { code: "card_bot" } });
    expect(cardAccessRefusal(ANN, patch({ showcase: { pageId: "page_mine01" } }), undefined)).toMatchObject({ body: { code: "card_page" } });
    expect(cardAccessRefusal(ANN, patch({ banner: { bannerUrl: null, bannerPreset: "dots" }, showcase: { botId: null }, avatar: { animate: false } }), undefined)).toBeNull();
  });
});

describe("cardRecordRefusal: what her record decides", () => {
  const record = { unlocked: { "first-words": 1, konami: 2 } };

  it("features only achievements she unlocked, a secret included once unlocked", () => {
    expect(cardRecordRefusal(patch({ showcase: { achievements: ["first-words", "konami"] } }), record, new Set(), ACHIEVEMENTS)).toBeNull();
    expect(cardRecordRefusal(patch({ showcase: { achievements: ["platinum"] } }), record, new Set(), ACHIEVEMENTS)).toMatchObject({ status: 400, body: { code: "card_achievement", error: expect.stringMatching(/"platinum" is not unlocked/) } });
    expect(cardRecordRefusal(patch({ showcase: { achievements: ["made-up"] } }), record, new Set(), ACHIEVEMENTS)).toMatchObject({ status: 400, body: { code: "card_achievement" } });
  });

  it("refuses a locked Mastery look as a bot's look is refused (403 look_locked); one already worn stays", () => {
    const locked = cardRecordRefusal(patch({ avatar: { mascotLook: { character: "frog" } } }), record, new Set(), ACHIEVEMENTS);
    expect(locked).toMatchObject({ status: 403, body: { code: "look_locked", character: "frog" } });
    expect(cardRecordRefusal(patch({ avatar: { mascotLook: { character: "frog" } } }), { ...record, card: { avatar: { mascotLook: { character: "frog" } } } }, new Set(), ACHIEVEMENTS)).toBeNull();
    expect(cardRecordRefusal(patch({ avatar: { mascotLook: { character: "frog" } } }), record, new Set(["character:frog"]), ACHIEVEMENTS)).toBeNull();
    expect(cardRecordRefusal(patch({ avatar: { mascotLook: { character: "owl" } } }), record, new Set(), ACHIEVEMENTS)).toBeNull();
  });
});

describe("publicProfileCard: what a colleague receives", () => {
  const card: ProfileCard = {
    banner: { bannerUrl: image("ann.png"), bannerPreset: "dots", bannerEffects: { grain: true } },
    showcase: { achievements: ["first-words", "konami"], botId: "quiet", pageId: "page_mine01" },
    avatar: { animatedUrl: image("moves.gif"), mascotLook: { character: "owl" } },
  };
  const unlocked = (id: string) => id === "first-words";
  // Ben reads Ann's card images through her public card (attachmentSeenBy)
  const readable = access({ images: { stored: () => true, reads: () => true } });

  it("never a bot or an app the colleague could not already see", () => {
    const shown = publicProfileCard(ANN, card, unlocked, BEN, readable)!;
    expect(shown.showcase).toEqual({ achievements: ["first-words"] });
    const shared = publicProfileCard(ANN, { ...card, showcase: { botId: "nimbus", pageId: "page_shared" } }, unlocked, BEN, readable)!;
    expect(shared.showcase).toEqual({ botId: "nimbus", pageId: "page_shared" });
    // a bot that changed hands is no longer hers to feature
    expect(publicProfileCard(ANN, { showcase: { botId: "bens" } }, unlocked, BEN, readable)).toBeUndefined();
  });

  it("the banner, the animated avatar while her switch is on, never the mascot look", () => {
    const shown = publicProfileCard(ANN, card, unlocked, BEN, readable)!;
    expect(shown.banner).toEqual({ bannerUrl: image("ann.png"), bannerPreset: "dots", bannerEffects: { grain: true } });
    expect(shown.avatar).toEqual({ animatedUrl: image("moves.gif") });
    expect(JSON.stringify(shown)).not.toMatch(/mascotLook|animate"/);
    const still = publicProfileCard(ANN, { ...card, avatar: { ...card.avatar!, animate: false } }, unlocked, BEN, readable)!;
    expect(still.avatar).toBeUndefined();
  });

  it("an image this colleague cannot read is left out, the rest of the banner stays", () => {
    const shown = publicProfileCard(ANN, card, unlocked, BEN, access())!;
    expect(shown.banner).toEqual({ bannerPreset: "dots", bannerEffects: { grain: true } });
    expect(shown.avatar).toBeUndefined();
  });

  it("nothing left is no card at all", () => {
    expect(publicProfileCard(ANN, {}, unlocked, BEN, readable)).toBeUndefined();
    expect(publicProfileCard(ANN, { showcase: { achievements: ["konami"] } }, unlocked, BEN, readable)).toBeUndefined();
  });
});
