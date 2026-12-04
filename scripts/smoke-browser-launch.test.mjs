import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { assertBundledChrome } from "./smoke-browser-launch.mjs";

const dataDir = resolve("fixture-data");
const chrome = resolve("fixture-resources", "chrome-headless-shell");
const launcher = join(dataDir, "tools", "agent-browser", "sandboxed-chrome");

describe("packaged Chromium launch", () => {
  it.each(["darwin", "linux"])("requires the launcher and bundled Chromium on %s", (platform) => {
    const env = { AGENT_BROWSER_EXECUTABLE_PATH: launcher, SAGAX_MANAGED_CHROME: chrome };
    expect(() => assertBundledChrome(env, chrome, dataDir, platform)).not.toThrow();
    expect(() => assertBundledChrome({ ...env, AGENT_BROWSER_EXECUTABLE_PATH: chrome }, chrome, dataDir, platform))
      .toThrow("MCP did not receive the sandboxed Chromium launcher");
    expect(() => assertBundledChrome({ ...env, SAGAX_MANAGED_CHROME: undefined }, chrome, dataDir, platform))
      .toThrow("The launcher did not receive bundled Chromium");
  });

  it("requires the bundled Chromium executable directly on Windows", () => {
    expect(() => assertBundledChrome({ AGENT_BROWSER_EXECUTABLE_PATH: chrome }, chrome, dataDir, "win32")).not.toThrow();
    expect(() => assertBundledChrome({ AGENT_BROWSER_EXECUTABLE_PATH: launcher }, chrome, dataDir, "win32"))
      .toThrow("MCP did not receive bundled Chromium");
  });
});
