import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { CHAT_EDGE_FADE_PX, ChatEdgeFade } from "./ChatEdgeFade";
import { ChatHeaderBar } from "./ChatHeaderBar";

// the owner 2026-11-06: the transcript fades out under the header pill and above the
// composer in every chat (bot, group, person), on the chat's own ground.
describe("ChatEdgeFade", () => {
  it("hides what has scrolled under the header and fades only past the band (#5137)", () => {
    const html = renderToStaticMarkup(createElement(ChatEdgeFade, { edge: "top" }));
    expect(html).toContain('data-chat-edge-fade="top"');
    expect(html).toContain("pointer-events-none");
    expect(html).toContain("top-0");
    expect(html).toContain("-z-10");
    // Solid through the header, then a short fade. A half-transparent veil
    // left buttons looking clickable while the header took the click.
    expect(html).toContain(`var(--color-app) calc(100% - ${CHAT_EDGE_FADE_PX.top}px), transparent`);
    expect(html).not.toContain("55%");
    expect(CHAT_EDGE_FADE_PX.top).toBeGreaterThanOrEqual(16);
    expect(CHAT_EDGE_FADE_PX.top).toBeLessThanOrEqual(32);
  });

  it("fills behind the composer dock and fades out above it", () => {
    const html = renderToStaticMarkup(createElement(ChatEdgeFade, { edge: "bottom" }));
    expect(html).toContain('data-chat-edge-fade="bottom"');
    expect(html).toContain("pointer-events-none");
    expect(html).toContain("-z-10");
    expect(html).toContain("var(--color-app)");
  });

  it("is wired into the bot chat, the group chat and both composer docks", () => {
    // The header floats over the transcript (the reference app): no ground of its
    // own, in the bot chat and the group chat alike (the owner 2026-11-06).
    const header = (src: string) => /"@container\/chathead[^"]*"/.exec(src)?.[0] ?? "";
    const read = (p: string) => readFileSync(new URL(p, import.meta.url), "utf8");
    // One shared bar (ChatHeaderBar) carries the top fade for every chat view.
    expect(read("./ChatHeaderBar.tsx")).toContain('<ChatEdgeFade edge="top" />');
    expect(read("./ChatHeaderBar.tsx")).toContain('<ChatEdgeFade edge="bottom" />');
    expect(read("./ChatView.tsx-parts/ChatViewHeader.tsx")).toContain("<ChatHeaderBar");
    expect(read("./GroupView.tsx")).toContain("<ChatHeaderBar");
    expect(read("./ChatView.tsx-parts/ChatViewShell.tsx")).toContain('<ChatEdgeFade edge="bottom" />');
    expect(read("./GroupView.tsx-parts/GroupRoomTranscriptPane.tsx")).toContain('<ChatEdgeFade edge="bottom" />');
    const cls = header(read("./ChatHeaderBar.tsx"));
    expect(cls).toContain("absolute");
    expect(cls).not.toMatch(/\bbg-/);
    expect(read("./GroupView.tsx-parts/GroupRoomTranscriptPane.tsx")).toContain('"pt-14"');
  });

  // #5359: a notice under the floating header was half hidden by the top fade.
  it("keeps the banner stack below the top fade (#5359)", () => {
    const banners = readFileSync(new URL("./ChatView.tsx-parts/ChatViewBanners.tsx", import.meta.url), "utf8");
    expect(banners).toContain("CHAT_EDGE_FADE_PX");
    expect(banners).toContain("BANNERS_TOP_PAD");
    expect(banners).toMatch(/52 \+ CHAT_EDGE_FADE_PX\.top/);
    expect(banners).not.toContain("pt-[52px]");
    // the room's stack starts at the same place
    const room = readFileSync(new URL("./GroupView.tsx", import.meta.url), "utf8");
    expect(room).toContain('!pane && "pt-(--banners-top-pad)"');
    expect(room).toContain('"--banners-top-pad": `${BANNERS_TOP_PAD}px`');
  });

  it("stays off the chat and page headers in Pulsatrix Light (#3039)", () => {
    // There the header is a band with its own ground, not a pill floating over
    // the transcript: the fade would smear the light chat ground over it.
    const css = readFileSync(new URL("../styles.css", import.meta.url), "utf8");
    expect(css).toMatch(/\[data-skin="pulsatrix-light"\] :is\(\.content-topbar, \[data-page-header\]\) > \[data-chat-edge-fade="top"\] \{\s*display: none;/);
    // The phone drawer button over that band takes the band's ink, through
    // the circle tokens of its own disc (#10001).
    expect(css).toMatch(/\[data-skin="pulsatrix-light"\] \.app-shell-row\[data-shell-topbar\]:not\(\[data-shell-cover\]\) > \[data-drawer-button\] \{[^}]*--circle-glyph: var\(--sidebar-circle-glyph\);/);
  });

  it("puts the bot conversation title at the left of the bar, on the chat ground (#4536)", () => {
    const html = renderToStaticMarkup(createElement(ChatHeaderBar, { align: "start", center: "Ada" }, "controls"));
    expect(html).toContain('data-chat-header-align="start"');
    expect(html).toContain("bg-app");
    expect(html).toContain("mr-auto");
    const center = /data-chat-header-align="start" class="([^"]*)"/.exec(html)?.[1] ?? "";
    expect(center).not.toContain("inset-0");
    expect(center).not.toContain("m-auto");
    const centered = renderToStaticMarkup(createElement(ChatHeaderBar, { center: "Ada" }));
    expect(centered).toContain("inset-0");
    expect(centered).toContain("m-auto");
  });
});
