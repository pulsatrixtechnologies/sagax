// The sidebar head on Pulsatrix Light (owner, 2026-10-08): its round search and
// New buttons are painted from the rail's own tokens, so they read on the
// navy rail the way the chat header's circles do, and its brand row is the
// chat header's height, so both rows of 36px circles share one centre line.
// These read the sources: the classes are the contract, and a light-mode
// regression here is a token or a height, never runtime state.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { CIRCLE_BUTTON, SIDEBAR_CIRCLE_BUTTON } from "@/lib/circle-button";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const sidebar = read("./Sidebar.tsx");
// Chat header chrome moved into ChatView.tsx-parts; scan both sources.
const chatView = [read("./ChatView.tsx"), read("./ChatView.tsx-parts/ChatViewHeader.tsx"), read("./ChatView.tsx-parts/ChatViewShell.tsx"), read("./ChatHeaderBar.tsx")].join("\n");
const styles = read("../styles.css");
const classes = (value: string) => value.split(/\s+/).filter(Boolean);
/** Tailwind spacing scale: `h-14` is 3.5rem, 56px. */
const px = (token: string) => {
  const arbitrary = token.match(/\[(\d+)px\]$/);
  if (arbitrary) return Number(arbitrary[1]);
  const scale = token.match(/-(\d+(?:\.\d+)?)$/);
  if (!scale) throw new Error(`no size in ${token}`);
  return Number(scale[1]) * 4;
};

