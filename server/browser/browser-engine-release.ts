// The pinned agent-browser release the harness downloads for the bots'
// browser (docs/plans/browser-engine.md). Digests were read from the official
// GitHub release on 2026-12-12, except the explicitly versioned Windows
// vendor build below. Update pins through a reviewed native end-to-end run.
// The Dockerfile retains the official Linux version.
export const AGENT_BROWSER_VERSION = "0.45.0";
export const WINDOWS_BROWSER_VERSION = "0.36.0-patched.1";

export interface AgentBrowserReleaseAsset {
  /** `<platform>-<arch>`; Linux adds `-musl` on Alpine-style systems. */
  target: string;
  /** File name on the GitHub release. */
  asset: string;
  sha256: string;
  bytes: number;
  /** A reviewed platform-specific vendor revision; other assets use the upstream version. */
  version?: string;
  /** Exact release URL for a reviewed vendor build, never a mutable latest URL. */
  url?: string;
}

const RELEASES = new Map<string, AgentBrowserReleaseAsset>([
  [
    "darwin-arm64",
    { target: "darwin-arm64", asset: "agent-browser-darwin-arm64", sha256: "bdd665cddefcc61488e0ffe383d7aee33d47b7a6b5b36dc75ae10d1e827826f7", bytes: 20087232 },
  ],
  [
    "darwin-x64",
    { target: "darwin-x64", asset: "agent-browser-darwin-x64", sha256: "4696167af4c90394c1cd1da78d461f39bd074d3e0d686ac57cf67b29e28b2171", bytes: 22157960 },
  ],
  [
    "linux-arm64",
    { target: "linux-arm64", asset: "agent-browser-linux-arm64", sha256: "dcdab91ae7ce8ee3bd6a189e3e5ce41b8f713e4b07c25cb18506b984960cd224", bytes: 20192928 },
  ],
  [
    "linux-musl-arm64",
    { target: "linux-musl-arm64", asset: "agent-browser-linux-musl-arm64", sha256: "d219949cf44801cc9146fd346849970d858458eec8f49bcfe53c475f7c392fb3", bytes: 19941768 },
  ],
  [
    "linux-musl-x64",
    { target: "linux-musl-x64", asset: "agent-browser-linux-musl-x64", sha256: "2f546d64dcf5faca94b8b98effa78233ffe25de1d7b78c8392ac444e6e9858b3", bytes: 22935512 },
  ],
  [
    "linux-x64",
    { target: "linux-x64", asset: "agent-browser-linux-x64", sha256: "5eff2baaabb337ec728e4571ccfb228ad1fb6babce529fcaf7a6062fcdec6087", bytes: 23180784 },
  ],
  [
    "win32-x64",
    {
      // The Windows cold-start fix was closed unmerged, and no release through
      // 0.45.0 notes it. Keep the reviewed vendor build until a replacement is tested.
      // Hosted on our own vendor release (docs/browser-packaging.md).
      target: "win32-x64", version: WINDOWS_BROWSER_VERSION,
      asset: `agent-browser-win32-x64-${WINDOWS_BROWSER_VERSION}.exe`,
      url: "https://api.github.com/repos/pulsatrixtechnologies/sagax/releases/assets/608069302",
      sha256: "33bee834f6a6072ec8688b0914726e0262874d758f69f27e8baf7eaac6b5ed15", bytes: 13806080,
    },
  ],
]);

export function agentBrowserReleaseUrl(asset: AgentBrowserReleaseAsset): string {
  return asset.url ?? `https://github.com/vercel-labs/agent-browser/releases/download/v${AGENT_BROWSER_VERSION}/${asset.asset}`;
}

export function agentBrowserReleaseVersion(asset: AgentBrowserReleaseAsset | null): string {
  return asset?.version ?? AGENT_BROWSER_VERSION;
}

/** The asset for this machine, or null where Vercel publishes none. */
export function resolveAgentBrowserReleaseAsset(
  platform: NodeJS.Platform = process.platform,
  arch: string = process.arch,
  musl = false,
): AgentBrowserReleaseAsset | null {
  const key = platform === "android" || (platform === "linux" && musl) ? `linux-musl-${arch}` : `${platform}-${arch}`;
  return RELEASES.get(key) ?? null;
}
