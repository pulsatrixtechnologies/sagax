// The ONE wrapper a view of My profile draws its frame with (#6181, for every page lot of #6129): ProfileViewFrame,
// and the hook a page names its own back step with (useProfileInnerBack). The recipe of a page lot is the doc
// comment of ProfileViewFrame below. MyProfileHost provides what the wrapper reads (ProfileHostContext), and
// MyProfileHost.framed.dom.test.ts checks every slot: one marked `framedSlot` draws exactly this frame and no bar of
// the host, any other the host's bar and no frame.
import { createContext, useContext, useEffect, useRef, type ReactNode } from "react";

import { profileViewParent, type ProfileViewName } from "@/lib/profile-views";
import { currentProfileView } from "@/state/store/reduce-profile";
import { useStoreDispatch, useStoreSelector } from "@/state/store-selector";
import { ProfileFrame } from "./ProfileFrame";
import type { ProfileViewContext } from "./profile-view-context";

/** What the host gives the view on screen (MyProfileHost provides it); null outside My profile. */
export const ProfileHostContext = createContext<ProfileViewContext | null>(null);

/** The shared frame of one view of My profile. A page lot does these three things and nothing else (no wrapper of
 * its own, nothing added to MyProfileHost, no list of framed views to edit):
 *
 * 1. In profile-view-slots.tsx, its view's entry becomes
 *    `"my-view": framedSlot((context) => <ProfileViewFrame view="my-view" label={t("...")}><MyPage /></ProfileViewFrame>)`.
 * 2. Every view of one family (Routines: the List, the Calendar, the Run logs) uses this wrapper with the same page
 *    component as its child, so moving between them keeps the page mounted, with its filters and its search.
 * 3. A page with a detail opened in place or a side panel names its own back step, anywhere inside:
 *    `useProfileInnerBack(() => { if (!open) return false; close(); return true; })`.
 *    Escape and Cmd+[ then close that detail first, and leave the view only when nothing was open.
 *
 * The wrapper wires ProfileFrame from the view table and the host: the round back goes to the view's parent
 * (src/lib/profile-views.ts) and names the profile when that parent is the profile; the pill opens the profile; the
 * round close goes back to the chat (the host's close) unless the view passes its own `onClose`; the view's own back
 * step is the one the host holds (`innerBack`). */
export function ProfileViewFrame({ view, label, banner, onClose, children }: {
  /** The view's name in the view table: its parent decides where back goes. */
  view: ProfileViewName;
  /** The view's title, the frame's accessible name. */
  label: string;
  /** The profile itself: its banner, in place of the top bar. */
  banner?: ReactNode;
  /** The view's own way out, when the round close is not "back to the chat" (Routines: the Team map it opened from). */
  onClose?: () => void;
  children: ReactNode;
}) {
  const dispatch = useStoreDispatch();
  const host = useContext(ProfileHostContext);
  const step = host?.innerBack;
  return (
    <ProfileFrame
      view={view}
      label={label}
      backToProfile={profileViewParent(view) === "profile"}
      onBack={() => dispatch({ type: "profileBack" })}
      onProfile={() => dispatch({ type: "showProfile" })}
      onClose={onClose ?? host?.close ?? (() => dispatch({ type: "showChat" }))}
      innerBack={() => step?.current?.() ?? false}
      banner={banner}
    >
      {children}
    </ProfileFrame>
  );
}

/** A page inside ProfileViewFrame names its own back step: `step` closes what is open in place (a detail, a side
 * panel) and answers true, or answers false when nothing was open. Escape and Cmd+[ try it before they go back one
 * view. The step lasts while the page is mounted, across the views of its family; outside My profile it does nothing. */
export function useProfileInnerBack(step: () => boolean): void {
  const slot = useContext(ProfileHostContext)?.innerBack;
  // the host clears the step when the view changes: a page that stays mounted names it again
  const view = useStoreSelector(currentProfileView);
  const latest = useRef(step);
  latest.current = step;
  useEffect(() => {
    if (!slot) return;
    const own = () => latest.current();
    slot.current = own;
    return () => { if (slot.current === own) slot.current = null; };
  }, [slot, view]);
}
