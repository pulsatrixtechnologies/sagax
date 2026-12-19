// @vitest-environment happy-dom
// #8704: the reference offers an interface font and a response font as two
// choices. The response font row is offered only while the Inspired by Claude
// theme is worn; the default theme and the other presets' themes keep one face.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/state/store", () => ({ api: vi.fn() }));

import { RESPONSE_FONT_KEY } from "@/lib/fonts";
import { ResponseFontRow } from "./AppearanceSettings";

let root: Root;
let container: HTMLDivElement;

const wear = (skin: string) => {
  document.documentElement.dataset.skin = skin;
};
const row = () => container.querySelector('[data-settings-row="responseFont"]');

beforeEach(() => {
  try { localStorage.clear(); } catch { /* no storage */ }
  delete document.documentElement.dataset.responseFont;
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  delete document.documentElement.dataset.skin;
  delete document.documentElement.dataset.responseFont;
});

describe("the response font row", () => {
  it.each(["claude-light", "claude-dark"])("is offered under %s", (skin) => {
    wear(skin);
    act(() => root.render(createElement(ResponseFontRow)));
    expect(row()).not.toBeNull();
  });

  it.each(["pulsatrix", "daylight", "reference-light", "reference-dark", "duet-light", "duet-dark", "dots-light", "dots-dark"])("is not offered under %s", (skin) => {
    wear(skin);
    act(() => root.render(createElement(ResponseFontRow)));
    expect(row()).toBeNull();
  });

  it("offers the interface font or a serif, and stamps the choice", async () => {
    wear("claude-light");
    act(() => root.render(createElement(ResponseFontRow)));
    const trigger = row()!.querySelector("button")!;
    await act(async () => { trigger.click(); });
    const options = [...document.querySelectorAll('[role="option"], [role="menuitemradio"], [role="menuitem"]')];
    expect(options).toHaveLength(2);
    await act(async () => { (options[1] as HTMLElement).click(); });
    expect(document.documentElement.dataset.responseFont).toBe("serif");
    expect(localStorage.getItem(RESPONSE_FONT_KEY)).toBe("serif");
  });
});
