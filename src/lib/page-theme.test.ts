// The default theme of bot content (2026-10-28): pages and widgets draw in
// the app's look, light and dark, and the bots are told to use it.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { buildWidgetDocument } from "./rich-blocks.ts";
import { decodeSkinTokens, encodeSkinTokens, pageThemeCss, pageThemeVars, PAGE_THEME_LAYER, SKIN_PARAM_MAX, skinRevision, skinTokensFit, themeRevision, themeTokens } from "./page-theme.ts";
import { fallbackWidgetTokens, onSpacingScale, WIDGET_CORE_TOKENS, WIDGET_KIT_CSS, WIDGET_THEME_TOKENS, widgetThemeFromTokens, type WidgetThemeTokens } from "./widget-kit.ts";
import { WIDGET_TOKEN_FAMILIES } from "./widget-tokens.generated.ts";
import { widgetTokensSource } from "../../scripts/gen-widget-tokens.mjs";
import { iosWidgetKitSource } from "./page-theme-ios.ts";
import { pageDocument } from "../../server/pages/published-pages-render.ts";
import { WIDGET_KIT_PROMPT } from "../../server/system-prompt.ts";
import { PAGE_TOOL_DEFINITIONS } from "../../server/drivers/agents-page-tools.ts";
import { APP_TOOL_DEFINITIONS } from "../../server/drivers/agents-app-tools.ts";

const COMPONENTS = [".card{", ".badge{", ".btn{", ".stat{", ".stat-card{", ".bar-chart{", ".list{", "svg.chart", ".table{"];

describe("the page theme", () => {
  it("is injected into every kind of page, before the page's own markup, in its own layer", () => {
    for (const kind of ["html", "markdown", "presentation"] as const) {
      const doc = pageDocument({ kind, title: "T", content: kind === "html" ? "<style>body{color:red}</style><h1>x</h1>" : "# x" }, { theme: "dark" });
      expect(doc).toContain(`@layer ${PAGE_THEME_LAYER}{`);
      for (const name of COMPONENTS) expect(doc).toContain(name);
      if (kind === "html") expect(doc.indexOf(`@layer ${PAGE_THEME_LAYER}`)).toBeLessThan(doc.indexOf("body{color:red}"));
    }
  });

  it("gives the application style by default and the page's own style when asked", () => {
    const html = "<!doctype html><html lang=\"en\"><head></head><body><style>body{color:red}</style><h1>x</h1></body></html>";
    const app = pageDocument({ kind: "html", title: "T", content: html }, { theme: "dark" });
    expect(app).toContain("data-appearance=\"application\"");
    expect(app).toContain("data-scheme=\"dark\"");
    expect(app).toContain("html[data-appearance=\"application\"] body");
    expect(app).toContain("--space-4:16px");
    expect(app).toContain(".btn{");
    expect(app.indexOf(`@layer ${PAGE_THEME_LAYER}`)).toBeLessThan(app.indexOf("body{color:red}"));
    const own = pageDocument({ kind: "html", title: "T", content: html }, { theme: "light", appearance: "own" });
    expect(own).toContain("data-appearance=\"own\"");
    expect(own).not.toContain("sagax-page-application");
    expect(own).toContain("--background:#ffffff");
  });

  it("follows light and dark, and the reader's system when the app gives no theme", () => {
    expect(pageThemeVars("dark")).toContain("color-scheme:dark");
    expect(pageThemeVars("dark")).toContain("--background:#161616");
    expect(pageThemeVars("light")).toContain("color-scheme:light");
    expect(pageThemeVars("light")).toContain("--background:#ffffff");
    expect(pageThemeVars("light")).not.toContain("prefers-color-scheme");
    const both = pageThemeVars();
    expect(both).toContain("--background:#ffffff");
    expect(both).toContain("@media screen and (prefers-color-scheme:dark){:root{color-scheme:dark;--background:#161616");
    // printed, always on white
    expect(pageThemeVars("dark")).toContain("@media print{:root{color-scheme:light;--background:#ffffff");
  });

  it("takes the person's skin tokens and never an unsafe value", () => {
    const css = pageThemeCss({ kind: "html", scheme: "dark", tokens: { "--color-panel": "#060f20", "--color-ink": "red}</style><script>x()</script>" } });
    expect(css).toContain("--background:#060f20");
    expect(css).toContain("--foreground:#f5f5f5");
    expect(css).not.toContain("x()");
  });

  it("carries the skin in the preview address: known tokens and safe values only", () => {
    const value = encodeSkinTokens({ "--color-panel": "#060f20", "--font-sans": "\"Geist Variable\", sans-serif" });
    expect(value).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(decodeSkinTokens(value)).toEqual({ "--color-panel": "#060f20", "--font-sans": "\"Geist Variable\", sans-serif" });
    const sneaky = Buffer.from(JSON.stringify({ "--color-panel": "url(https://evil.test)", "--other": "#000", "--color-ink": "#111" })).toString("base64url");
    expect(decodeSkinTokens(sneaky)).toEqual({ "--color-ink": "#111" });
    for (const bad of ["", "%%%", "a".repeat(5000), Buffer.from("[1]").toString("base64url"), Buffer.from("nope").toString("base64url")]) {
      expect(decodeSkinTokens(bad)).toBeUndefined();
    }
  });
});

