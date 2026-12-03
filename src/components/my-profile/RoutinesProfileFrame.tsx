// Routines inside My profile's frame (#6181, lot L7): the List and the Run
// logs draw in the shared frame (ProfileFrame), where the Routines page wears
// the profile's look (RoutinesProfileView). The round back goes to the
// profile, the pill opens it, and the round close does what the page's own
// close did: back to the Team map when Routines opened from there, else the
// chat. So the page inside draws no close of its own.
import { t } from "@/lib/i18n";
import { useStoreDispatch } from "@/state/store-selector";
import { RoutinesPage } from "../lazy-screens";
import { ProfileFrame } from "./ProfileFrame";

export function RoutinesProfileFrame({ view, onClose, onOpenRoom }: {
  view: "routines" | "routines-logs";
  /** Routines' own way out (the Team map it opened from, else the chat). */
  onClose: () => void;
  onOpenRoom: (id: string) => void;
}) {
  const dispatch = useStoreDispatch();
  return (
    <ProfileFrame view={view} label={t("sidebar.nav.automations")} backToProfile onBack={() => dispatch({ type: "profileBack" })} onProfile={() => dispatch({ type: "showProfile" })} onClose={onClose}>
      <RoutinesPage fill onBack={onClose} onOpenRoom={onOpenRoom} />
    </ProfileFrame>
  );
}
