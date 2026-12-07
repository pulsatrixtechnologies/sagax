// My profile's settings window (My profile v2, lot 1 [M-20261207-041]): the profile's gear opens it over the profile,
// in the bot page's dialog shell (BotPageModal); it holds the profile's own settings, never Sagax's, which stay in the
// account menu. Its body is EditProfileBody (the card preview, then the card and unlock settings of CardSettings.tsx).
// It is the `profile-edit` view: `#achievements/settings` and the Achievements view's "Card settings" open it too, and
// closing it goes back to the profile on the tab it was opened from.
import { t } from "@/lib/i18n";
import { BotPageModal } from "../../bot-profile/BotPageModal";
import { EditProfileBody } from "../EditProfilePage";

export function ProfileSettingsWindow({ onClose }: { onClose: () => void }) {
  return (
    <BotPageModal id="my-profile-settings" title={t("myProfile.settings.title")} description={t("myProfile.settings.subtitle")} onClose={onClose}>
      <EditProfileBody />
    </BotPageModal>
  );
}
