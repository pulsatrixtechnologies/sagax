// The card and unlock settings that were the Achievements page's Settings (moved here from
// achievements/AchievementsPage.tsx, D-20261202-019): Title, Show my points, Show my title, Show my points to
// colleagues (Your card), then Unlock banners and System notification in the background (When you unlock one). In My
// profile they are the body of Edit profile (EditProfilePage.tsx): two cards of the profile, each setting with its
// grey line under its name. Outside the frame (today's Achievements settings dialog, while the switch is off) they
// draw exactly as they did: the Settings groups, the explanation behind its info button.
import { useEffect } from "react";

import { ACHIEVEMENTS } from "../../../shared/achievements-catalog";
import { loadAchievements, localized, saveAchievementSettings, useAchievements } from "@/lib/achievements";
import { t } from "@/lib/i18n";
import { requestNotificationPermission } from "@/lib/notify";
import { forgetPublicAchievements } from "@/lib/public-achievements";
import { PAGE_EMPTY, PageEmpty, PageHeading, useProfileLook } from "../content-page";
import { ProfileCard } from "../profile-card";
import { CompactRow, DescribedRow, PillSelect, SettingsGroup, SettingsSurfaceProvider, Switch } from "../SettingsPrimitives";

/** A setting that changes what colleagues see on this person's card: save it,
 * then ask the server for the cards again so every panel follows. */
function saveCardSetting(patch: Parameters<typeof saveAchievementSettings>[0]): void {
  void saveAchievementSettings(patch).then(forgetPublicAchievements);
}

/** The feature-wide settings (card, title, toasts, public card). `heading` is the old dialog-less page's own title. */
export function AchievementSettingsPage({ heading = true }: { heading?: boolean } = {}) {
  const { status, snapshot } = useAchievements();
  const framed = useProfileLook();
  useEffect(() => { void loadAchievements(); }, []);
  if (status === "unavailable") {
    return framed
      ? <div data-achievements-unavailable=""><PageEmpty title={t("achievements.unavailable")}>{t("myProfile.edit.unavailable")}</PageEmpty></div>
      : <p className={PAGE_EMPTY} data-achievements-unavailable="">{t("achievements.unavailable")}</p>;
  }
  if (!snapshot) return <p role="status" className="flex items-center gap-2 p-3 text-[12px] text-ink-secondary">{t("achievements.loading")}</p>;
  const states = new Map(snapshot.items.map((item) => [item.id, item]));
  const titles = ACHIEVEMENTS.flatMap((item) => (states.get(item.id)?.unlockedAt ? item.rewards : [])).filter((reward) => reward.kind === "title");
  // In My profile the explanation is the grey line under the name (the mock-up's); in the dialog, the info button.
  const line = (text: string) => (framed ? { description: text } : { help: text });
  const Group = framed ? ProfileCard : SettingsGroup;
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
      <Group title={t("achievements.settings.card")} groupId="achievements.settings">
        {titles.length > 0 && (framed
          ? <DescribedRow label={t("achievements.titleLabel")} description={t("myProfile.edit.titleHint")} rowId="achievements.title">{title}</DescribedRow>
          : <CompactRow label={t("achievements.titleLabel")} rowId="achievements.title">{title}</CompactRow>)}
        <DescribedRow label={t("achievements.settings.showPoints")} {...line(t("achievements.settings.showPointsHint"))}>
          <Switch checked={snapshot.settings.showPoints} aria-label={t("achievements.settings.showPoints")} onClick={() => saveCardSetting({ showPoints: !snapshot.settings.showPoints })} />
        </DescribedRow>
        <DescribedRow label={t("achievements.settings.showTitle")} {...line(t("achievements.settings.showTitleHint"))}>
          <Switch checked={snapshot.settings.showTitle !== false} aria-label={t("achievements.settings.showTitle")} onClick={() => saveCardSetting({ showTitle: snapshot.settings.showTitle === false })} />
        </DescribedRow>
        <DescribedRow label={t("achievements.settings.public")} {...line(t("achievements.settings.publicHint"))}>
          <Switch checked={snapshot.settings.public} aria-label={t("achievements.settings.public")} onClick={() => saveCardSetting({ public: !snapshot.settings.public })} />
        </DescribedRow>
      </Group>
      <Group title={t("achievements.settings.notifications")} groupId="achievements.notifications">
        <DescribedRow label={t("achievements.settings.toasts")} {...line(t("achievements.settings.toastsHint"))}>
          <Switch checked={snapshot.settings.toasts} aria-label={t("achievements.settings.toasts")} onClick={() => void saveAchievementSettings({ toasts: !snapshot.settings.toasts })} />
        </DescribedRow>
        <DescribedRow label={t("achievements.settings.native")} {...line(t("achievements.settings.nativeHint"))}>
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
      </Group>
    </>
  );
  // In the frame the page's body spaces the cards (PageBody); the rows are the profile pages' plain rows.
  if (framed) return <SettingsSurfaceProvider surface="plain">{groups}</SettingsSurfaceProvider>;
  return (
    <div className="space-y-5" data-achievements-settings-page="">
      {heading && <PageHeading title={t("achievements.settings.title")} subtitle={t("achievements.settings.subtitle")} />}
      {groups}
    </div>
  );
}
