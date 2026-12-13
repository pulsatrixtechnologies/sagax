import { createElement, createRef } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { MentionTextarea, onlyInserted } from "./MentionTextarea";

it.each([
  ["", "a", true],
  ["hello", "hello!", true],
  ["hello", "he--llo", true],
  ["hello", "!hello", true],
  ["hello", "hell", false],
  ["hello", "jello", false],
  ["hello", "hexyz", false],
  ["aaa", "aaaa", true],
  ["hello", "", false],
])("knows %j to %j only added text: %s", (before, after, inserted) => {
  expect(onlyInserted(before, after)).toBe(inserted);
});

it.each(["auto", "rtl", "ltr"])("shares the %s direction between the native input and its mirror", (dir) => {
  const html = renderToStaticMarkup(createElement(MentionTextarea, {
    inputRef: createRef<HTMLTextAreaElement>(), dir, readOnly: true,
    value: "مرحبا @Atlas\nEnglish @Atlas\nשלום @Atlas",
    peers: [{ name: "Atlas", color: "blue" }],
  }));
  expect(html).toContain(`<div dir="${dir}" aria-hidden="true" class="mention-editor-mirror`);
  expect(html).toContain(`<textarea dir="${dir}"`);
  expect(html.match(/class="mention-highlight"/g)).toHaveLength(3);
});

// The mirror paints the text over a transparent textarea, so both must take
// their size from one rule, and a phone must get at least 16 px (iOS Safari
// zooms the page when a smaller field takes focus). The sizer is in the same
// rule: it is the box that reserves the field's height, and a drifted line
// box would make the field grow differently from the text it shows.
it("sizes the composer, its mirror and its sizer from one rule, 14 px, 16 px on touch screens", async () => {
  const { readFileSync } = await import("node:fs");
  const css = readFileSync(new URL("../styles.css", import.meta.url), "utf8");
  const composer = readFileSync(new URL("./Composer.tsx-parts/ComposerEditor.tsx", import.meta.url), "utf8");
  expect(css).toMatch(/\.chat-input-text,\s*\.mention-editor-mirror,\s*\.mention-editor-sizer\s*\{\s*font-size: 14px;\s*line-height: 20px;/);
  expect(css).toMatch(/@media \(pointer: coarse\) \{\s*\.chat-input-text,\s*\.mention-editor-mirror,\s*\.mention-editor-sizer\s*\{\s*font-size: 16px;\s*line-height: 24px;/);
  expect(css.match(/\.mention-editor-mirror\s*\{[^}]*\}/)?.[0]).not.toMatch(/font-size|line-height/);
  expect(composer).toMatch(/className="[^"]*\bchat-input-text\b[^"]*"/);
  expect(composer).not.toMatch(/text-\[14px\] leading-5 placeholder/);
});

// Only the hidden native probe can use field-sizing. Applying it to the
// editable field forced layout during insertion. The fluidity browser test
// covers wrapping, the six-line cap, shrinking and scroll sync. [D-20261206-088]
// A line break is the exception, and the reason is written here: once the
// sizer catches up a frame later the browser has pinned the caret to the
// scroll maximum, 7 px below where this composer's previous field parked it
// (padding-bottom plus 1 px), so the scrolled text sat too high. That correction reads
// scrollHeight. It runs only when the draft contains a line break, on the
// frame after the text write, never on the plain-key path.
// The classic bar is the other read, and the reason is written here: Hibou 98
// keeps its native bar, which narrows the textarea, so the mirror's end padding
// follows that width. The read is offsetWidth. A short one-line key (under
// GUTTER_SKIP_UNDER, no line break) clears and does not read the box.
// A 160 px field still overflows at 118 wide characters with no newline, which
// is under the wide-field guess of 120. Leaving the pad at 0 wrapped the
// highlight off the caret. The base gutter and a width change measure the bar
// for any longer draft. A key reads the box once the draft can overflow the
// observed width, or a bar is already padded, and otherwise keeps the
// wide-field guess so an ordinary line does not lay the window out. The mount
// observation is not a change: the layout effect already padded that draft.
it("keeps native sizing on the hidden probe and geometry reads off the plain native path", async () => {
  const { readFileSync } = await import("node:fs");
  const css = readFileSync(new URL("../styles.css", import.meta.url), "utf8");
  const source = readFileSync(new URL("./MentionTextarea.tsx", import.meta.url), "utf8");
  expect(css).toMatch(/\.mention-editor textarea\.mention-editor-sizer\s*\{[^}]*field-sizing:\s*content/);
  expect(css).toMatch(/\.mention-editor textarea\s*\{[^}]*max-height:\s*calc\(6lh/);
  expect(css).not.toMatch(/\.mention-editor textarea\s*\{[^}]*field-sizing:/);
  // A per-component scrollbar width hid Hibou 98's classic bar. The overlay
  // rule and that skin's own rule own the bar. The mirror padding follows it.
  const fieldRule = css.match(/\.mention-editor textarea\s*\{[^}]*\}/)?.[0] ?? "";
  expect(fieldRule).not.toMatch(/scrollbar-width/);
  expect(css).toMatch(/padding-inline-end:\s*calc\(4px \+ var\(--mention-bar-end, 0px\)\)/);
  expect(source).toContain("observer.observe(sizer");
  expect(source).toContain("mention-editor-sizer");
  const plainStart = source.indexOf("sizer.value = text;");
  expect(plainStart).toBeGreaterThan(0);
  const plain = source.slice(plainStart, source.indexOf("draftMayScroll", plainStart));
  expect(plain).not.toContain("scrollHeight");
  expect(plain).not.toContain("offsetWidth");
  expect(plain).not.toContain("clientWidth");
  expect(source).toContain("scrollHeight");
  expect(source).toContain("offsetWidth");
  expect(source).toContain("text.includes(\"\\n\")");
  expect(source).toContain("GUTTER_READ_AT");
  expect(source).toContain("GUTTER_SKIP_UNDER");
  expect(source).toContain("NARROW_FIELD_PX");
  expect(source).toContain("clearMirrorGutter");
  expect(source).toContain("ResizeObserver");
});
