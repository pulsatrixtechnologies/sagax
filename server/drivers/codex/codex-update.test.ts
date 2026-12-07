import { afterEach, expect, it, vi } from "vitest";
import { codexReleaseUpdate, codexUpdateOfferCommand } from "./launch-args.ts";

const releases = vi.hoisted(() => ({ latest: "0.169.0" as string | null, pinned: "0.167.0" as string | undefined }));
vi.mock("../codex-release.ts", async (original) => ({
  ...await original<typeof import("../codex-release.ts")>(),
  readLatestCodexRelease: async () => releases.latest,
}));
vi.mock("../../engines/pinned-npm-version.ts", () => ({ pinnedNpmVersion: () => releases.pinned }));
afterEach(() => { releases.latest = "0.169.0"; releases.pinned = "0.167.0"; });

it("does not offer the app installer for a release newer than the version it installs", async () => {
  const update = await codexReleaseUpdate("codex-cli 0.167.0", "codex");
  expect(update).toMatchObject({ title: "Update Codex to 0.169.0", command: "codex update", serverInstall: false });
  expect(update?.message).toContain("0.167.0");
  expect(update?.message).toContain("terminal");
});

it("keeps the app updater when the advertised release is the pinned version", async () => {
  releases.latest = "0.167.0";
  const update = await codexReleaseUpdate("codex-cli 0.166.0", "codex");
  expect(update).toMatchObject({
    title: "Update Codex to 0.167.0",
    command: codexUpdateOfferCommand("codex", "0.167.0"),
  });
  expect(update?.serverInstall).not.toBe(false);
});

it("keeps the configured executable's update command when a terminal update is needed", async () => {
  const update = await codexReleaseUpdate("codex-cli 0.167.0", "'/Applications/My Codex/codex'");
  expect(update?.command).toBe(`${process.platform === "win32" ? "& " : ""}'/Applications/My Codex/codex' update`);
});

it("does not show an update for an already current copy", async () => {
  expect(await codexReleaseUpdate("codex-cli 0.169.0", "codex")).toBeUndefined();
});

it("leaves an unpinned installer eligible and ignores an unavailable release lookup", async () => {
  releases.pinned = undefined;
  expect((await codexReleaseUpdate("codex-cli 0.167.0", "codex"))?.serverInstall).not.toBe(false);
  releases.latest = null;
  expect(await codexReleaseUpdate("codex-cli 0.167.0", "codex")).toBeUndefined();
});
