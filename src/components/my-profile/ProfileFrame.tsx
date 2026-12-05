// My profile's frame (#6131; the approved mock-up version 12, D-20261202-016): every view of My profile is drawn in
// it, a page of the main column beside the sidebar, like the bot page: one scroller, a centred 920px column with 32px
// gutters (16px on a phone). Its top bar is the chat's (ChatHeaderBar), so it floats over the page as every chat's
// does: a round back at the left (up one view), the person's pill in the middle and the round close at the right
// (back to the chat). The pill shows the person's photo and name only, never the view's title, which the title row
// says once (M-20261201-011, M-20261201-012); it opens the profile. Escape and Cmd+[ follow the pages' rule
// (pageKeyAction): the view's own back step first (`innerBack`: a detail opened in place, a side panel), then back
// one view, and Escape on the profile itself closes. Inside, the shared blocks of
// content-page.tsx and profile-card.tsx wear the mock-up's look (PageLookProvider "profile"); a page drawn outside
// the frame keeps today's look.
import { useRef, type KeyboardEvent, type ReactNode } from "react";
import { ChevronLeft } from "lucide-react";

import { isBackShortcut, pageKeyAction } from "@/lib/back-shortcut";
import { CIRCLE_CLOSE_BUTTON, CIRCLE_ICON } from "@/lib/circle-button";
import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import { shallowEqual, useStoreSelector } from "@/state/store-selector";
import { CHAT_PILL_AVATAR_PX, CHAT_PILL_CLASS, CHAT_PILL_HOVER, PillName } from "../BotHeaderPill";
import { CHAT_UNDER_BAR_PAD, ChatHeaderBar } from "../ChatHeaderBar";
import { PageLookProvider, PageTopStrip } from "../content-page";
import { useCaptionChrome } from "../DesktopCapabilities";
import { PersonAvatar } from "../MessageAuthor";
import { profileInitials, profileLabel } from "../SidebarProfileMenu";
import { WindowCloseButton } from "../WindowCloseButton";

/** A popover of the frame is open (a "⋯" menu, a picker): its own Escape closes it first. */
function framePopoverOpen(root: HTMLElement | null): HTMLDetailsElement | true | null {
  if (!root) return null;
  const details = root.querySelector<HTMLDetailsElement>("details[open]");
  if (details) return details;
  return root.querySelector('[aria-haspopup]:not([aria-haspopup="false"])[aria-expanded="true"]') ? true : null;
}

export function ProfileFrame({ view, label, backToProfile = false, onBack, onProfile, onClose, innerBack, banner, children }: {
  /** The view's name in the view table (src/lib/profile-views.ts): `data-profile-view`, for tests and tours. */
  view: string;
  /** The view's title, the frame's accessible name. */
  label: string;
  /** Back goes to the profile itself, and says so; otherwise it goes to the view this one opened from. */
  backToProfile?: boolean;
  onBack: () => void;
  /** The pill: always opens the profile. */
  onProfile: () => void;
  /** The round close: back to the chat. */
  onClose: () => void;
  /** The view's own back step (a detail opened in place, a side panel): Escape and Cmd+[ try it before they go back
   * one view. It closes what is open and answers true, or answers false when nothing was open. */
  innerBack?: () => boolean;
  /** The profile itself: its banner, drawn full width at the top in place of the top bar (its own round buttons sit
   * on it). Escape there closes. */
  banner?: ReactNode;
  children: ReactNode;
}) {
  const rootRef = useRef<HTMLElement>(null);
  const who = useStoreSelector((state) => ({ profile: state.config?.profile, viewer: state.config?.viewer }), shallowEqual);
  const person = {
    name: who.profile?.name?.trim() || who.viewer?.name?.trim(),
    email: who.profile?.email?.trim() || who.viewer?.email?.trim(),
  };
  const name = profileLabel(person);
  const { dragProps, noDragStyle, controlsShiftStyle } = useCaptionChrome();
  const backLabel = backToProfile ? t("myProfile.frame.backToProfile") : t("myProfile.frame.back");

  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.defaultPrevented || event.nativeEvent.isComposing) return;
    // A confirmation rendered through a portal still bubbles through this
    // React tree. Let the focused dialog cancel before applying page shortcuts.
    if (event.target instanceof Element && event.target.closest('[aria-modal="true"]')) return;
    if (event.key !== "Escape" && !isBackShortcut(event.nativeEvent)) return;
    const popover = framePopoverOpen(rootRef.current);
    if (popover) {
      // a "⋯" menu (a <details>) closes here; an anchored one closes on its own dismiss hook
      if (popover !== true && event.key === "Escape") {
        event.preventDefault();
        popover.removeAttribute("open");
      }
      return;
    }
    // the view's own step is asked once, and only when no menu took the key
    const action = pageKeyAction(event.nativeEvent, { depth: banner ? 0 : 1, innerBack });
    if (!action) return;
    event.preventDefault();
    event.stopPropagation();
    if (action === "back") onBack();
    else if (action === "close") onClose();
  };

  return (
    <main
      ref={rootRef}
      tabIndex={-1}
      aria-label={label}
      data-profile-frame=""
      data-profile-view={view}
      onKeyDown={onKeyDown}
      className="relative flex h-full min-h-0 min-w-0 flex-1 flex-col bg-app text-ink outline-none"
    >
      <PageTopStrip />
      <PageLookProvider value="profile">
        <div className="relative flex min-h-0 flex-1 flex-col">
          {!banner && (
            <ChatHeaderBar
              {...dragProps}
              data-profile-frame-bar=""
              centerStyle={noDragStyle}
              start={(
                <button type="button" data-profile-frame-back="" onClick={onBack} aria-label={backLabel} title={backLabel} style={noDragStyle} className={CIRCLE_CLOSE_BUTTON}>
                  <ChevronLeft {...CIRCLE_ICON} aria-hidden="true" />
                </button>
              )}
              center={(
                <button type="button" data-profile-frame-pill="" onClick={onProfile} title={t("myProfile.frame.openProfile")} className={cn(CHAT_PILL_CLASS, CHAT_PILL_HOVER)}>
                  <span className="flex shrink-0 items-center">
                    <PersonAvatar avatarUrl={who.profile?.avatarUrl} initials={profileInitials(person)} size={CHAT_PILL_AVATAR_PX} />
                  </span>
                  <PillName name={name} />
                </button>
              )}
            >
              <div className="flex shrink-0 items-center" style={controlsShiftStyle}>
                <WindowCloseButton onClose={onClose} place="relative shrink-0" data-profile-frame-close="" />
              </div>
            </ChatHeaderBar>
          )}
          <div data-profile-frame-scroll="" className="content-card-body min-h-0 flex-1 overflow-y-auto overflow-x-hidden">
            {banner}
            <div data-profile-frame-column="" className={cn("@container/profile mx-auto flex w-full max-w-[920px] flex-col px-4 pb-12 sm:px-8", !banner && CHAT_UNDER_BAR_PAD)}>
              {children}
            </div>
          </div>
        </div>
      </PageLookProvider>
    </main>
  );
}
