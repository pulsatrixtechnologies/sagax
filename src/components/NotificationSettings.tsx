// Settings > Notifications: how a new message or a nudge gets this person's
// attention on THIS computer (src/lib/attention.ts decides, the desktop
// shell does it: electron/desktop-attention.mjs). Every switch is on by
// default and kept on this computer only. Which bots may notify at all is
// each bot's own setting, on the server.
// #2080 L2: one Alerts card (sound selector with None, nudges folded) and one
// Privacy card (org rows when hosted, blocked people always, reports for an
// admin). The page intro carries "on this computer"; no accessory repeat.
import { useState } from "react";
import { t } from "@/lib/i18n";
import { useBlockedPeople } from "@/lib/moderation";
import { useServerAlone } from "@/lib/server-alone";
import {
  dockBadge,
  nudgeShake,
  approvalChime,
  connectionNotices,
  persistentNotifications,
  notifyBots,
  notifyPeople,
  notifyGroups,
  notifyApprovals,
  setNotificationSounds,
  setNudgeSound,
  useLocalSwitch,
  useNotificationSounds,
  useNudgeSound,
} from "@/lib/notification-preferences";
import { NOTIFICATION_SOUND_CHOICES, NOTIFICATION_VOLUME_MAX, NOTIFICATION_VOLUME_MIN, currentNotificationSound, notificationSoundChoice, notificationVolume, playNotificationSound, type NotificationSound } from "@/lib/notification-sound";
import { cn } from "@/lib/cn";
import { CompactRow, DescribedRow, PillSelect, SettingsGroup, Switch } from "./SettingsPrimitives";
import { PrivacySettings } from "./PrivacySettings";
import { NotificationInvite } from "./NotificationInvite";
import { NativeNotificationStatusRow } from "./NativeNotificationStatusRow";
import { OsPermissionBanner } from "./settings/OsPermissions";
import { BlockedPeopleRow, ReportsRow } from "./settings/ModerationSettings";
import { DisclosurePill } from "./settings/AppearanceSettings";
import { SignalSettings } from "./settings/SignalSettings";
import { ProactiveReceiveSettings } from "./settings/ProactiveReceiveSettings";

const SOUND_NONE = "none";
type SoundSelect = typeof SOUND_NONE | NotificationSound;

function SoundRow() {
  const sounds = useNotificationSounds();
  // #7032: the stored key may carry ":<volume>", which the plain choice
  // reader does not parse; read the id the way the sound path does.
  const soundChoice = sounds ? currentNotificationSound() : notificationSoundChoice.get();
  const value: SoundSelect = sounds ? soundChoice : SOUND_NONE;
  return (
    <CompactRow label={t("settings.notificationSound.title")} rowId="notificationSound">
      <PillSelect
        value={value}
        ariaLabel={t("settings.notificationSound.title")}
        onChange={(next) => {
          if (next === SOUND_NONE) {
            setNotificationSounds(false);
            return;
          }
          setNotificationSounds(true);
          notificationSoundChoice.set(next);
          playNotificationSound(next);
        }}
        options={[
          { value: SOUND_NONE, label: t("settings.notificationSound.none") },
          ...NOTIFICATION_SOUND_CHOICES.map((id) => ({ value: id, label: t(`settings.notificationSound.${id}`) })),
        ]}
      />
    </CompactRow>
  );
}

/** #7032: a volume slider for the tones this page draws, 0 to 100, apart from
 * the system volume. The preview plays through the same slider value. */
function SoundVolumeRow() {
  const volume = notificationVolume.use();
  const sounds = useNotificationSounds();
  const disabled = !sounds;
  return (
    <CompactRow
      label={t("settings.notificationVolume.title")}
      rowId="notificationVolume"
      className={disabled ? "opacity-50" : undefined}
    >
      <div className="flex w-[180px] items-center gap-2">
        <input
          type="range"
          min={NOTIFICATION_VOLUME_MIN}
          max={NOTIFICATION_VOLUME_MAX}
          step={1}
          value={volume}
          disabled={disabled}
          aria-label={t("settings.notificationVolume.title")}
          data-notification-volume-slider=""
          onChange={(event) => {
            const next = Number(event.currentTarget.value);
            notificationVolume.set(next);
            playNotificationSound(undefined, next);
          }}
          className={cn("h-1 min-w-0 flex-1 accent-accent", disabled && "cursor-not-allowed")}
        />
        <span className="w-8 shrink-0 text-right text-[12px] tabular-nums text-ink-secondary" data-notification-volume-value="">{volume}</span>
      </div>
    </CompactRow>
  );
}

