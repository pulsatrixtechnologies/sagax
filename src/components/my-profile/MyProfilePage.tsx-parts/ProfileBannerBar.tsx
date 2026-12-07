// My profile's banner and its round buttons (My profile v2, lot 1 [M-20261207-034, M-20261207-041]). The banner is a
// person's (PersonBanner, the bot page's ProfileBanner in the skin's colour); a colleague's page draws the same bar with
// Close alone (ColleagueProfilePage.tsx). On My profile the buttons are the gear, which opens the profile's own
// settings window (never Sagax's settings: those stay in the account menu), then Close. The pencil is gone; the
// banner's own button (the bot's banner icon and its picker) takes its place in its lot.
import type { CSSProperties, ReactNode } from "react";
import { Settings } from "lucide-react";

import { useAchievements } from "@/lib/achievements";
import { CIRCLE_CLOSE_BUTTON, CIRCLE_ICON } from "@/lib/circle-button";
import { t } from "@/lib/i18n";
import { useStoreDispatch } from "@/state/store-selector";
import { useCaptionChrome } from "../../DesktopCapabilities";
import { PersonBanner } from "../../PersonBanner";
import { WindowCloseButton } from "../../WindowCloseButton";

/** The banner's height; the buttons' row is pulled back up over it by the same measure. */
const BANNER_HEIGHT = "h-[150px]";

/** A person's banner and, floating at its top right, its round buttons, Close last. The banner is the window's drag
 * handle and scrolls away with the page, as the bot page's does; only the buttons take the pointer. */
export function ProfileBannerBar({ onClose, children }: { onClose: () => void; children?: ReactNode }) {
  const { dragProps, noDragStyle, controlsShiftStyle } = useCaptionChrome();
  const { style: dragStyle, ...dragRest } = dragProps as { style?: CSSProperties } & { [key: `data-${string}`]: string | undefined };
  return (
    <>
      <PersonBanner data-my-profile-banner="" {...dragRest} heightClass={BANNER_HEIGHT} style={dragStyle} />
      <div data-my-profile-banner-bar="" className="pointer-events-none sticky top-0 z-20 -mt-[150px] mb-[calc(150px-var(--app-topbar-height))] flex h-(--app-topbar-height) shrink-0 items-center justify-end bg-transparent px-3">
        <div className="pointer-events-auto flex shrink-0 items-center gap-2" style={controlsShiftStyle ?? noDragStyle}>
          {children}
          <WindowCloseButton onClose={onClose} place="relative shrink-0" data-my-profile-close="" />
        </div>
      </div>
    </>
  );
}

/** My profile's banner: the gear (the profile settings window, only where the server keeps the card settings it
 * holds), then Close. */
export function MyProfileBanner({ onClose }: { onClose: () => void }) {
  const dispatch = useStoreDispatch();
  const { status } = useAchievements();
  const label = t("myProfile.settings.title");
  return (
    <ProfileBannerBar onClose={onClose}>
      {/* the banner's own button comes here with its lot, before the gear */}
      {status !== "unavailable" && (
        <button type="button" data-my-profile-settings="" onClick={() => dispatch({ type: "showProfile", view: "profile-edit" })} aria-label={label} title={label} className={CIRCLE_CLOSE_BUTTON}>
          <Settings {...CIRCLE_ICON} aria-hidden="true" />
        </button>
      )}
    </ProfileBannerBar>
  );
}
