// @vitest-environment happy-dom
import { createElement } from "react";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { loadLocale, setLocale } from "@/lib/i18n";
import type { Message } from "@/state/store";
import { ComposerReplyStrip } from "./ReplyQuote";

const message = {
  id: "m1", role: "bot", kind: "text", at: 1, text: "The patch window was late",
  from: { botId: "w", name: "Willow", color: "green" },
} as Message;

const paints = { n: 0 };
const onPaint = () => { paints.n += 1; };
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
    message: row, onClear, onPaint, rowState, theme, locale, settingsName,
  });
}

describe("memoized composer reply strip", () => {
  let root: Root;
  let container: HTMLDivElement;

  beforeEach(() => {
    paints.n = 0;
    setLocale("en");
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
  });

  afterEach(() => {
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
    paint({ rowState: "text:goal" });
    expect(container.querySelector("[data-reply-state]")?.getAttribute("data-reply-state")).toBe("text:goal");
  });

  it("updates when the theme changes", () => {
    paint({});
    paint({ theme: "daylight" });
    expect(container.querySelector("[data-reply-theme]")?.getAttribute("data-reply-theme")).toBe("daylight");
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
    paint({ settingsName: "Nia" });
    expect(container.querySelector("[data-reply-settings]")?.getAttribute("data-reply-settings")).toBe("Nia");
  });
});
