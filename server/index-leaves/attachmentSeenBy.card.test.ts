// A person's card image (their banner, their animated avatar) on an
// organization server: read by whom the public card is shown to, and by its
// person; never once the card is private or the switch hides the animation
// (my profile v2, M-20261207-034, D-20261207-033).
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { createAchievementStore } from "../achievements/achievements.ts";
import { AttachmentUploaders } from "../attachments/attachment-uploaders.ts";
import { removeTempDir } from "../testing/cleanup.ts";
import { createAttachmentSeenBy } from "./attachmentSeenBy.ts";

const dirs: string[] = [];
afterEach(async () => { await Promise.all(dirs.splice(0).map((dir) => removeTempDir(dir))); });

function world() {
  const dir = mkdtempSync(join(tmpdir(), "sagax-card-image-"));
  dirs.push(dir);
  const achievementStore = createAchievementStore({ dataDir: dir, persistDelayMs: 0 });
  const host: Record<string, any> = {
    achievementStore,
    attachmentUploaders: new AttachmentUploaders(join(dir, "uploaders")),
    cfg: {},
    routines: { listRoutines: () => [] },
    store: { bots: [], groups: [], groupByThread: () => undefined, botByThread: () => undefined },
    groupVisible: () => false,
    listedBotVisible: () => false,
    threadsUsingAttachment: () => [],
  };
  const seen = createAttachmentSeenBy(() => host) as (name: string, viewer: string) => boolean;
  return { achievementStore, seen };
}

describe("attachmentSeenBy: a person's card image", () => {
  it("reads for every member while the card is public, for its person always", () => {
    const { achievementStore, seen } = world();
    expect(seen("wide.png", "pr_ben")).toBe(false);
    achievementStore.updateCard("pr_ann", { banner: { bannerUrl: "/api/attachments/wide.png" }, avatar: { animatedUrl: "/api/attachments/moves.gif" } });
    expect(seen("wide.png", "pr_ben")).toBe(true);
    expect(seen("moves.gif", "pr_cy")).toBe(true);
    expect(seen("other.png", "pr_ben")).toBe(false);
    achievementStore.updateCard("pr_ann", { avatar: { animate: false } });
    expect(seen("moves.gif", "pr_cy")).toBe(false);
    expect(seen("moves.gif", "pr_ann")).toBe(true);
    achievementStore.updateSettings("pr_ann", { public: false });
    expect(seen("wide.png", "pr_ben")).toBe(false);
    expect(seen("wide.png", "pr_ann")).toBe(true);
  });
});
