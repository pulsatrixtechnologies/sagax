// The revision token a profile card pins to. It covers exactly the
// fields a bot may propose (PROFILE_REQUEST_FIELDS), so a confirmation fails closed if any of them
// moved between the card and the click — the profile analogue of a
// routine's expectedUpdatedAt (bots have no updatedAt of their own).
import { createHash } from "node:crypto";

import type { ProfileRequestChanges } from "../../shared/profile-request.ts";

export function profileSnapshot(
  bot: { name: string; title: string; description: string; soul?: string; cwd?: string; remoteCwd?: string; notifications?: boolean; speakReplies?: boolean },
): Required<ProfileRequestChanges> {
  return {
    name: bot.name,
    title: bot.title,
    description: bot.description,
    soul: bot.soul ?? "",
    // as the person sees it, on this server or on the bot's connected computer
    cwd: bot.remoteCwd ?? bot.cwd ?? "",
    notifications: bot.notifications ?? true,
    speakReplies: bot.speakReplies ?? false,
  };
}

export function profileRevision(
  bot: { name: string; title: string; description: string; soul?: string; cwd?: string; remoteCwd?: string; notifications?: boolean; speakReplies?: boolean; lastProfileRequestId?: string },
): string {
  // A later proposal can restore identical text. Keep its private receipt
  // in the opaque revision so an older, interrupted card cannot apply twice.
  return createHash("sha256")
    .update(JSON.stringify({ ...profileSnapshot(bot), lastProfileRequestId: bot.lastProfileRequestId ?? "" }), "utf8")
    .digest("hex");
}