describe("sidebar head buttons", () => {
  it("paint from the rail's tokens, not the content frame's", () => {
    const list = classes(SIDEBAR_CIRCLE_BUTTON);
    for (const token of ["bg-sidebar-circle", "hover:bg-sidebar-circle-hover", "border-sidebar-circle-ring", "text-sidebar-circle-glyph"]) {
      expect(list).toContain(token);
    }
    for (const frameToken of ["bg-circle", "hover:bg-circle-hover", "border-circle-ring", "text-circle-glyph", "text-ink", "text-ink-secondary", "hover:text-ink"]) {
      expect(list).not.toContain(frameToken);
    }
  });

  it("keep the chat header's circle geometry", () => {
    const geometry = (value: string) => classes(value).filter((token) => /^(flex|size-|shrink-|items-|justify-|rounded-|border)$|^(size|rounded)-/.test(token) && !token.startsWith("border-"));
    expect(geometry(SIDEBAR_CIRCLE_BUTTON)).toEqual(geometry(CIRCLE_BUTTON));
    expect(classes(SIDEBAR_CIRCLE_BUTTON)).toContain("size-9");
  });

  it("are what the head's search and New buttons wear; the rail foot is bare New only", () => {
    expect(sidebar).toMatch(/const SIDEBAR_HEAD_BUTTON = cn\(\s*SIDEBAR_CIRCLE_BUTTON,/);
    // search and New, drawn in the head at full width (the bot panel toggle is at the chat header's right end)
    const buttons = sidebar.slice(sidebar.indexOf("const searchButton ="), sidebar.indexOf("const headButtons ="));
    // search, New, and Collapse sidebar (#5017) wear the same round control on the wide head
    expect(buttons.match(/\bSIDEBAR_HEAD_BUTTON\b/g)).toHaveLength(3);
    expect(buttons).not.toContain("data-sidebar-bot-panel");
    // M-20261130-140: rail foot keeps only bare New (no search, no disc)
    expect(sidebar).toMatch(/\.filter\(\(id\) => id === "new"\)/);
    expect(sidebar).toContain("SIDEBAR_RAIL_BARE_HEAD_BUTTON");
    expect(buttons).not.toMatch(/CIRCLE_BUTTON\b(?!_)/);
    const head = sidebar.slice(sidebar.indexOf("<div data-sidebar-head"), sidebar.indexOf("{/* Bot list."));
    expect(head.match(/\{headButtons\}/g)).toHaveLength(1);
    expect(sidebar.slice(sidebar.indexOf("<SidebarRailFoot ")).split("\n")[0]).toContain("controls={railButtons}");
  });

  it("have rail tokens that equal the frame's on every skin but Pulsatrix Light, Pulsatrix and Midnight", () => {
    const theme = styles.slice(styles.indexOf("@theme inline {"));
    expect(theme).toContain("--color-sidebar-elevated: color-mix(in srgb, var(--color-sidebar-ink) 3%, var(--color-sidebar));");
    expect(theme).toContain("--color-elevated: color-mix(in srgb, var(--color-ink) 3%, var(--color-panel));");
    expect(theme).toContain("--color-sidebar-elevated-hover: color-mix(in srgb, #777777 20%, var(--color-sidebar-elevated));");
    expect(theme).toContain("--color-sidebar-hairline-weak: color-mix(in srgb, var(--color-sidebar-ink) 10%, transparent);");
    // the round controls on the rail (#4163): the frame's fill unless the
    // skin gives the rail its own, the ring and glyph from the rail's ink
    expect(theme).toContain("--color-sidebar-circle: var(--sidebar-circle-fill, var(--circle-fill, var(--color-raised)));");
    expect(theme).toContain("--color-sidebar-circle-ring: var(--sidebar-circle-ring, var(--circle-ring, color-mix(in srgb, var(--color-sidebar-ink) 6%, transparent)));");
    expect(theme).toContain("--color-sidebar-circle-glyph: var(--sidebar-circle-glyph, var(--circle-glyph, color-mix(in srgb, var(--color-sidebar-ink) 90%, transparent)));");
    for (const block of styles.matchAll(/\[data-skin="([\w-]+)"\] \{([\s\S]*?)\n\}/g)) {
      const [, skin, body] = block;
      const token = (name: string) => body!.match(new RegExp(`--color-${name}:\\s*([^;]+);`))?.[1];
      // Midnight is the reference design's Sand Dark (#491): its rail is darker than the pane.
      // Pulsatrix dark took the same neutral ramp in the premium finish (rail #0e0e0e, pane #161616).
      // Sagax: the rail is a half step under the page, day and night.
      if (skin.startsWith("sagax-") || skin === "pulsatrix-light" || skin === "pulsatrix" || skin === "midnight") {
        expect(token("sidebar")).not.toBe(token("panel"));
        continue;
      }
      expect(token("sidebar"), skin).toBe(token("panel"));
      expect(token("sidebar-ink"), skin).toBe(token("ink"));
    }
  });

  it("leave the rows' hover actions on rail tokens too", () => {
    // the row's unread count sits there too, in the unread color: not an action
    const actions = (sidebar.match(/className="pointer-events-none absolute right-[^"]*"/g) ?? []).filter((action) => !action.includes("tabular-nums"));
    expect(actions.length).toBeGreaterThanOrEqual(2);
    for (const action of actions) {
      expect(action).toContain("text-sidebar-ink-secondary");
      expect(action).not.toMatch(/\btext-ink-secondary|hover:bg-raised\b|hover:text-ink\b/);
    }
  });
});

describe("sidebar head row height", () => {
  it("matches the chat header's height, so the two rows share a centre line", () => {
    const header = chatView.match(/"@container\/chathead ([^"]+)"/)?.[1];
    expect(header).toBeDefined();
    const headerClasses = classes(header!);
    const minHeight = px(headerClasses.find((token) => token.startsWith("min-h-"))!);
    const padY = px(headerClasses.find((token) => token.startsWith("py-"))!);
    const circle = px(classes(CIRCLE_BUTTON).find((token) => token.startsWith("size-"))!);
    const headerHeight = Math.max(minHeight, padY * 2 + circle);
    expect(headerHeight).toBe(56);

    const row = sidebar.match(/export const SIDEBAR_HEAD_ROW = "([^"]+)"/)?.[1];
    expect(row).toBeDefined();
    const rowClasses = classes(row!);
    expect(rowClasses).toContain("items-center");
    expect(px(rowClasses.find((token) => token.startsWith("h-"))!)).toBe(headerHeight);
    // no extra margin above the row on any platform: the chat header has none
    expect(sidebar).toContain("<div className={titleBarHead ? SIDEBAR_TITLE_ROW : SIDEBAR_HEAD_ROW}");
    expect(sidebar).not.toMatch(/h-11 items-center justify-between/);
  });

  it("keeps the normal button inset above the taller call row on both sides of the frame", () => {
    // M-20261211-025: the absolute center contributes no height. Reserving
    // only the row itself puts its outline flush against the window.
    const row = read("./voice-mode/CallBarRow.tsx").match(/h-\[\d+px\]/)![0];
    const pad = chatView.match(/@container\/chathead [^"]*?\b(py-[\d.]+)/)![1]!;
    const callPad = styles.match(/--call-header-pad: calc\(([\d.]+) \* var\(--spacing\)\);/);
    expect(Number(callPad?.[1]) * 4).toBe(px(pad));
    const header = "[data-chat-header-bar]:has([data-voice-pill])";
    const buttons = '.app-shell-row:has([data-call-bar-place="header"]) [data-sidebar-head] > [data-sidebar-head-row]:has(button)';
    expect(styles).toContain(`${header},\n${buttons} {\n  min-height: calc(${px(row)}px + 2 * var(--call-header-pad));`);
    const detached = styles.split(`.bot-chat-window ${header} {`)[1]?.split("}")[0];
    expect(detached).toContain("padding-block: var(--call-header-pad)");
  });

  it("with the logo on, sits under the same 36px macOS inset strip the chat column draws", () => {
    const head = sidebar.slice(sidebar.indexOf("<div data-sidebar-head"), sidebar.indexOf("{/* Bot list."));
    expect(head).toMatch(/\(macInset \|\| browser\) && \(density === "icons" \|\| showLogo\) && \(\s*<div className=\{cn\("flex h-9 items-center"/);
    expect(chatView).toContain('{(macInset || browser) && <div className="content-topbar-strip" />}');
    // the chat strip is 36px when the sidebar logo is on, and on Pulsatrix Light (#5379)
    expect(styles).toMatch(/\.app-shell-row:has\(\[data-sidebar-logo\]\) \.content-topbar-strip,\s*\[data-skin="pulsatrix-light"\] \.content-topbar-strip \{[^}]*height: 36px;/);
    expect(sidebar).toContain('data-sidebar-logo={showLogo ? "" : undefined}');
    expect(styles).toMatch(/\[data-skin="pulsatrix-light"\] \[data-sidebar-title-row\] \{[^}]*margin-top: 36px;/);
  });

  // Owner, 2026-11-25 (#5379), measured with a ruler: the head's circles sat
  // 6px under the window's top edge (a 48px row) while every other round
  // control of the top row sat 10px under it. The title bar's row is now the
  // frame's shared header height, so the distance is one number everywhere.
  it("with no logo, puts search and New in the title bar's row, as far from the top edge as every other round control of the top row", () => {
    expect(sidebar).toContain("const titleBarHead = (macInset || browser) && !showLogo;");
    const row = sidebar.match(/export const SIDEBAR_TITLE_ROW = "([^"]+)"/)?.[1];
    expect(row).toBeDefined();
    const rowClasses = classes(row!);
    expect(rowClasses).toContain("items-center");
    expect(rowClasses).toContain("pr-4");
    // the row's height is the shared token, never a number of its own
    expect(rowClasses).toContain("h-(--app-topbar-height)");
    expect(rowClasses.filter((token) => /^(h|min-h|max-h|py|pt|pb|mt|mb|my)-/.test(token))).toEqual(["h-(--app-topbar-height)"]);
    const topbar = Number.parseInt(styles.match(/--app-topbar-height:\s*(\d+)px;/)![1]!, 10);
    const circle = px(classes(CIRCLE_BUTTON).find((token) => token.startsWith("size-"))!);
    expect(px(classes(SIDEBAR_CIRCLE_BUTTON).find((token) => token.startsWith("size-"))!)).toBe(circle);

    // the distance from the top edge to each row's circles
    const sidebarTitleTop = (topbar - circle) / 2;
    const headRow = classes(sidebar.match(/export const SIDEBAR_HEAD_ROW = "([^"]+)"/)![1]!);
    const sidebarHeadTop = (px(headRow.find((token) => token.startsWith("h-"))!) - circle) / 2;
    const header = classes(chatView.match(/"@container\/chathead ([^"]+)"/)![1]!);
    const padY = px(header.find((token) => token.startsWith("py-"))!);
    const chatHeaderTop = (Math.max(px(header.find((token) => token.startsWith("min-h-"))!), padY * 2 + circle) - circle) / 2;
    // a docked panel's header and a page's header are `.content-topbar`: min-height the same token, centred
    expect(styles).toMatch(/\n\.content-topbar \{[^}]*min-height: var\(--app-topbar-height\);/);
    const tops = { sidebarTitleTop, sidebarHeadTop, chatHeaderTop, contentTopbarTop: (topbar - circle) / 2 };
    expect(tops).toEqual({ sidebarTitleTop: 10, sidebarHeadTop: 10, chatHeaderTop: 10, contentTopbarTop: 10 });
  });
});
