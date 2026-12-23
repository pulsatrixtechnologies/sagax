// A task in a list is a paragraph: its words, bold and links wrap together.
// The reply the person reads wraps every word in its own element (read aloud),
// so a task laid out as a flex row drew each word as its own column (#10152).
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import { ChatMarkdown } from "./ChatMarkdown";
import { ReadAloudMarkdown } from "./read-aloud-markdown";
import { StoreProvider } from "@/state/store";
import { ThreadRefsContext } from "./ThreadRefs";

vi.mock("@/state/store", async (importOriginal) => {
  const mod = await importOriginal<typeof import("@/state/store")>();
  return { ...mod, api: vi.fn() };
});

const render = (text: string) =>
  renderToStaticMarkup(
    createElement(
      StoreProvider,
      null,
      createElement(
        ThreadRefsContext.Provider,
        { value: { threads: [], currentBotId: undefined } },
        createElement(ReadAloudMarkdown.Provider, { value: true }, createElement(ChatMarkdown, { text })),
      ),
    ),
  );

const classesOf = (html: string, tag: RegExp) => [...html.matchAll(tag)].map((match) => match[1]!.split(" "));
const FLOW_BREAKERS = /^(?:\[&(?:amp;)?&gt;p\]:inline|(?:inline-)?(?:flex|grid))$/;

describe("ChatMarkdown task list", () => {
  it.each([
    ["a tight list", "- [ ] Draft the **announcement** for [acme](https://example.com) today\n- [x] Done"],
    ["a list with paragraphs", "- [ ] Draft the **announcement**\n\n  A second paragraph.\n\n- [x] Done"],
    ["a numbered list", "1. [ ] Draft the **announcement** today\n2. [x] Done"],
    ["a nested list", "- [ ] Draft\n  - [x] Ask Ada about the launch"],
  ])("lets the text of %s flow and wrap", (_name, markdown) => {
    const html = render(markdown);
    const items = classesOf(html, /<li class="([^"]*)"/g);
    expect(items.length).toBeGreaterThan(1);
    for (const classes of items) {
      expect(classes.filter((name) => FLOW_BREAKERS.test(name))).toEqual([]);
      // the box hangs in the item's own margin, out of the text's flow
      expect(classes).toContain("relative");
      expect(classes).toContain("ps-[23px]");
    }
    const boxes = classesOf(html, /role="checkbox"[^>]*class="([^"]*)"/g);
    expect(boxes).toHaveLength(items.length);
    for (const classes of boxes) expect(classes).toEqual(expect.arrayContaining(["absolute", "start-0"]));
  });

  // A blank line puts the box inside the item's paragraph. That paragraph
  // takes its own direction, so the box and the item's margin only agree
  // when the item itself takes the direction of its own text.
  it.each([
    [
      "left to right, then right to left",
      "- [ ] Review the release notes before sending them today\n\n- [ ] לבדוק את ההערות לפני השליחה היום בבקשה",
      ["ltr", "rtl"],
    ],
    [
      "right to left, then left to right",
      "- [ ] לבדוק את ההערות לפני השליחה היום בבקשה\n\n- [ ] Review the release notes before sending them today",
      ["rtl", "ltr"],
    ],
  ])("gives each task the direction of its own text (%s)", (_name, markdown, expected) => {
    const html = render(markdown);
    const items = [...html.matchAll(/<li\b([^>]*)>/g)].map((match) => match[1]!);
    expect(items).toHaveLength(expected.length);
    const dirOf = (attrs: string) => /(?:^|\s)dir="(ltr|rtl)"/.exec(attrs)?.[1];
    expect(items.map(dirOf)).toEqual(expected);
    for (const attrs of items) {
      const classes = /class="([^"]*)"/.exec(attrs)?.[1]?.split(" ") ?? [];
      expect(classes.filter((name) => FLOW_BREAKERS.test(name))).toEqual([]);
      expect(classes).toEqual(expect.arrayContaining(["relative", "ps-[23px]"]));
    }
  });
});
