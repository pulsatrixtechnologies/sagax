// My profile's banner and its round buttons (My profile v2, lot 1 [M-20261207-034, M-20261207-041], lot 3
// [M-20261207-034]). The banner is a person's (PersonBanner, the bot page's ProfileBanner in the skin's colour); a
// colleague's page draws the same bar with Close alone (ColleagueProfilePage.tsx). On My profile the buttons are the
// bot's banner button (the same icon, the same picker), then the gear, which opens the profile's own settings window
// (never Sagax's settings: those stay in the account menu), then Close. The pencil is gone.
import { useRef, useState, type CSSProperties, type ReactNode, type RefObject } from "react";
import { Images, Settings } from "lucide-react";

import { saveProfileCard, useAchievements } from "@/lib/achievements";
import { CIRCLE_CLOSE_BUTTON, CIRCLE_ICON } from "@/lib/circle-button";
import { t } from "@/lib/i18n";
import { useStoreDispatch } from "@/state/store-selector";
import type { BotBannerFields } from "../../../../shared/bot-banner";
import type { ProfileCardPatch } from "../../../../shared/profile-card";
import { useCaptionChrome } from "../../DesktopCapabilities";
import { BotBannerEditPanel } from "../../bot-profile/BotBannerEditPanel";
import { PersonBanner } from "../../PersonBanner";
import { WindowCloseButton } from "../../WindowCloseButton";

/** The banner's height; the buttons' row is pulled back up over it by the same measure. */
const BANNER_HEIGHT = "h-[150px]";

/** A person's banner and, floating at its top right, its round buttons, Close last. The banner is the window's drag
 * handle and scrolls away with the page, as the bot page's does; only the buttons take the pointer. */
export function ProfileBannerBar({ onClose, banner, children }: { onClose: () => void; banner?: BotBannerFields; children?: ReactNode }) {
  const { dragProps, noDragStyle, controlsShiftStyle } = useCaptionChrome();
  const { style: dragStyle, ...dragRest } = dragProps as { style?: CSSProperties } & { [key: `data-${string}`]: string | undefined };
  return (
    <>
      <PersonBanner data-my-profile-banner="" {...dragRest} fields={banner} heightClass={BANNER_HEIGHT} style={dragStyle} />
      <div data-my-profile-banner-bar="" className="pointer-events-none sticky top-0 z-20 -mt-[150px] mb-[calc(150px-var(--app-topbar-height))] flex h-(--app-topbar-height) shrink-0 items-center justify-end bg-transparent px-3">
        <div className="pointer-events-auto flex shrink-0 items-center gap-2" style={controlsShiftStyle ?? noDragStyle}>
          {children}
          <WindowCloseButton onClose={onClose} place="relative shrink-0" data-my-profile-close="" />
        </div>
      </div>
    </>
  );
}

/** The bot's banner button, on the person's banner: the same icon and the same picker. Generate is not offered. A
 * person has no generate route, and a control that cannot work is not shown. */
function MyProfileBannerEdit({ fields }: { fields: BotBannerFields }) {
  const [open, setOpen] = useState(false);
  const editRef = useRef<HTMLButtonElement>(null);
  const label = t("botProfile.banner.edit");
  return (
    <>
      <button
        ref={editRef}
        type="button"
        data-my-profile-banner-edit=""
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={label}
        title={label}
        onClick={() => setOpen((current) => !current)}
        className={CIRCLE_CLOSE_BUTTON}
      >
        <Images {...CIRCLE_ICON} aria-hidden="true" />
      </button>
      <BotBannerEditPanel
        subject={{ fields, introKey: "myProfile.banner.intro" }}
        open={open}
        onOpenChange={setOpen}
        anchorRef={editRef as RefObject<HTMLElement | null>}
        onPatch={(patch) => { void saveProfileCard({ banner: patch as ProfileCardPatch["banner"] }); }}
      />
    </>
  );
}

/** My profile's banner: the banner button, then the gear (the profile settings window, only where the server keeps
 * the card settings it holds), then Close. */
export function MyProfileBanner({ onClose }: { onClose: () => void }) {
  const dispatch = useStoreDispatch();
  const { status, snapshot } = useAchievements();
  const label = t("myProfile.settings.title");
  const fields = snapshot?.card?.banner ?? {};
  const editable = status !== "unavailable";
  return (
    <ProfileBannerBar onClose={onClose} banner={fields}>
      {editable && <MyProfileBannerEdit fields={fields} />}
      {editable && (
        <button type="button" data-my-profile-settings="" onClick={() => dispatch({ type: "showProfile", view: "profile-edit" })} aria-label={label} title={label} className={CIRCLE_CLOSE_BUTTON}>
          <Settings {...CIRCLE_ICON} aria-hidden="true" />
        </button>
      )}
    </ProfileBannerBar>
  );
}
