// @vitest-environment happy-dom
import { createElement } from "react";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { loadLocale, setLocale } from "@/lib/i18n";
import * as replies from "@/lib/replies";
import type { Message } from "@/state/store";
import { ComposerReplyStrip } from "./ReplyQuote";

const message = {
  id: "m1", role: "bot", kind: "text", at: 1, text: "The patch window was late",
  from: { botId: "w", name: "Willow", color: "green" },
} as Message;

// The strip used to count paints with an onPaint hook and to print its
// props as data-reply-* attributes. One of those attributes carried the
// profile name, on the shipped page. A paint is now the excerpt read the
// strip already does: a skipped memo does not call it, and the page has
// neither the hook nor the attributes.
const paints = { n: 0 };
const onClear = () => {};

function Host({
  row,
  rowState,
  theme,
  locale,
  settingsName,
  burst,
}: {
  row: Message;
  rowState: string;
  theme: string;
  locale: string;
  settingsName: string;
  burst: number;
}) {
  void burst;
  return createElement(ComposerReplyStrip, {
    message: row, onClear, rowState, theme, locale, settingsName,
  });
}

describe("memoized composer reply strip", () => {
  let root: Root;
  let container: HTMLDivElement;

  beforeEach(() => {
    paints.n = 0;
    const read = replies.replySnippet;
    vi.spyOn(replies, "replySnippet").mockImplementation((text, limit) => {
      paints.n += 1;
      return read(text, limit);
    });
    setLocale("en");
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    flushSync(() => root.unmount());
    container.remove();
    setLocale("en");
    document.documentElement.removeAttribute("data-skin");
  });

  function paint(props: {
    row?: Message;
    rowState?: string;
    theme?: string;
    locale?: string;
    settingsName?: string;
    burst?: number;
  }) {
    flushSync(() => root.render(createElement(Host, {
      row: props.row ?? message,
      rowState: props.rowState ?? "text:",
      theme: props.theme ?? "midnight",
      locale: props.locale ?? "en",
      settingsName: props.settingsName ?? "Ada",
      burst: props.burst ?? 0,
    })));
  }

  it("skips a render when nothing of its own changed", () => {
    paint({});
    const mounted = paints.n;
    paint({ burst: 1 });
    expect(paints.n).toBe(mounted);
  });

  it("updates when its message changes", () => {
    paint({});
    const next = { ...message, id: "m2", text: "Two sites were late" };
    paint({ row: next });
    expect(container.textContent).toContain("Two sites were late");
  });

  it("updates when its state changes", () => {
    paint({});
    const mounted = paints.n;
    paint({ rowState: "text:goal" });
    // The row's state still draws the strip. It is not printed on the element.
    expect(paints.n).toBeGreaterThan(mounted);
    expect(container.querySelector("[data-reply-state]")).toBeNull();
  });

  it("updates when the theme changes", () => {
    paint({});
    const mounted = paints.n;
    paint({ theme: "daylight" });
    expect(paints.n).toBeGreaterThan(mounted);
    expect(container.querySelector("[data-reply-theme]")).toBeNull();
  });

  it("updates when the language changes", async () => {
    paint({});
    expect(container.querySelector("[role=group]")?.getAttribute("aria-label")).toBe("Replying to Willow");
    await loadLocale("fr");
    setLocale("fr");
    paint({ locale: "fr" });
    expect(container.querySelector("[role=group]")?.getAttribute("aria-label")).toBe("En réponse à Willow");
  });

  it("updates when the person's settings change", () => {
    paint({});
    const mounted = paints.n;
    paint({ settingsName: "Nia" });
    // The name still draws the strip, and it is not an attribute on the page.
    expect(paints.n).toBeGreaterThan(mounted);
    expect(container.querySelector("[data-reply-settings]")).toBeNull();
    expect(container.textContent).not.toContain("Nia");
  });
});
