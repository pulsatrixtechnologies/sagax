// @vitest-environment happy-dom
// #9989: at a narrow width the Claude layout's crumb drew the bot's name
// over the controls: the name span never gave way (shrink-0), so a long
// name overflowed the crumb's box. The name now truncates like the thread
// title beside it; happy-dom has no layout, so this holds the classes.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it } from "vitest";
import { setLocale } from "@/lib/i18n";
import type { Bot } from "@/state/store";

const { BreadcrumbTitle } = await import("./BreadcrumbTitle");

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const bot = {
  id: "nova", threadId: "nova-main", name: "Atlas Montgomery-Beauregard", title: "", description: "",
  notifications: true, color: "violet", unread: false, messages: [],
  modelSelection: { instanceId: "gallery", model: "m" },
  tasks: [{ threadId: "nova-main", title: "Weekly ticket follow-up", createdAt: 0, updatedAt: 0 }],
} as unknown as Bot;

let root: Root | null = null;
let host: HTMLDivElement | null = null;

afterEach(() => {
  act(() => { root?.unmount(); });
  root = null;
  host?.remove();
  host = null;
});

describe("the crumb's name gives way at narrow widths (#9989)", () => {
  it("truncates the bot's name inside the crumb's box", () => {
    setLocale("en");
    host ??= document.body.appendChild(document.createElement("div"));
    root ??= createRoot(host);
    act(() => { root!.render(createElement(BreadcrumbTitle, { bot, config: null })); });
    const name = [...host!.querySelectorAll<HTMLElement>("[data-chat-breadcrumb] > span")].find((span) => span.textContent === bot.name);
    expect(name).toBeTruthy();
    expect(name!.classList.contains("min-w-0")).toBe(true);
    expect(name!.classList.contains("truncate")).toBe(true);
  });
});