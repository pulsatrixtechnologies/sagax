// "Pin to showcase" (My profile v2, lot 6 [M-20261207-056]): one control for the
// achievement window and the editor. A seventh pin is refused by the existing
// maximum. The patch names achievements only, so the bot and the app stay.
import { useState } from "react";

import { PROFILE_SHOWCASE_MAX } from "../../../../shared/profile-card";
import { saveProfileCard } from "@/lib/achievements";
import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import { nextPinnedAchievements } from "./tiles";

export function ShowcasePinButton({ id, achievements }: { id: string; achievements: readonly string[] }) {
  const [busy, setBusy] = useState(false);
  const pinned = achievements.includes(id);
  const full = !pinned && achievements.length >= PROFILE_SHOWCASE_MAX;
  const label = full
    ? t("myProfile.showcase.full", { max: PROFILE_SHOWCASE_MAX })
    : pinned ? t("myProfile.showcase.unpin") : t("myProfile.showcase.pinTo");
  return (
    <button
      type="button"
      data-showcase-pin={id}
      aria-pressed={pinned}
      disabled={full || busy}
      onClick={() => {
        if (busy || full) return;
        const next = nextPinnedAchievements(achievements, id);
        if ("full" in next) return;
        setBusy(true);
        void saveProfileCard({ showcase: { achievements: next.achievements } }).finally(() => setBusy(false));
      }}
      className={cn("inline-flex h-7 shrink-0 items-center rounded-full border border-hairline/50 bg-card px-3 text-left text-[13px] leading-[18px] text-ink disabled:opacity-60", full && "max-w-full whitespace-normal")}
    >
      {label}
    </button>
  );
}
