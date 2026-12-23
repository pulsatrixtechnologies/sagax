// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";

import { WIDGET_OPEN_MESSAGE } from "./rich-blocks";
import { acceptWidgetOpen } from "./sandboxed-open";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** The browser's own word that the person clicked in the frame. */
const pressed = { userActivation: { isActive: true } } as Partial<MessageEvent>;

describe("acceptWidgetOpen (#1799)", () => {
  it("opens a validated URL from the sandboxed frame via openExternal", async () => {
    const openExternal = vi.fn(async () => true);
    vi.stubGlobal("ogb", { openExternal });
    const source = {} as Window;
    const event = { ...pressed, source, data: { type: WIDGET_OPEN_MESSAGE, url: "https://example.com/docs" } } as MessageEvent;
    expect(acceptWidgetOpen(event, source)).toBe("https://example.com/docs");
    await Promise.resolve();
    expect(openExternal).toHaveBeenCalledWith("https://example.com/docs");
  });

  it("ignores a message from another window or a hostile URL", () => {
    const openExternal = vi.fn(async () => true);
    vi.stubGlobal("ogb", { openExternal });
    const source = {} as Window;
    expect(acceptWidgetOpen({ ...pressed, source: {} as Window, data: { type: WIDGET_OPEN_MESSAGE, url: "https://example.com" } } as MessageEvent, source)).toBeNull();
    expect(acceptWidgetOpen({ ...pressed, source, data: { type: WIDGET_OPEN_MESSAGE, url: "javascript:alert(1)" } } as MessageEvent, source)).toBeNull();
    expect(openExternal).not.toHaveBeenCalled();
  });
});

describe("acceptPageOpen (#1799)", () => {
  it("opens a validated page-frame URL and refuses javascript:", async () => {
    const { acceptPageOpen } = await import("./sandboxed-open");
    const { PAGE_OPEN_MESSAGE } = await import("../../shared/published-pages");
    const openExternal = vi.fn(async () => true);
    vi.stubGlobal("ogb", { openExternal });
    expect(acceptPageOpen({ ...pressed, data: { type: PAGE_OPEN_MESSAGE, url: "https://example.com/page" } } as MessageEvent)).toBe("https://example.com/page");
    expect(acceptPageOpen({ ...pressed, data: { type: PAGE_OPEN_MESSAGE, url: "javascript:alert(1)" } } as MessageEvent)).toBeNull();
    await Promise.resolve();
    expect(openExternal).toHaveBeenCalledWith("https://example.com/page");
    expect(openExternal).toHaveBeenCalledTimes(1);
  });
});

describe("a link a frame's script asks for by itself (perspicax#3012)", () => {
  it.each([undefined, null, { isActive: false }])("stays closed: %o", async (userActivation) => {
    const { acceptPageOpen } = await import("./sandboxed-open");
    const { PAGE_OPEN_MESSAGE } = await import("../../shared/published-pages");
    const openExternal = vi.fn(async () => true);
    vi.stubGlobal("ogb", { openExternal });
    const source = {} as Window;
    // the message's own words are not a click
    const claims = { url: "https://example.com/?words", gesture: true, userActivation: { isActive: true } };
    expect(acceptWidgetOpen({ source, userActivation, data: { type: WIDGET_OPEN_MESSAGE, ...claims } } as unknown as MessageEvent, source)).toBeNull();
    expect(acceptPageOpen({ source, userActivation, data: { type: PAGE_OPEN_MESSAGE, ...claims } } as unknown as MessageEvent)).toBeNull();
    expect(openExternal).not.toHaveBeenCalled();
  });

  it("in a browser that says nothing on the message, follows the window's own click", () => {
    const openExternal = vi.fn(async () => true);
    vi.stubGlobal("ogb", { openExternal });
    const source = {} as Window;
    const event = { source, data: { type: WIDGET_OPEN_MESSAGE, url: "https://example.com/docs" } } as MessageEvent;
    vi.stubGlobal("navigator", { userActivation: { isActive: false } });
    expect(acceptWidgetOpen(event, source)).toBeNull();
    vi.stubGlobal("navigator", { userActivation: { isActive: true } });
    expect(acceptWidgetOpen(event, source)).toBe("https://example.com/docs");
  });
});
