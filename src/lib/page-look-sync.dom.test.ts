// @vitest-environment happy-dom
// The address a page is drawn from while the server learns the person's look
// (src/lib/page-look-sync.ts usePageSkin, #9949).
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { resetPageLookSync, sendPageLook, usePageSkin } from "./page-look-sync";
import { decodeSkinTokens, SKIN_PARAM_MAX, skinRevision, themeRevision } from "./page-theme";
import { fallbackWidgetTokens, WIDGET_THEME_TOKENS, widgetThemeFromTokens, type WidgetTheme, type WidgetThemeTokens } from "./widget-kit";

const ok = async () => new Response("{}", { status: 200 });
let root: Root;
let drawn: string[];
function Page({ theme }: { theme: WidgetTheme }) {
  const skin = usePageSkin(theme);
  if (drawn.at(-1) !== skin) drawn.push(skin);
  return null;
}
const show = (theme: WidgetTheme) => act(async () => root.render(createElement(Page, { theme })));

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  drawn = [];
  root = createRoot(document.createElement("div"));
});
afterEach(async () => {
  await act(async () => root.unmount());
  resetPageLookSync();
});

describe("usePageSkin", () => {
  const small: WidgetThemeTokens = { ...fallbackWidgetTokens("dark"), "--spacing": "6px" };
  const large: WidgetThemeTokens = { ...Object.fromEntries(WIDGET_THEME_TOKENS.map((name) => [name, "a".repeat(60)])), "--code-color-scheme": "dark" };

  it("a page whose address says everything is not drawn again when the server has the look", async () => {
    const theme = widgetThemeFromTokens(small);
    await show(theme);
    await act(async () => sendPageLook({ dark: small }, ok));
    expect(drawn).toHaveLength(1);
    expect(decodeSkinTokens(drawn[0])?.["--spacing"]).toBe("6px");
    // the next page refers to it
    await show(widgetThemeFromTokens({ ...small, "--color-accent": "#123456" }));
    expect(skinRevision(drawn[1])).toBe(themeRevision(small));
    expect(decodeSkinTokens(drawn[1])?.["--color-accent"]).toBe("#123456");
  });

  it("a theme too big for an address is asked again once the server has it", async () => {
    await show(widgetThemeFromTokens(large));
    expect(skinRevision(drawn[0])).toBeUndefined();
    await act(async () => sendPageLook({ dark: large }, ok));
    expect(drawn).toHaveLength(2);
    expect(skinRevision(drawn[1])).toBe(themeRevision(large));
    for (const value of drawn) expect(value.length).toBeLessThanOrEqual(SKIN_PARAM_MAX);
  });
});
