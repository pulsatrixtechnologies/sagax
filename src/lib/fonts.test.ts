// Registry and stylesheet are two halves of one contract: a font listed here
// without a CSS block silently renders as the skin's font, so it gets a test.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { readdirSync } from "node:fs";
import { DEFAULT_FONT, DEFAULT_RESPONSE_FONT, FONT_IDS, RESPONSE_FONT_IDS, RESPONSE_FONT_SKINS, applyFont, applyResponseFont, readFont, readResponseFont } from "./fonts";

const css = readFileSync(
  join(dirname(fileURLToPath(import.meta.url)), "../styles.css"),
  "utf8",
);

const blocks = new Set(
  [...css.matchAll(/:root\[data-font="([a-z-]+)"\]/g)].map(([, id]) => id),
);

describe("fonts", () => {
  // Vitest runs in node here: stand in the two globals the module touches.
  beforeEach(() => {
    const store = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
    });
    vi.stubGlobal("document", { documentElement: { dataset: {} as DOMStringMap } });
  });

  it("gives every non-default font a stylesheet block that sets --font-sans", () => {
    for (const id of FONT_IDS.filter((f) => f !== DEFAULT_FONT)) {
      expect(blocks).toContain(id);
      const body = css.match(new RegExp(`:root\\[data-font="${id}"\\]\\s*\\{([^}]*)\\}`))?.[1] ?? "";
      expect(body).toMatch(/--font-sans\s*:/);
    }
  });

  it("registers every stylesheet block", () => {
    // SAFETY: the assertion only fits toContain()'s parameter type.
    for (const id of blocks) expect(FONT_IDS).toContain(id as (typeof FONT_IDS)[number]);
  });

  it("stamps a chosen font and remembers it", () => {
    applyFont("poppins");
    expect(document.documentElement.dataset.font).toBe("poppins");
    expect(readFont()).toBe("poppins");
  });

  it("clears the attribute for the skin default", () => {
    applyFont("poppins");
    applyFont(DEFAULT_FONT);
    expect(document.documentElement.dataset.font).toBeUndefined();
    expect(readFont()).toBe(DEFAULT_FONT);
  });

  it("falls back to the default for an unknown stored value", () => {
    localStorage.setItem("omb-font", "comic-sans");
    expect(readFont()).toBe(DEFAULT_FONT);
  });

  // #8704: the response font is a second choice, apart from the interface
  // font, and only the Inspired by Claude theme reads it.
  describe("the response font", () => {
    const skinsDir = join(dirname(fileURLToPath(import.meta.url)), "../styles/skins");
    const claude = readFileSync(join(skinsDir, "claude.css"), "utf8");

    it("stamps a chosen response font, remembers it, and leaves the interface font alone", () => {
      applyFont("inter");
      applyResponseFont("serif");
      expect(document.documentElement.dataset.responseFont).toBe("serif");
      expect(document.documentElement.dataset.font).toBe("inter");
      expect(readResponseFont()).toBe("serif");
      expect(readFont()).toBe("inter");
    });

    it("clears the attribute when the replies match the interface, and for an unknown stored value", () => {
      applyResponseFont("serif");
      applyResponseFont(DEFAULT_RESPONSE_FONT);
      expect(document.documentElement.dataset.responseFont).toBeUndefined();
      localStorage.setItem("omb-response-font", "comic-sans");
      expect(readResponseFont()).toBe(DEFAULT_RESPONSE_FONT);
    });

    it("gives every non-default response font a rule on the replies, under both modes of the theme", () => {
      for (const id of RESPONSE_FONT_IDS.filter((entry) => entry !== DEFAULT_RESPONSE_FONT)) {
        const rule = claude.match(new RegExp(`:root\\[data-response-font="${id}"\\]([^{]*)\\{([^}]*)\\}`));
        expect(rule, id).not.toBeNull();
        for (const skin of RESPONSE_FONT_SKINS) expect(rule![1]).toContain(`[data-skin="${skin}"]`);
        expect(rule![1]).toContain('[data-retro-role="bot"]');
        expect(rule![2]).toMatch(/font-family\s*:/);
      }
    });

    it("leaves every other theme and the shared sheet with one face", () => {
      // the other presets and the default layout: no rule anywhere but the one theme reads the attribute
      expect(css).not.toContain("data-response-font");
      for (const file of readdirSync(skinsDir).filter((name) => name.endsWith(".css") && name !== "claude.css")) {
        expect(readFileSync(join(skinsDir, file), "utf8"), file).not.toContain("data-response-font");
      }
      // and in the one theme, every rule that reads it is scoped to that theme's skins
      for (const [selector] of claude.matchAll(/[^{}]*data-response-font[^{}]*\{/g)) {
        if (selector.trimStart().startsWith("/*")) continue;
        expect(selector).toMatch(/\[data-skin="claude-(light|dark)"\]/);
      }
    });
  });
});