/** A theme that changes every token, each value as long as a real one gets. */
const FULL: WidgetThemeTokens = Object.fromEntries(WIDGET_THEME_TOKENS.map((name, index) => [name,
  name === "--code-color-scheme" ? "dark"
    : name.startsWith("--radius") ? "20px"
    : name === "--spacing" ? "6px"
    : /shadow/.test(name) ? `0 ${index}px 40px 0 rgb(10 20 30 / 0.5), 0 2px 5px 0 rgb(10 20 30 / 0.25)`
    : name === "--app-glow" ? "radial-gradient(ellipse 90% 60% at 18% 0%, #ff4fd8, transparent 70%)"
    : `#${(0x100000 + index).toString(16)}`]));

describe("the whole theme (#9949)", () => {
  it("exposes every app token by name without overwriting the small corner", () => {
    const tokens: WidgetThemeTokens = { ...FULL, "--radius-sm": "3px", "--radius-lg": "8px" };
    for (const css of [widgetThemeFromTokens(tokens).css, pageThemeVars("dark", tokens).split("@media")[0]!]) {
      const declarations = new Map(css.slice(css.indexOf("{") + 1, -1).split(";").map((pair) => pair.split(":") as [string, string]));
      for (const name of WIDGET_THEME_TOKENS) expect(declarations.get(name), name).toBe(tokens[name]);
    }
  });

  it("knows every token family of the app's stylesheets", () => {
    const file = join(process.cwd(), "src", "lib", "widget-tokens.generated.ts");
    expect(readFileSync(file, "utf8")).toBe(widgetTokensSource());
    for (const [family, names] of Object.entries(WIDGET_TOKEN_FAMILIES)) {
      expect(names.length, family).toBeGreaterThan(0);
      for (const name of names) expect(WIDGET_THEME_TOKENS).toContain(name);
    }
    // no token without a fallback: a page is drawn when there is no look
    for (const scheme of ["light", "dark"] as const) for (const name of WIDGET_THEME_TOKENS) expect(fallbackWidgetTokens(scheme)[name], name).toBeTruthy();
  });

  it("draws widgets and every kind of page with the radius, spacing, shadows and identity colors", () => {
    const widget = widgetThemeFromTokens(FULL).css;
    const pages = (["html", "markdown", "presentation", "design"] as const).map((kind) => pageThemeCss({ kind, scheme: "dark", tokens: FULL }));
    for (const css of [widget, ...pages]) {
      expect(css).toContain("--space-unit:6px");
      expect(css).toContain("--radius-xl:20px");
      expect(css).toContain(`--shadow-xs:${FULL["--shadow-xs"]}`);
      expect(css).toContain(`--float-shadow:${FULL["--float-shadow"]}`);
      expect(css).toContain(`--identity-blue:${FULL["--identity-blue"]}`);
      expect(css).toContain(`--chart-2:${FULL["--identity-green"]}`);
    }
    for (const css of pages) {
      expect(css).toContain("--space-4:24px");
      expect(css).toContain(`--page-glow:${FULL["--app-glow"]}`);
    }
    // a widget sits on the bubble: no ground, no glow
    expect(widget).toContain("--page-glow:none");
    // and the components read them
    expect(WIDGET_KIT_CSS).toMatch(/\.card\{[^}]*border-radius:var\(--radius-card\)[^}]*box-shadow:var\(--shadow-xs\)/);
    expect(WIDGET_KIT_CSS).toContain(".card-content{padding:calc(var(--space-unit)*3) calc(var(--space-unit)*3.5)}");
    expect(WIDGET_KIT_CSS).toMatch(/\.badge\{[^}]*border-radius:var\(--radius-pill\)/);
    expect(pages[3]).toContain("border-radius:min(calc(var(--radius-xl)*3),48px)");
    expect(pages[3]).toContain("var(--float-shadow)}");
  });

  it("square corners square the pills; paper keeps the light fallback whole", () => {
    expect(widgetThemeFromTokens({ "--radius-xl": "0px" }).css).toContain("--radius-pill:0px");
    expect(widgetThemeFromTokens({ "--radius-xl": "12px" }).css).toContain("--radius-pill:999px");
    const print = /@media print\{([\s\S]*)\}$/.exec(pageThemeVars("dark", FULL))![1]!;
    expect(print).toBe(pageThemeVars("light").split("@media print")[0]);
  });

  it("puts paddings, margins and gaps on the spacing scale, nothing else", () => {
    expect(onSpacingScale(".a{padding:10px 14px;margin:0 0 8px;gap:2px;height:32px;margin-top:-6.5px;padding-inline-end:30PX}"))
      .toBe(".a{padding:calc(var(--space-unit)*2.5) calc(var(--space-unit)*3.5);margin:0 0 calc(var(--space-unit)*2);gap:2px;height:32px;margin-top:-6.5px;padding-inline-end:30PX}");
  });

  it("keeps the address under the cap whatever the size of the theme", () => {
    expect(skinTokensFit(FULL)).toBe(false);
    const alone = encodeSkinTokens(FULL);
    expect(alone.length).toBeGreaterThan(0);
    expect(alone.length).toBeLessThanOrEqual(SKIN_PARAM_MAX);
    // what shows most is what it kept
    expect(decodeSkinTokens(alone)).toMatchObject(Object.fromEntries([...WIDGET_CORE_TOKENS, "--spacing"].map((name) => [name, FULL[name as keyof WidgetThemeTokens]])));
    const huge = Object.fromEntries(WIDGET_THEME_TOKENS.map((name) => [name, "a".repeat(800)]));
    for (const value of [encodeSkinTokens(huge), encodeSkinTokens(huge, "abc")]) expect(value.length).toBeLessThanOrEqual(SKIN_PARAM_MAX);
    // a shipped look fits, and says only what differs from the fallback skin
    expect(decodeSkinTokens(encodeSkinTokens({ ...fallbackWidgetTokens("dark"), "--spacing": "5px" }))).toEqual({
      ...Object.fromEntries(WIDGET_CORE_TOKENS.map((name) => [name, fallbackWidgetTokens("dark")[name]])), "--spacing": "5px" });
  });

  it("leaves room for the preview frame path, ticket and options", () => {
    const frame = "https://example.test/pages/preview-frame/" + "a".repeat(40) + "/1234?t=" + "b".repeat(144) + "&a=1&k=10000000&c=dark&p=application&s=";
    for (const revision of [undefined, "abc"]) {
      const tokens = Object.fromEntries(WIDGET_THEME_TOKENS.map((name) => [name, "a".repeat(110)]));
      expect((frame + encodeSkinTokens(tokens, revision)).length).toBeLessThanOrEqual(4096);
    }
  });

  it("preserves a known revision even when the only overrides are outside the core", () => {
    const tokens = { "--spacing": "7px" };
    const revision = themeRevision(tokens);
    expect(skinRevision(encodeSkinTokens(tokens, revision))).toBe(revision);
  });

  it("names the look the server keeps, with the core tokens only", () => {
    const revision = themeRevision(FULL);
    const value = encodeSkinTokens(FULL, revision);
    expect(skinRevision(value)).toBe(revision);
    expect(Object.keys(decodeSkinTokens(value)!).sort()).toEqual([...WIDGET_CORE_TOKENS].sort());
    expect(themeRevision(themeTokens(FULL))).toBe(revision);
    expect(themeRevision({ ...FULL, "--spacing": "7px" })).not.toBe(revision);
    // a bot's accent is not another theme
    expect(themeRevision({ ...FULL, "--color-accent": "#123456" })).toBe(revision);
    expect(skinRevision(encodeSkinTokens(FULL))).toBeUndefined();
    expect(skinRevision(Buffer.from(JSON.stringify({ "@": "../x", "--color-ink": "#111" })).toString("base64url"))).toBeUndefined();
  });
});

