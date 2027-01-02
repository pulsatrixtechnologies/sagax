// Pointer feedback (#11694): the shared controls answer the pointer as the
// reference does. The classes are the contract; the computed values are
// measured in scripts/testing/shared-controls-motion-ui.e2e.test.ts.
// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it } from "vitest";
import { PrimaryBotBadge } from "@/components/Avatar";
import { CHAT_PILL_HOVER } from "@/components/BotHeaderPill";
import { MODE_ROW_BUTTON } from "@/components/ModeMenu";
import { COMPOSER_PILL } from "@/components/Composer.tsx-parts/ComposerEditor";
import { CopyButton } from "@/components/ChatView.tsx-parts/actions";
import { ComposerAttachments } from "@/components/ComposerAttachments";
import { QueuedComposerMessages } from "@/components/ComposerQueuedMessages";
import { ComposerReplyStrip } from "@/components/ReplyQuote";
import { TurnStopButton } from "@/components/TurnPresence";
import type { Message } from "@/state/store";
import { MENU_ROW, MENU_ROW_ACTIVE, MENU_ROW_DANGER } from "@/components/menu-look";
import { HOVER_ACTION_BUTTON } from "@/components/MessageHoverActions";
import { applyAccessibility, arrowPointerChoice } from "./accessibility-preferences";
import { CIRCLE_BUTTON, CIRCLE_LABEL_BUTTON, SIDEBAR_CIRCLE_BUTTON, SIDEBAR_RAIL_BARE_BUTTON, SMALL_STOP_BUTTON } from "./circle-button";
import { CTA_CIRCLE } from "./voice-cta";

const classes = (value: string) => value.split(/\s+/);

describe("press and hover feedback", () => {
  it.each(Object.entries({
    MODE_ROW_BUTTON, MENU_ROW, MENU_ROW_ACTIVE, MENU_ROW_DANGER, CHAT_PILL_HOVER, HOVER_ACTION_BUTTON, CTA_CIRCLE,
    CIRCLE_LABEL_BUTTON, SIDEBAR_RAIL_BARE_BUTTON, SMALL_STOP_BUTTON,
  }))("%s takes the shared press, with no transition utility to replace it", (_name, value) => {
    expect(classes(value)).toContain("ui-press");
    expect(value).not.toMatch(/(^|\s)transition/);
  });

  const nothing = () => {};
  const quoted = { id: "m1", role: "bot", kind: "text", at: 1, text: "Done", from: { botId: "w", name: "Willow", color: "green" } } as Message;
  it.each(Object.entries({
    "the small Stop": createElement(TurnStopButton, { onStop: nothing }),
    "the copy button": createElement(CopyButton, { text: "Done" }),
    "a queued message": createElement(QueuedComposerMessages, { items: [{ queueId: "q1", text: "Then this" }], onSteer: nothing, onEdit: nothing, onCancel: nothing }),
    "the reply strip": createElement(ComposerReplyStrip, { message: quoted, onClear: nothing }),
    "an attached file": createElement(ComposerAttachments, {
      items: [{ kind: "file", id: "f1", name: "notes.txt", path: "/notes.txt", size: 12 }], notice: null, uploadImage: async () => null,
      onAdd: nothing, onRemove: nothing, onNotice: nothing, onChangeCitation: nothing, onDisplayInChatBox: nothing,
    }),
  }))("the buttons of %s take it too", (_name, element) => {
    const host = document.createElement("div");
    host.innerHTML = renderToStaticMarkup(element);
    const buttons = [...host.querySelectorAll("button")];
    expect(buttons.length).toBeGreaterThan(0);
    for (const button of buttons) {
      expect([...button.classList], button.outerHTML).toContain("ui-press");
      expect(button.className).not.toMatch(/(^|\s)transition/);
    }
  });

  it("round buttons draw a half pixel hairline", () => {
    for (const value of [CIRCLE_BUTTON, SIDEBAR_CIRCLE_BUTTON, CIRCLE_LABEL_BUTTON]) {
      expect(classes(value)).toContain("border-[0.5px]");
      expect(classes(value)).not.toContain("border");
    }
  });

  it("the composer's edge strengthens under the pointer, and focus keeps its own step", () => {
    expect(COMPOSER_PILL).toContain("not-focus-within:hover:border-[var(--composer-hover-edge)]");
    expect(COMPOSER_PILL).toContain(" focus-within:border-[var(--composer-focus-edge)]");
  });

  it("a light skin keeps its resting edge under the pointer, a dark skin's gets stronger", () => {
    const css = readFileSync(join(process.cwd(), "src/styles.css"), "utf8");
    const light = css.match(/\[data-skin="sagax-light"\]\) \{\n  --menu-hairline:[^}]*\}/)?.[0];
    expect(light).toContain("--composer-hover-edge: var(--menu-hairline);");
    expect(css).toContain("--composer-focus-alpha-step: 0.10;");
    expect(css).toContain("--composer-hover-edge: rgb(from var(--menu-hairline) r g b / calc(alpha + var(--composer-focus-alpha-step) / 2));");
  });

  it("the Primary Bot star's ring follows the fill it sits on", () => {
    const html = renderToStaticMarkup(createElement(PrimaryBotBadge, { size: 60, ringClassName: "ring-sidebar" }));
    expect(html).toContain("avatar-cutout ring-sidebar");
    expect(html).toContain("--cutout-width:2.5px");
  });
});

describe("the arrow pointer setting", () => {
  afterEach(() => { localStorage.removeItem(arrowPointerChoice.key); document.documentElement.removeAttribute("data-pointer"); });

  it("is off by default and marks the root only while on", () => {
    const root = document.documentElement;
    applyAccessibility(root);
    expect(root.hasAttribute("data-pointer")).toBe(false);
    arrowPointerChoice.set("on");
    applyAccessibility(root);
    expect(root.getAttribute("data-pointer")).toBe("arrow");
    arrowPointerChoice.set("off");
    applyAccessibility(root);
    expect(root.hasAttribute("data-pointer")).toBe(false);
  });
});
