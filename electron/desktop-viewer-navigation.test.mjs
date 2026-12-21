import { createRequire } from "node:module";
import { afterEach, expect, it, vi } from "vitest";

const { handleViewerNavigation } = createRequire(import.meta.url)("./desktop-viewer.cjs");

afterEach(() => vi.unstubAllGlobals());

it.each([
  ["https://desktop.example/session", false, false],
  ["https://other.example/session", true, true],
  ["javascript:void(0)", true, false],
  ["invalid", true, false],
])("checks %s once before deciding where it can open", (target, blocked, external) => {
  const parse = vi.fn();
  vi.stubGlobal("URL", class extends URL {
    constructor(...args) {
      parse(args[0]);
      super(...args);
    }
  });
  const preventDefault = vi.fn();
  const openExternal = vi.fn();
  handleViewerNavigation({ preventDefault }, target, "https://desktop.example", openExternal);
  expect(parse).toHaveBeenCalledExactlyOnceWith(target);
  expect(preventDefault).toHaveBeenCalledTimes(Number(blocked));
  expect(openExternal).toHaveBeenCalledTimes(Number(external));
  if (external) expect(openExternal).toHaveBeenCalledWith(target);
});
