import { accessSync, constants, mkdirSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, dirname, join, resolve } from "node:path";
import { writeFileAtomicIfChanged } from "../atomic.ts";

function executable(path: string): boolean {
  try { accessSync(path, constants.X_OK); return true; } catch { return false; }
}

function cachedChrome(root: string, prefix: string, names: string[]): string | undefined {
  let entries: string[];
  try { entries = readdirSync(root).filter(entry => entry.startsWith(prefix)).sort().reverse(); }
  catch { return undefined; }
  for (const entry of entries) {
    const found = names.map(name => join(root, entry, name)).find(executable);
    if (found) return found;
  }
}

export function installedWindowsBrowser(env: NodeJS.ProcessEnv): string | undefined {
  const roots = [env.ProgramW6432, env.ProgramFiles, env.PROGRAMFILES, env["ProgramFiles(x86)"], env["PROGRAMFILES(X86)"], env.LOCALAPPDATA];
  for (const relative of ["Google/Chrome/Application/chrome.exe", "Microsoft/Edge/Application/msedge.exe"]) {
    for (const root of roots) {
      if (!root) continue;
      const candidate = join(root, relative);
      if (executable(candidate)) return candidate;
    }
  }
  return undefined;
}

function findChrome(env: NodeJS.ProcessEnv, platform: NodeJS.Platform, arch: string = process.arch): string | undefined {
  const home = env.HOME || homedir();
  const mac = platform === "darwin";
  const testing = "Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing";
  const macTesting = [testing, `chrome-mac-arm64/${testing}`, `chrome-mac-x64/${testing}`];
  const installed = cachedChrome(join(home, ".agent-browser", "browsers"), "chrome-", mac ? macTesting : ["chrome", "chrome-linux64/chrome"]);
  if (installed) return installed;
  // Keep local automation out of the personal Dock app when a native test build is available.
  if (mac && arch === "arm64") {
    const native = [`chrome-mac-arm64/${testing}`];
    const isolated = cachedChrome(join(home, "Library", "Caches", "ms-playwright"), "chromium-", native)
      ?? cachedChrome(join(home, ".cache", "puppeteer", "chrome"), "", native);
    if (isolated) return isolated;
  }
  const system = mac
    ? ["Google Chrome.app/Contents/MacOS/Google Chrome", "Google Chrome Canary.app/Contents/MacOS/Google Chrome Canary",
        "Chromium.app/Contents/MacOS/Chromium", "Brave Browser.app/Contents/MacOS/Brave Browser"].map(path => join("/Applications", path))
    : ["google-chrome", "google-chrome-stable", "chromium-browser", "chromium", "brave-browser", "brave-browser-stable"]
        .flatMap(name => (env.PATH ?? "").split(delimiter).filter(Boolean).map(dir => resolve(dir, name)));
  return system.find(executable)
    ?? cachedChrome(join(home, ".cache", "puppeteer", "chrome"), "", mac ? macTesting.slice(1) : ["chrome-linux64/chrome"])
    ?? cachedChrome(mac ? join(home, "Library", "Caches", "ms-playwright") : join(home, ".cache", "ms-playwright"), "chromium-", mac
      ? ["chrome-mac/Chromium.app/Contents/MacOS/Chromium"]
      : ["chrome-linux/chrome", "chrome-linux64/chrome"]);
}

// The pinned engine adds --no-sandbox on its own in some environments. Filter
// it at Chrome's executable boundary so absence from our spec is enough.
// Rotating the shell's positional arguments preserves spaces and order.
const SANDBOXED_LAUNCHER = `#!/bin/sh
if [ -z "$SAGAX_MANAGED_CHROME" ]; then
  printf '%s\\n' 'Chrome not found. Install it for the built-in browser or configure its executable path on the server.' >&2
  exit 127
fi
for arg do
  shift
  case "$arg" in
    --no-sandbox|--no-sandbox=*) ;;
    *) set -- "$@" "$arg" ;;
  esac
done
exec "$SAGAX_MANAGED_CHROME" "$@"
`;

export function sandboxedChromeEnv(launcher: string, configuredChrome: string | undefined, env: NodeJS.ProcessEnv, platform: NodeJS.Platform, arch: string = process.arch): Record<string, string> {
  mkdirSync(dirname(launcher), { recursive: true, mode: 0o700 });
  writeFileAtomicIfChanged(launcher, SANDBOXED_LAUNCHER, { mode: 0o700, durable: false });
  return {
    AGENT_BROWSER_EXECUTABLE_PATH: launcher,
    SAGAX_MANAGED_CHROME: configuredChrome || findChrome(env, platform, arch) || "",
  };
}