/** Nudges fold under one row: sound and window shake stay available. */
function NudgesRow() {
  const [open, setOpen] = useState(false);
  const nudgeSound = useNudgeSound();
  const shake = useLocalSwitch(nudgeShake);
  return (
    <DescribedRow
      label={t("settings.group.nudges")}
      description={t("settings.notifications.nudges.summary")}
      rowId="nudges"
      below={open ? (
        <div className="mt-2 flex flex-col" data-nudges-rows="">
          <CompactRow label={t("settings.nudgeSound.title")} rowId="nudgeSound">
            <Switch checked={nudgeSound} aria-label={t("settings.nudgeSound.title")} onClick={() => setNudgeSound(!nudgeSound)} />
          </CompactRow>
          <CompactRow label={t("settings.nudgeShake.title")} rowId="nudgeShake">
            <Switch checked={shake} aria-label={t("settings.nudgeShake.title")} onClick={() => nudgeShake.set(!shake)} />
          </CompactRow>
        </div>
      ) : undefined}
    >
      <DisclosurePill open={open} onToggle={() => setOpen((value) => !value)} label={t("settings.group.nudges")}>
        {t(open ? "settings.appearance.hide" : "settings.appearance.show")}
      </DisclosurePill>
    </DescribedRow>
  );
}

/** General > Notifications (#4457): desktop notifications and the approval
 * chime on General's card; the rest is one page further (More
 * notifications, NotificationSettings). */
export function NotificationQuickRows() {
  const chime = useLocalSwitch(approvalChime);
  return (
    <>
      <OsPermissionBanner id="notifications" />
      <NotificationInvite />
      <NativeNotificationStatusRow />
      <CompactRow label={t("settings.approvalChime.title")} rowId="approvalChime">
        <Switch checked={chime} aria-label={t("settings.approvalChime.title")} onClick={() => approvalChime.set(!chime)} />
      </CompactRow>
    </>
  );
}

/** Permissions > Privacy (#4457; it sat on Notifications): blocked people,
 * and on an organization server read receipts, presence and reports.
 * `privacy` is the organization server's Privacy section. A person alone on
 * their server (src/lib/server-alone.ts) has nobody to block and no reports
 * to review: the rows show only when someone was blocked before. A server
 * with other people keeps it all. */
export function PrivacyRows({ privacy = false }: { privacy?: boolean }) {
  const blocked = useBlockedPeople();
  const alone = useServerAlone();
  if (alone && blocked.length === 0) return null;
  return (
    <>
      {privacy && <PrivacySettings />}
      <BlockedPeopleRow />
      {!alone && <ReportsRow />}
    </>
  );
}

/** General > Notifications > More notifications (#4457): the per-person
 * daily budget and quiet hours (#2695) show everywhere (solo:
 * /api/me/signals). `organization`: the server is an organization's (#4360):
 * only then does a line name it. */
export function NotificationSettings({ organization = false }: { organization?: boolean }) {
  const persistent = useLocalSwitch(persistentNotifications);
  const badge = useLocalSwitch(dockBadge);
  const connection = useLocalSwitch(connectionNotices);
  const bots = useLocalSwitch(notifyBots);
  const people = useLocalSwitch(notifyPeople);
  const groups = useLocalSwitch(notifyGroups);
  const approvals = useLocalSwitch(notifyApprovals);
  return (
    <>
      <SettingsGroup title={t("settings.group.notificationTypes")} groupId="notificationTypes">
        <CompactRow label={t("settings.notifications.types.bots")} rowId="notifyBots">
          <Switch checked={bots} aria-label={t("settings.notifications.types.bots")} onClick={() => notifyBots.set(!bots)} />
        </CompactRow>
        <CompactRow label={t("settings.notifications.types.people")} rowId="notifyPeople">
          <Switch checked={people} aria-label={t("settings.notifications.types.people")} onClick={() => notifyPeople.set(!people)} />
        </CompactRow>
        <CompactRow label={t("settings.notifications.types.groups")} rowId="notifyGroups">
          <Switch checked={groups} aria-label={t("settings.notifications.types.groups")} onClick={() => notifyGroups.set(!groups)} />
        </CompactRow>
        <CompactRow label={t("settings.notifications.types.approvals")} rowId="notifyApprovals">
          <Switch checked={approvals} aria-label={t("settings.notifications.types.approvals")} onClick={() => notifyApprovals.set(!approvals)} />
        </CompactRow>
      </SettingsGroup>
      <SignalSettings organization={organization} />
      {/* #3432: « Ce que je reçois », beside the budget and quiet hours */}
      <ProactiveReceiveSettings />
      <SettingsGroup title={t("settings.group.alerts")} groupId="alerts">
        <SoundRow />
        <SoundVolumeRow />
        <DescribedRow label={t("settings.notifications.persistent.title")} description={t("settings.notifications.persistent.mac")} rowId="persistentNotifications">
          <Switch checked={persistent} aria-label={t("settings.notifications.persistent.title")} onClick={() => persistentNotifications.set(!persistent)} />
        </DescribedRow>
        <CompactRow label={t("settings.notifications.badge.title")} rowId="dockBadge">
          <Switch checked={badge} aria-label={t("settings.notifications.badge.title")} onClick={() => dockBadge.set(!badge)} />
        </CompactRow>
        <DescribedRow label={t("settings.connectionNotices.title")} description={t(organization ? "settings.connectionNotices.description" : "settings.connectionNotices.descriptionSolo")} rowId="connectionNotices">
          <Switch checked={connection} aria-label={t("settings.connectionNotices.title")} onClick={() => connectionNotices.set(!connection)} />
        </DescribedRow>
        <NudgesRow />
      </SettingsGroup>
    </>
  );
}
