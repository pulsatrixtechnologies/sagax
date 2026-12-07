// A person's card (shared/profile-card.ts): the shape a PUT may carry, how a
// patch merges into what is stored, and how a stored card reads back.
import { describe, expect, it } from "vitest";

import { cleanProfileCard, isEmptyProfileCard, mergeProfileCard, parseProfileCardPatch, profileCardImages, PROFILE_SHOWCASE_MAX, type ProfileCard } from "./profile-card.ts";

const image = (name: string) => `/api/attachments/${name}`;

function parsed(input: unknown) {
  const out = parseProfileCardPatch(input);
  if (!out.ok) throw new Error(out.error);
  return out.patch;
}

describe("parseProfileCardPatch", () => {
  it("takes the bot's banner fields, the showcase and the avatar", () => {
    expect(parsed({
      banner: { bannerUrl: image("wide.png"), bannerPreset: "dots", bannerZoom: 1.5, bannerFocusX: 0.2, bannerFocusY: 0.8, bannerEffects: { blur: true } },
      showcase: { achievements: ["first-words", "konami"], botId: "nimbus", pageId: "page_1234" },
      avatar: { animatedUrl: image("moves.gif"), animate: false, mascotLook: { character: "owl" } },
    })).toEqual({
      banner: { bannerUrl: image("wide.png"), bannerPreset: "dots", bannerZoom: 1.5, bannerFocusX: 0.2, bannerFocusY: 0.8, bannerEffects: { blur: true } },
      showcase: { achievements: ["first-words", "konami"], botId: "nimbus", pageId: "page_1234" },
      avatar: { animatedUrl: image("moves.gif"), animate: false, mascotLook: { character: "owl" } },
    });
    expect(parsed({ banner: null, showcase: { botId: null, pageId: "" }, avatar: { animatedUrl: null, animate: null, mascotLook: null } }))
      .toEqual({ banner: null, showcase: { botId: null, pageId: "" }, avatar: { animatedUrl: null, animate: null, mascotLook: null } });
    expect(parsed({})).toEqual({});
  });

  it("refuses what is not a card, naming the field", () => {
    const error = (input: unknown) => {
      const out = parseProfileCardPatch(input);
      return out.ok ? null : out.error;
    };
    expect(error(null)).toMatch(/card must be an object/);
    expect(error([])).toMatch(/card must be an object/);
    expect(error({ title: "Free text" })).toMatch(/not title/);
    expect(error({ tier: "legendary" })).toMatch(/not tier/);
    expect(error({ banner: { bannerUrl: "https://tracker.example.test/pixel.png" } })).toMatch(/^card\.banner\.bannerUrl: /);
    expect(error({ banner: { bannerPreset: "neon" } })).toMatch(/^card\.banner\.bannerPreset: /);
    expect(error({ banner: { bannerZoom: 9 } })).toMatch(/^card\.banner\.bannerZoom: /);
    expect(error({ banner: { color: "red" } })).toMatch(/^card\.banner: /);
    expect(error({ showcase: { achievements: Array.from({ length: PROFILE_SHOWCASE_MAX + 1 }, (_, i) => `a-${i}`) } })).toMatch(/^card\.showcase\.achievements: /);
    expect(error({ showcase: { achievements: ["../x"] } })).toMatch(/^card\.showcase\.achievements: /);
    expect(error({ showcase: { botId: "a b" } })).toMatch(/^card\.showcase\.botId: /);
    expect(error({ showcase: { pageId: "short" } })).toMatch(/^card\.showcase\.pageId: /);
    expect(error({ avatar: { animatedUrl: image("still.jpg") } })).toMatch(/^card\.avatar\.animatedUrl: /);
    expect(error({ avatar: { animatedUrl: image("x.svg") } })).toMatch(/^card\.avatar\.animatedUrl: /);
    expect(error({ avatar: { animate: "yes" } })).toMatch(/^card\.avatar\.animate: /);
    expect(error({ avatar: { mascotLook: { character: "dragon" } } })).toMatch(/^card\.avatar\.mascotLook: /);
  });
});

