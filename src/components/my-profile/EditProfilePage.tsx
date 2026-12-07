// The profile settings' body (#6179, D-20261202-019; My profile v2, lot 1, M-20261207-041): what colleagues see on the
// person's card and how unlocks reach them. It is the Achievements page's Settings, moved to the profile because they
// set the profile's card: a preview of the card as a colleague sees it, then "Your card" (Title and three switches)
// and "When you unlock one" (two switches), in CardSettings.tsx. It is the body of the profile settings window
// (MyProfilePage.tsx-parts/ProfileSettingsWindow.tsx), the `profile-edit` view: opened by the profile's gear, by the
// Achievements view's "Card settings" button (D-20261202-020) and by `#achievements/settings`.
import { Trophy } from "lucide-react";

import { useAchievements } from "@/lib/achievements";
import { t } from "@/lib/i18n";
import { publicCardView } from "@/lib/my-profile";
import { formatPoints } from "../achievements/AchievementsPage";
import { achievementTitleName } from "../achievements/MemberCard";
import { PageBody } from "../content-page";
import { PersonAvatar } from "../MessageAuthor";
import { ProfileCard } from "../profile-card";
import { AchievementSettingsPage } from "./CardSettings";
import { useProfilePerson } from "./useProfilePerson";

/** The card as a colleague sees it now: the photo, the name, then the chosen title, the points and the level, each
 * only while its switch below shows it (the server's own rule, publicCardView). It follows every switch at once. */
function CardPreview() {
  const person = useProfilePerson();
  const { snapshot } = useAchievements();
  if (!snapshot) return null;
  const card = publicCardView(snapshot);
  const title = achievementTitleName(card.title ?? undefined);
  return (
    <ProfileCard title={t("myProfile.edit.preview")} groupId="my-profile.preview">
      <div data-my-profile-preview="" className="flex items-center gap-3.5 p-4">
        <span className="flex shrink-0 rounded-full ring-1 ring-hairline/60"><PersonAvatar avatarUrl={person.avatarUrl} initials={person.initials} size={56} /></span>
        <div className="min-w-0 flex-1">
          <div className="truncate text-[14px] font-medium leading-5 text-ink">{person.name}</div>
          <p className="flex flex-wrap items-center gap-x-1.5 text-[14px] leading-5 text-ink-secondary">
            {title && <span data-my-profile-preview-title="">{title}</span>}
            {card.points !== null && (
              <>
                {title && <span aria-hidden="true">·</span>}
                <span data-my-profile-preview-points="" className="inline-flex items-center gap-1 whitespace-nowrap tabular-nums"><Trophy size={14} aria-hidden="true" className="text-primary-badge" />{t("achievements.colleaguePoints", { points: formatPoints(card.points) })}</span>
              </>
            )}
            {card.level !== null && (
              <>
                <span aria-hidden="true">·</span>
                <span className="whitespace-nowrap">{t("achievements.level", { level: card.level })}</span>
              </>
            )}
            {!title && card.points === null && <span data-my-profile-preview-name-only="">{t("myProfile.edit.nameOnly")}</span>}
          </p>
        </div>
      </div>
    </ProfileCard>
  );
}

/** The window's body: the preview, then the card and unlock settings, each saving as it changes. */
export function EditProfileBody() {
  return (
    <PageBody data-my-profile-edit-body="">
      <CardPreview />
      <div data-achievements-settings-page="">
        <AchievementSettingsPage />
      </div>
    </PageBody>
  );
}
