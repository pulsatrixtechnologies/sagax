import { shownProfilePhoto } from "@/lib/person-avatars";
import { shallowEqual, useStoreSelector } from "@/state/store-selector";
import { profileInitials, profileLabel } from "../SidebarProfileMenu";

/** The person on the profile and its pill, as the account row names them.
 * The photo is their Perspicax picture, else a PNG or JPEG data URL. */
export function useProfilePerson() {
  const person = useStoreSelector((state) => ({
    name: state.config?.profile?.name?.trim() || state.config?.viewer?.name?.trim(),
    email: state.config?.profile?.email?.trim() || state.config?.viewer?.email?.trim(),
    avatarUrl: shownProfilePhoto(state.config),
  }), shallowEqual);
  return { name: profileLabel(person), initials: profileInitials(person), avatarUrl: person.avatarUrl };
}
