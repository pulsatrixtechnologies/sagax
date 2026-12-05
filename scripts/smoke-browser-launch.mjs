import assert from "node:assert/strict";
import { join, resolve } from "node:path";

export function assertBundledChrome(env, chrome, dataDir, platform) {
  if (platform === "darwin" || platform === "linux") {
    const launcher = join(dataDir, "tools", "agent-browser", "sandboxed-chrome");
    assert.equal(env.AGENT_BROWSER_EXECUTABLE_PATH, launcher, "MCP did not receive the sandboxed Chromium launcher");
    assert.equal(env.SAGAX_MANAGED_CHROME, resolve(chrome), "The launcher did not receive bundled Chromium");
  } else {
    assert.equal(env.AGENT_BROWSER_EXECUTABLE_PATH, resolve(chrome), "MCP did not receive bundled Chromium");
  }
}
