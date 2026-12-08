// The card and unlock settings that were the Achievements page's Settings (moved here from
// achievements/AchievementsPage.tsx, D-20261202-019): Title, Show my points, Show my title, Show my points to
// colleagues (Your card), then Unlock banners, the fanfare and System notification in the background (When you unlock one). In My
// profile they are the body of Edit profile (EditProfilePage.tsx): two cards of the profile, each setting with its
// grey line under its name (#6476: the Achievements settings dialog that drew them outside the frame is gone).
import { useEffect } from "react";

import { ACHIEVEMENTS } from "../../../shared/achievements-catalog";
import { loadAchievements, localized, saveAchievementSettings, saveProfileCard, useAchievements } from "@/lib/achievements";
import { t } from "@/lib/i18n";
import { requestNotificationPermission } from "@/lib/notify";
import { forgetPublicAchievements } from "@/lib/public-achievements";
import { PageEmpty } from "../content-page";
import { ProfileCard } from "../profile-card";
import { DescribedRow, PillSelect, SettingsSurfaceProvider, Switch } from "../SettingsPrimitives";

/** A setting that changes what colleagues see on this person's card: save it,
 * then ask the server for the cards again so every panel follows. */
function saveCardSetting(patch: Parameters<typeof saveAchievementSettings>[0]): void {
  void saveAchievementSettings(patch).then(forgetPublicAchievements);
}

/** The feature-wide settings (card, title, toasts, public card), drawn as Edit profile's cards. */
export function AchievementSettingsPage() {
  const { status, snapshot } = useAchievements();
  useEffect(() => { void loadAchievements(); }, []);
  if (status === "unavailable") {
    return <div data-achievements-unavailable=""><PageEmpty title={t("achievements.unavailable")}>{t("myProfile.edit.unavailable")}</PageEmpty></div>;
  }
  if (!snapshot) return <p role="status" className="flex items-center gap-2 p-3 text-[12px] text-ink-secondary">{t("achievements.loading")}</p>;
  const states = new Map(snapshot.items.map((item) => [item.id, item]));
  const titles = ACHIEVEMENTS.flatMap((item) => (states.get(item.id)?.unlockedAt ? item.rewards : [])).filter((reward) => reward.kind === "title");
  const title = (
    <PillSelect
      value={snapshot.settings.title ?? ""}
      ariaLabel={t("achievements.titleLabel")}
      options={[
        { value: "", label: t("achievements.titleNone") },
        ...titles.flatMap((reward) => (reward.kind === "title" ? [{ value: reward.id, label: localized(reward.name) }] : [])),
      ]}
      onChange={(next) => saveCardSetting({ title: next || null })}
    />
  );
  const groups = (
    <>
      <ProfileCard title={t("achievements.settings.card")} groupId="achievements.settings">
        {titles.length > 0 && <DescribedRow label={t("achievements.titleLabel")} description={t("myProfile.edit.titleHint")} rowId="achievements.title">{title}</DescribedRow>}
        <DescribedRow label={t("achievements.settings.showPoints")} description={t("achievements.settings.showPointsHint")}>
          <Switch checked={snapshot.settings.showPoints} aria-label={t("achievements.settings.showPoints")} onClick={() => saveCardSetting({ showPoints: !snapshot.settings.showPoints })} />
        </DescribedRow>
        <DescribedRow label={t("achievements.settings.showTitle")} description={t("achievements.settings.showTitleHint")}>
          <Switch checked={snapshot.settings.showTitle !== false} aria-label={t("achievements.settings.showTitle")} onClick={() => saveCardSetting({ showTitle: snapshot.settings.showTitle === false })} />
        </DescribedRow>
        <DescribedRow label={t("achievements.settings.public")} description={t("achievements.settings.publicHint")}>
          <Switch checked={snapshot.settings.public} aria-label={t("achievements.settings.public")} onClick={() => saveCardSetting({ public: !snapshot.settings.public })} />
        </DescribedRow>
        <DescribedRow label={t("myProfile.avatar.animate")} description={t("myProfile.avatar.animateHint")} rowId="my-profile.avatar">
          <Switch checked={snapshot.card?.avatar?.animate !== false} aria-label={t("myProfile.avatar.animate")} onClick={() => void saveProfileCard({ avatar: { animate: snapshot.card?.avatar?.animate === false } })} />
        </DescribedRow>
      </ProfileCard>
      <ProfileCard title={t("achievements.settings.notifications")} groupId="achievements.notifications">
        <DescribedRow label={t("achievements.settings.toasts")} description={t("achievements.settings.toastsHint")}>
          <Switch checked={snapshot.settings.toasts} aria-label={t("achievements.settings.toasts")} onClick={() => void saveAchievementSettings({ toasts: !snapshot.settings.toasts })} />
        </DescribedRow>
        <DescribedRow label={t("achievements.settings.sound")} description={t("achievements.settings.soundHint")}>
          <Switch checked={snapshot.settings.sound !== false} aria-label={t("achievements.settings.sound")} onClick={() => void saveAchievementSettings({ sound: snapshot.settings.sound === false })} />
        </DescribedRow>
        <DescribedRow label={t("achievements.settings.native")} description={t("achievements.settings.nativeHint")}>
          <Switch
            checked={snapshot.settings.native}
            aria-label={t("achievements.settings.native")}
            onClick={() => {
              const next = !snapshot.settings.native;
              if (next) void requestNotificationPermission();
              void saveAchievementSettings({ native: next });
            }}
          />
        </DescribedRow>
      </ProfileCard>
    </>
  );
  // the page's body spaces the cards (PageBody); the rows are the profile pages' plain rows
  return <SettingsSurfaceProvider surface="plain">{groups}</SettingsSurfaceProvider>;
}