describe("mergeProfileCard", () => {
  it("changes only the fields a part names; null or empty clears a field, a part sent as null clears the part", () => {
    let card: ProfileCard = mergeProfileCard({}, parsed({ banner: { bannerUrl: image("wide.png"), bannerEffects: { grain: true } }, showcase: { achievements: ["first-words"], botId: "nimbus" } }));
    expect(card).toEqual({ banner: { bannerUrl: image("wide.png"), bannerEffects: { grain: true } }, showcase: { achievements: ["first-words"], botId: "nimbus" } });
    card = mergeProfileCard(card, parsed({ banner: { bannerPreset: "waves" }, showcase: { pageId: "page_1234" } }));
    expect(card).toEqual({ banner: { bannerUrl: image("wide.png"), bannerPreset: "waves", bannerEffects: { grain: true } }, showcase: { achievements: ["first-words"], botId: "nimbus", pageId: "page_1234" } });
    card = mergeProfileCard(card, parsed({ banner: { bannerUrl: "", bannerEffects: null }, showcase: { botId: null } }));
    expect(card).toEqual({ banner: { bannerPreset: "waves" }, showcase: { achievements: ["first-words"], pageId: "page_1234" } });
    card = mergeProfileCard(card, parsed({ banner: null, avatar: { animatedUrl: image("moves.gif") } }));
    expect(card).toEqual({ showcase: { achievements: ["first-words"], pageId: "page_1234" }, avatar: { animatedUrl: image("moves.gif") } });
    expect(mergeProfileCard(card, parsed({ showcase: null, avatar: null }))).toEqual({});
  });

  it("keeps a banner field at its default absent, the way a bot's is (the bot editor's Reset clears all)", () => {
    const reset = { bannerUrl: null, bannerPreset: null, bannerZoom: 1, bannerFocusX: 0.5, bannerFocusY: 0.5, bannerEffects: null };
    const card = mergeProfileCard({ banner: { bannerUrl: image("wide.png"), bannerZoom: 2, bannerFocusX: 0.1 } }, parsed({ banner: reset }));
    expect(card).toEqual({});
    expect(mergeProfileCard({}, parsed({ banner: { bannerPreset: "default", bannerEffects: { blur: false } } }))).toEqual({});
  });

  it("keeps featured achievements once each, in the person's order; the switch is stored only when off", () => {
    expect(mergeProfileCard({}, parsed({ showcase: { achievements: ["konami", "first-words", "konami"] } })).showcase).toEqual({ achievements: ["konami", "first-words"] });
    expect(mergeProfileCard({}, parsed({ showcase: { achievements: [] } }))).toEqual({});
    const off = mergeProfileCard({ avatar: { animatedUrl: image("moves.gif") } }, parsed({ avatar: { animate: false } }));
    expect(off.avatar).toEqual({ animatedUrl: image("moves.gif"), animate: false });
    expect(mergeProfileCard(off, parsed({ avatar: { animate: true } })).avatar).toEqual({ animatedUrl: image("moves.gif") });
  });
});

describe("cleanProfileCard", () => {
  it("reads a stored card back, dropping what is malformed field by field", () => {
    expect(cleanProfileCard(undefined)).toEqual({});
    expect(cleanProfileCard("card")).toEqual({});
    expect(cleanProfileCard({
      banner: { bannerUrl: "https://elsewhere.example.test/x.png", bannerPreset: "grid", junk: 1 },
      showcase: { achievements: ["first-words", 4, "konami"], botId: "nimbus", pageId: 12 },
      avatar: { animatedUrl: image("moves.webp"), animate: false, mascotLook: { character: "owl", futureKey: "x" } },
      extra: { anything: true },
    })).toEqual({
      banner: { bannerPreset: "grid" },
      showcase: { botId: "nimbus" },
      avatar: { animatedUrl: image("moves.webp"), animate: false, mascotLook: { character: "owl" } },
    });
    // a list a newer build made longer keeps its first ones
    const long = cleanProfileCard({ showcase: { achievements: Array.from({ length: 9 }, (_, i) => `a-${i}`) } });
    expect(long.showcase?.achievements).toHaveLength(PROFILE_SHOWCASE_MAX);
  });

  it("names its images, the animated one only while shown", () => {
    const card: ProfileCard = { banner: { bannerUrl: image("wide.png") }, avatar: { animatedUrl: image("moves.gif"), animate: false } };
    expect(profileCardImages(card)).toEqual([image("wide.png"), image("moves.gif")]);
    expect(profileCardImages(card, true)).toEqual([image("wide.png")]);
    expect(profileCardImages(undefined)).toEqual([]);
    expect(isEmptyProfileCard({})).toBe(true);
    expect(isEmptyProfileCard(card)).toBe(false);
  });
});
