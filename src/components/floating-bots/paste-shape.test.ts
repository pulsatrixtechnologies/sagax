// The mascot picker's "+" takes a pasted open-bot-avatar definition as the bot's shape (#4160, #5369).
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { loadAllBakedStills } from "../shape-stills";
import { NOTHING_LOCKED } from "../../../shared/achievements";
import { resetAchievementsForTests } from "@/lib/achievements";
import { botMascotLook, completeMascotLook } from "../../../shared/mascot-look";
import { setLocale, t } from "@/lib/i18n";
import { ENGINE_AVATAR_REASONS } from "../../../shared/engine-avatar-def";
import MascotPicker, { PASTE_REASON_LABEL } from "./MascotPicker";
import { pastedShapeLook } from "./mascot-picker";

beforeAll(() => loadAllBakedStills());
beforeEach(() => resetAchievementsForTests({ unlocks: NOTHING_LOCKED }));
afterEach(() => setLocale("en"));

const kite = {
  version: 1,
  id: "kite",
  name: "Kite",
  body: { path: "M50 10L86 50L50 90L14 50Z" },
  eyes: { x: 50, y: 48, spacing: 14, scale: 1 },
};

const shapeTab = (mascotLook: unknown, tab: "bot" | "upload" = "bot") =>
  renderToStaticMarkup(
    createElement(MascotPicker, {
      bot: { color: "blue" as never, mascotSkin: "none" as never, mascotLook: botMascotLook(mascotLook) },
      onPatch: () => undefined,
      initialTab: tab,
    }),
  );

describe("pastedShapeLook", () => {
  it("stores a valid pasted definition on the bot's look, its shape kept for the platforms that cannot draw it yet", () => {
    const look = completeMascotLook({ character: "shape", shape: "star" });
    const result = pastedShapeLook(look, JSON.stringify(kite));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.mascotLook.shape).toBe("star");
    expect(result.mascotLook.avatarDef).toMatchObject({ version: 1, id: "kite", name: "Kite" });
    // what is stored is what the server accepts
    expect(botMascotLook(JSON.parse(JSON.stringify(result.mascotLook))).avatarDef).toMatchObject({ id: "kite" });
  });

  it("refuses a definition the engine refuses and says why, as reasons a person reads", () => {
    const look = completeMascotLook({ character: "shape" });
    const result = pastedShapeLook(look, JSON.stringify({ ...kite, eyes: { ...kite.eyes, scale: 9 } }));
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.reasons).toContain("eyesSize");
  });

  it("says each reason in the person's language, never the engine's English text", () => {
    setLocale("fr");
    for (const reason of ENGINE_AVATAR_REASONS) {
      const fr = t(PASTE_REASON_LABEL[reason]);
      expect(fr).not.toBe(PASTE_REASON_LABEL[reason]);
      expect(fr).not.toMatch(/out of range|\d+\.\.\d+|must be/);
    }
    expect(t(PASTE_REASON_LABEL.eyesSize)).toContain("yeux");
  });
});

describe("the Bot and Upload tabs", () => {
  it("keeps the Bot grid free of paste chrome; Upload holds the import field [D-20261130-044]", () => {
    const html = shapeTab({ character: "shape", shape: "star" });
    expect(html).not.toContain("data-shape-paste");
    expect(html).not.toContain("data-mascot-add-open");
    expect(html).not.toContain("data-own-shape");
    expect(html).toMatch(/data-character-shape="star"[^>]*aria-pressed="true"/);
    const open = shapeTab({ character: "shape", shape: "star" }, "upload");
    expect(open).toMatch(/data-mascot-add-import=""[\s\S]*<textarea[\s\S]*data-mascot-import=""/);
    expect(open).toContain('type="file"');
    expect(open).not.toContain("data-mascot-add-generate");
  });

  it("with onGenerate, the Generate tab offers Generate; Keep / Retry / Cancel appear only after a valid reply (#5450)", () => {
    const html = renderToStaticMarkup(
      createElement(MascotPicker, {
        bot: { color: "blue" as never, mascotSkin: "none" as never, mascotLook: botMascotLook({ character: "shape", shape: "star" }) },
        onPatch: () => undefined,
        initialTab: "generate",
        onGenerate: async () => "",
      }),
    );
    expect(html).toContain("data-mascot-add-generate");
    expect(html).toContain("data-mascot-generate");
    expect(html).toContain(t("mascotPicker.add.generate"));
    expect(html).not.toContain("data-mascot-generate-preview");
    expect(html).not.toContain("data-mascot-generate-keep");
  });

  it("shows the pasted shape as the chosen one, by its name, and no catalog shape as chosen", () => {
    const html = shapeTab({ character: "shape", shape: "star", avatarDef: kite });
    expect(html).toContain("data-own-shape=\"\"");
    expect(html).toMatch(/data-own-shape=""[^>]*aria-pressed="true"/);
    expect(html).not.toMatch(/data-character-shape="[a-z-]+"[^>]*aria-pressed="true"/);
    // [M-20261125-064] no text in the grid: the name is the tile's accessible name and its tooltip (it was a caption)
    expect(html).toMatch(/data-own-shape=""[^>]*aria-label="Kite, your own shape"[^>]*title="Kite"/);
    // it sits after the catalog shapes
    expect(html.indexOf("data-own-shape")).toBeGreaterThan(html.lastIndexOf("data-character-shape="));
  });
});
