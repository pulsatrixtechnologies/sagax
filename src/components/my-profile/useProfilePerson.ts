import { shallowEqual, useStoreSelector } from "@/state/store-selector";
import { profileInitials, profileLabel } from "../SidebarProfileMenu";

/** The person on the profile and its pill, as the account row names them. */
export function useProfilePerson() {
  const person = useStoreSelector((state) => ({
    name: state.config?.profile?.name?.trim() || state.config?.viewer?.name?.trim(),
    email: state.config?.profile?.email?.trim() || state.config?.viewer?.email?.trim(),
    avatarUrl: state.config?.profile?.avatarUrl,
  }), shallowEqual);
  return { name: profileLabel(person), initials: profileInitials(person), avatarUrl: person.avatarUrl };
}
