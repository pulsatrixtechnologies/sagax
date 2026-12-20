import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { expect, it, vi } from "vitest";
import { removeTempDir } from "../testing/cleanup.ts";
import { agentBrowserIntegration } from "./browser-engine.ts";

vi.mock("node:fs", async (load) => {
  const fs = await load<typeof import("node:fs")>();
  return {
    ...fs,
    accessSync(path: string, mode?: number) {
      if (path === "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome") return;
      fs.accessSync(path, mode);
    },
  };
});

it("prefers native Playwright Chrome for Testing over Dock Chrome on Apple silicon", async () => {
  const home = mkdtempSync(join(tmpdir(), "browser-choice-"));
  try {
    const chrome = join(home, "Library/Caches/ms-playwright/chromium-123/chrome-mac-arm64",
      "Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing");
    mkdirSync(dirname(chrome), { recursive: true });
    writeFileSync(chrome, "", { mode: 0o700 });
    const spec = agentBrowserIntegration({
      platform: "darwin", arch: "arm64", env: { HOME: home }, dataDir: home,
      binaryPath: join(home, "engine"), session: "isolated", encryptionKey: "fixture",
    });
    expect(spec.env.SAGAX_MANAGED_CHROME).toBe(chrome);
  } finally {
    await removeTempDir(home);
  }
});
