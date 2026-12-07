// The picture a group wears on screen (M-20261207-033, #6664): its stored
// image (shared/bot-avatar.ts groupPictureUrl) until that image fails to load
// here; then the group's member faces again, the way a bot whose picture
// fails falls back to its mascot (resolveBotAvatarOutcome).
import { useState } from "react";

import { groupPictureUrl, type GroupPicture } from "../../shared/bot-avatar";

export function useGroupPicture(picture: GroupPicture["avatarUrl"]): { url: string | null; failed: () => void } {
  const url = groupPictureUrl({ avatarUrl: picture });
  const [broken, setBroken] = useState<string | null>(null);
  return { url: url && url !== broken ? url : null, failed: () => setBroken(url) };
}