describe("the widget theme", () => {
  it("is in every widget document, with the new components, light and dark", () => {
    for (const scheme of ["light", "dark"] as const) {
      const doc = buildWidgetDocument("<div class=\"card\"></div>", scheme);
      expect(doc).toContain(`color-scheme:${scheme}`);
      for (const name of COMPONENTS) expect(doc).toContain(name);
    }
  });

  it("is the same on the phone (WidgetKit.generated.swift is current)", () => {
    const file = join(process.cwd(), "ios", "Sources", "CompanionCore", "WidgetKit.generated.swift");
    expect(readFileSync(file, "utf8")).toBe(iosWidgetKitSource());
  });
});

describe("the bots are told to use it", () => {
  it("the system prompt names the classes and the variables, and the page theme", () => {
    for (const word of [".card", ".stat-card", ".stat-delta", ".bar-chart", ".list", ".badge", ".btn", ".table", "svg.chart", "--foreground", "--card", "--primary", "--border", "--chart-1", "propose_page", "no colors, fonts or background of your own"]) {
      expect(WIDGET_KIT_PROMPT).toContain(word);
    }
  });

  it("propose_page and show_html say the theme is there and to use it", () => {
    const page = PAGE_TOOL_DEFINITIONS.find((tool) => tool.name === "propose_page")!.description;
    expect(page).toContain("Sagax's theme");
    expect(page).toContain("no hard-coded colors or fonts");
    const app = APP_TOOL_DEFINITIONS.find((tool) => tool.name === "show_html")!.description;
    expect(app).toContain("widget kit");
  });
});
