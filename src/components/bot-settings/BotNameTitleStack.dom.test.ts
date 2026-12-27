// @vitest-environment happy-dom
// M-20261204-025 (#6318) replaces the 2026-11-06 rule: the title goes BESIDE the name,
// "Name · Title" on one line, also when the name was stored with the
// title glued on (the reference app stores "Heron · Chief of Staff" as the name).
// And the profile banner never uses light-dark(): the build rewrites it
// into variables the skins never define, so the banner went transparent.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";

import { BotNameTitleStack } from "./BotNameTitleStack";
import { splitBotNameTitle } from "./bot-name-title";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const here = dirname(fileURLToPath(import.meta.url));
let root: Root | undefined;
let host: HTMLElement | undefined;

afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = undefined;
});

function render(name: string, title?: string) {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  act(() => root!.render(createElement(BotNameTitleStack, { name, title })));
  const stack = host.querySelector("[data-bot-name-title]")!;
  const titleLine = stack.querySelector("[data-bot-title-line]");
  const nameText = (stack.querySelector("#bot-settings-title")?.textContent ?? "").trim();
  return { stack, nameText, titleText: titleLine?.textContent?.trim() ?? "" };
}

describe("bot name and title, stacked (#2394)", () => {
  it("shows the title beside the name on one line, Name · Title (M-20261204-025)", () => {
    const { nameText, titleText } = render("Osprey", "Chief of Staff");
    expect(nameText).toBe("Osprey");
    expect(titleText).toBe("Chief of Staff");
  });

  it("reads Name · Title on one row, also for a name stored with its title glued on", () => {
    const { stack, titleText } = render("Heron · Chief of Staff");
    expect(titleText).toBe("Chief of Staff");
    expect(stack.querySelectorAll("[data-bot-name-row]").length).toBe(1);
    expect(stack.textContent).toMatch(/^Heron\s*·\s*Chief of Staff$/);
  });

  it("a bot without a title shows its name alone, no separator", () => {
    const { stack } = render("Osprey");
    expect(stack.textContent?.trim()).toBe("Osprey");
    expect(stack.querySelector("[data-bot-name-separator]")).toBeNull();
    expect(stack.querySelector("[data-bot-title-line]")).toBeNull();
  });

  it("when the two do not fit, the dot goes, the title goes under and the name may wrap (#10218)", () => {
    vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(420);
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(300);
    const { stack, titleText } = render("Ada Example Bookkeeping", "Monthly reports coordinator");
    vi.restoreAllMocks();
    expect(stack.querySelector("[data-bot-name-separator]")).toBeNull();
    expect(stack.querySelector("[data-bot-title-line]")!.className).toContain("basis-full");
    expect(stack.querySelector("[data-bot-name-row]")!.hasAttribute("data-stacked")).toBe(true);
    expect(titleText).toBe("Monthly reports coordinator");
    // the hidden copy adds no text of its own
    expect(stack.textContent).toBe("Ada Example BookkeepingMonthly reports coordinator");
  });

  it("when they fit, one line with its dot", () => {
    vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(200);
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(300);
    const { stack } = render("Osprey", "Research");
    vi.restoreAllMocks();
    expect(stack.querySelector("[data-bot-name-separator]")).not.toBeNull();
    expect(stack.querySelector("[data-bot-name-row]")!.hasAttribute("data-stacked")).toBe(false);
  });

  it("a set title wins over the glued one", () => {
    expect(splitBotNameTitle("Heron · Chief of Staff", "Coordinator")).toEqual({ name: "Heron", title: "Coordinator", merged: true });
    expect(splitBotNameTitle("Scout", "Research")).toEqual({ name: "Scout", title: "Research", merged: false });
  });

  it("no surface hand-joins {name} · {title} (the separator is its own element)", () => {
    const sources = [
      readFileSync(join(here, "BotNameTitleStack.tsx"), "utf8"),
      readFileSync(join(here, "..", "bot-profile", "BotProfilePage.tsx-parts", "BotProfileHeader.tsx"), "utf8"),
    ];
    for (const source of sources) expect(source).not.toMatch(/\{\s*(?:bot\.)?name\s*\}\s*·\s*\{\s*(?:bot\.)?title/);
  });

  it("the profile banner CSS never uses light-dark()", () => {
    const css = readFileSync(join(here, "..", "..", "styles.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
    expect(css).not.toMatch(/light-dark\(/);
  });
});
