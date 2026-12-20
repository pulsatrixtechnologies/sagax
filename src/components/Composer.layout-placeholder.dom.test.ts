// @vitest-environment happy-dom
// Interface layouts, lot D4a (M-20261217-036, #8348): the empty box says the words
// of the layout the person wears in a 1:1 conversation ("Message" under the
// duet layout, as Claude Duet's pill says it); without words of its own a
// layout keeps "Message {bot} · {role}".
import { createElement } from "react";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Bot } from "@/state/store";
import { setLocale } from "@/lib/i18n";
import { interfaceLayoutChoice } from "@/lib/interface-layout";

vi.mock("@/state/store", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/state/store")>();
  return { ...original, useStore: () => ({
    state: { ...original.initialState, bots: [bot], instances: [{ instanceId: "fake", driverKind: "claude", displayName: "Fake", capabilities: { queueing: true } }] },
    dispatch: vi.fn(),
  }) };
});
vi.mock("@/lib/analytics", () => ({ track: vi.fn() }));
vi.mock("@/lib/use-owner-or-admin", () => ({ useOwnerOrAdmin: () => false }));
vi.mock("./CallView", () => ({ CallButton: () => null }));
vi.mock("./ModelPicker", () => ({ ModelPicker: () => null }));

import { Composer } from "./Composer";

const bot: Bot = {
  id: "nova", threadId: "t-nova", name: "Nova", title: "Chief of staff", description: "",
  color: "green", notifications: false, unread: false, messages: [],
  modelSelection: { instanceId: "fake", model: "fake" },
};

let root: Root;
let container: HTMLDivElement;
const placeholder = () => container.querySelector("textarea")!.getAttribute("placeholder");
/** The phone-only layout wears its look only under the drawer width
 * (SIDEBAR_DRAWER_BELOW): the duet case runs on a phone-sized window, a
 * desktop window wears the default layout (#8729). */
const stubPhone = () => {
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: 390 >= Number(/(\d+)px/.exec(query)?.[1] ?? 0),
    media: query, addEventListener() {}, removeEventListener() {},
  }));
};

beforeEach(() => {
  setLocale("en");
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({})));
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(() => {
  flushSync(() => root.unmount());
  container.remove();
  interfaceLayoutChoice.set("sagax");
  vi.unstubAllGlobals();
});

describe("the empty box's words come from the layout", () => {
  it("duet: Message", () => {
    stubPhone();
    interfaceLayoutChoice.set("duet");
    flushSync(() => root.render(createElement(Composer, { bot })));
    expect(placeholder()).toBe("Message");
  });

  it("sagax: the bot's name and role, as today", () => {
    flushSync(() => root.render(createElement(Composer, { bot })));
    expect(placeholder()).toBe("Message Nova · Chief of staff");
  });
});
