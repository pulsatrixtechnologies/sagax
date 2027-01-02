import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { setLocale } from "@/lib/i18n";
import type { Message } from "@/state/store";
import { ComposerReplyStrip, ReplyQuote } from "./ReplyQuote";

setLocale("en");
const target = { id: "m1", role: "bot", kind: "text", at: 1, text: "The user answered your questions.\nSecond line", from: { botId: "w", name: "Willow", color: "green" } } as Message;

describe("composer reply strip", () => {
  const html = renderToStaticMarkup(createElement(ComposerReplyStrip, { message: target, onClear: () => {} }));

  it("is one soft strip: arrow, one-line excerpt, x", () => {
    expect(html).toContain("rounded-2xl");
    expect(html).toContain("bg-ink/[0.06]");
    expect(html).not.toMatch(/border-s|border-accent/);
    expect(html).toContain("truncate");
    expect(html).toContain("The user answered your questions.");
    expect(html).toContain('aria-label="Cancel reply"');
  });

  it("names who it answers for screen readers, not as a second visible line", () => {
    expect(html).toMatch(/role="group" aria-label="Replying to Willow"/);
    expect(html).toContain('<span class="sr-only">Replying to Willow: </span>');
    // Test attributes used to ride on this element, and one carried the profile name.
    expect(html).not.toContain("data-reply-");
  });

  it("mirrors the arrow and keeps the excerpt's own direction in RTL", () => {
    expect(html).toContain("rtl:-scale-x-100");
    expect(html).toContain('dir="auto"');
  });
});

describe("reply quote in a sent message", () => {
  it.each(["A".repeat(100), "Demo ".repeat(19) + "Agent"])("leaves room for the excerpt with a long author (%s)", (name) => {
    const message = { ...target, from: { ...target.from!, name } };
    const html = renderToStaticMarkup(createElement(ReplyQuote, { message, compact: true, onJump: () => {} }));
    expect(html).toContain(`Replying to ${name}:`);
    expect(html).toContain('class="min-w-0 truncate font-medium text-ink"');
    expect(html).toMatch(/class="min-w-0 max-w-max flex-\[1_0_5ch\] truncate">The user answered your questions\./);
  });

  it("caps the reserved excerpt space at the width of a short reply", () => {
    const html = renderToStaticMarkup(createElement(ReplyQuote, { message: { ...target, text: "OK." }, compact: true }));
    expect(html).toMatch(/min-w-0 max-w-max flex-\[1_0_5ch\] truncate">OK\./);
  });

  it("uses the same strip family, without the accent border", () => {
    const html = renderToStaticMarkup(createElement(ReplyQuote, { message: target, compact: true, onJump: () => {} }));
    expect(html).toContain("rounded-2xl");
    expect(html).toContain("bg-ink/[0.06]");
    expect(html).not.toMatch(/border-s|border-accent/);
    expect(html).toContain(">Willow<");
  });
});
