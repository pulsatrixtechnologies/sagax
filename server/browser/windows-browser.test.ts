import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { expect, it } from "vitest";
import { agentBrowserIntegration } from "./browser-engine.ts";

it("uses Edge on Windows when Chrome is absent and preserves browser preferences", () => {
  const root = mkdtempSync(join(tmpdir(), "browser-install-"));
  try {
    const edge = join(root, "Microsoft", "Edge", "Application", "msedge.exe");
    const chrome = join(root, "Google", "Chrome", "Application", "chrome.exe");
    const install = (path: string) => {
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, "", { mode: 0o700 });
    };
    const browser = (configured?: string) => agentBrowserIntegration({
      binaryPath: "engine.exe", session: "work", platform: "win32", encryptionKey: "fixture",
      env: { "ProgramFiles(x86)": root, AGENT_BROWSER_EXECUTABLE_PATH: configured },
    }).env.AGENT_BROWSER_EXECUTABLE_PATH;
    install(edge);
    expect(browser()).toBe(edge);
    install(chrome);
    expect(browser()).toBe(chrome);
    expect(browser("custom.exe")).toBe("custom.exe");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
