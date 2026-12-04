// My profile (#6129): while its switch is on (src/lib/feature-flags.ts
// profilePageEnabled), every view of the profile shows here, in the main
// column beside the unchanged sidebar (src/App.tsx-parts/ShellLayout.tsx),
// whichever way it was opened: the My profile row, the palette, an address,
// or a Tools page's own action from any caller.
//
// The frame's three controls follow the view table (src/lib/profile-views.ts):
// the round back goes to the view's parent, the centred pill (the person's
// photo and name only) opens the profile, and the round close goes back to
// the chat, as the pages do today. Escape and Cmd+[ follow pageKeyAction: a
// view's own step first, then back one view; Escape on the profile closes.
// A page that answers those keys itself still does, until its lot.
//
// Lot L1 (#6130) draws the bar from the app's existing pieces; the shared
// page blocks (lot L2, ProfileFrame) take its place. Each view's own page
// comes with its lot (profile-view-slots.tsx): a view whose lot has landed
// draws itself inside the shared frame (ProfileViewFrame, a "framed" slot), so
// the host draws no bar for it and the frame alone answers Escape and Cmd+[,
// with the view's own back step the host holds (ProfileHostContext).
import { useCallback, useEffect, useRef, type KeyboardEvent } from "react";
import { ChevronLeft } from "lucide-react";

import { pageKeyAction, shortcutBackLabel } from "@/lib/back-shortcut";
import { CIRCLE_CLOSE_BUTTON, CIRCLE_ICON } from "@/lib/circle-button";
import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import { profileViewDepth, profileViewParent, type ProfileViewName } from "@/lib/profile-views";
import { currentProfileView } from "@/state/store/reduce-profile";
import { shallowEqual, useStoreDispatch, useStoreSelector } from "@/state/store-selector";
import { CHAT_PILL_AVATAR_PX, CHAT_PILL_CLASS, CHAT_PILL_HOVER, PillName } from "../BotHeaderPill";
import { ChatHeaderBar } from "../ChatHeaderBar";
import { useCaptionChrome } from "../DesktopCapabilities";
import { PersonAvatar } from "../MessageAuthor";
import { profileInitials, profileLabel } from "../SidebarProfileMenu";
import { WindowCloseButton } from "../WindowCloseButton";
import { PROFILE_VIEW_SLOTS, type ProfileViewContext } from "./profile-view-slots";
import { ProfileHostContext } from "./ProfileViewFrame";

/** The person on the pill, as the account row names them. */
function usePillPerson(): { name: string; initials: string; avatarUrl?: string } {
  const person = useStoreSelector((current) => ({
    name: current.config?.profile?.name?.trim() || current.config?.viewer?.name?.trim(),
    email: current.config?.profile?.email?.trim() || current.config?.viewer?.email?.trim(),
    avatarUrl: current.config?.profile?.avatarUrl,
  }), shallowEqual);
  return { name: profileLabel(person), initials: profileInitials(person), ...(person.avatarUrl ? { avatarUrl: person.avatarUrl } : {}) };
}

function ProfileHostBar({ view, onBack, onProfile, onClose }: { view: ProfileViewName; onBack: () => void; onProfile: () => void; onClose: () => void }) {
  const { noDragStyle } = useCaptionChrome();
  const person = usePillPerson();
  const back = t("breadcrumb.back");
  const atProfile = view === "profile";
  return (
    <div className="relative h-[52px] shrink-0">
      <ChatHeaderBar
        data-my-profile-bar=""
        start={profileViewParent(view) ? (
          <button type="button" data-my-profile-back="" onClick={onBack} aria-label={back} title={`${back} (${shortcutBackLabel()})`} className={CIRCLE_CLOSE_BUTTON} style={noDragStyle}>
            <ChevronLeft {...CIRCLE_ICON} aria-hidden="true" />
          </button>
        ) : undefined}
        center={atProfile ? undefined : (
          <button type="button" data-my-profile-pill="" onClick={onProfile} aria-label={t("myProfile.open")} title={t("myProfile.open")} className={cn(CHAT_PILL_CLASS, CHAT_PILL_HOVER)} style={noDragStyle}>
            <PersonAvatar avatarUrl={person.avatarUrl} initials={person.initials} size={CHAT_PILL_AVATAR_PX} />
            <PillName name={person.name} />
          </button>
        )}
      >
        <WindowCloseButton onClose={onClose} place="relative shrink-0" data-my-profile-close="" />
      </ChatHeaderBar>
    </div>
  );
}

export function MyProfileHost({ organization, onRoutinesBack, onOpenRoom }: {
  /** The server is linked to a Perspicax organization. */
  organization: boolean;
  /** Routines' own back (today's page: the chat, or the Team map it came from). */
  onRoutinesBack: () => void;
  onOpenRoom: (id: string) => void;
}) {
  const dispatch = useStoreDispatch();
  const view = useStoreSelector(currentProfileView) ?? "profile";
  const slot = PROFILE_VIEW_SLOTS[view];
  const framed = slot.framed === true;
  const hostRef = useRef<HTMLDivElement>(null);
  const innerBack = useRef<(() => boolean) | null>(null);
  const close = useCallback(() => dispatch({ type: "showChat" }), [dispatch]);
  const back = useCallback(() => dispatch({ type: "profileBack" }), [dispatch]);
  const toProfile = useCallback(() => dispatch({ type: "showProfile" }), [dispatch]);

  // Keys reach the frame at once; a page that took focus inside it keeps it.
  // A view's own back step belongs to that view only.
  useEffect(() => {
    const host = hostRef.current;
    // A framed view: the frame itself takes the keys.
    if (host && !host.contains(document.activeElement)) (host.querySelector<HTMLElement>("[data-profile-frame]") ?? host).focus({ preventScroll: true });
    return () => { innerBack.current = null; };
  }, [view]);

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.defaultPrevented) return;
    const action = pageKeyAction(event, { depth: profileViewDepth(view), innerBack: () => innerBack.current?.() ?? false });
    if (!action) return;
    event.preventDefault();
    if (action === "back") back();
    else if (action === "close") close();
  };

  const context: ProfileViewContext = { organization, close, onRoutinesBack, onOpenRoom, innerBack };
  return (
    <div
      ref={hostRef}
      tabIndex={-1}
      data-my-profile=""
      data-my-profile-view={view}
      onKeyDown={framed ? undefined : onKeyDown}
      className="relative flex h-full min-w-0 flex-1 flex-col bg-app outline-none"
    >
      {!framed && <ProfileHostBar view={view} onBack={back} onProfile={toProfile} onClose={close} />}
      <div data-my-profile-body="" className="flex min-h-0 flex-1 flex-col">
        <ProfileHostContext value={context}>{slot(context)}</ProfileHostContext>
      </div>
    </div>
  );
}
