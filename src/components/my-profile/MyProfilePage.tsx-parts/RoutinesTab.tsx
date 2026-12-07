// My profile's Routines tab (My profile v2, lot 1 [M-20261207-034]): the week's digest that was the profile page's
// Routines section (profile-sections.tsx), its pill opening the whole Routines view.
import { PageBody } from "../../content-page";
import { RoutinesSection, type OpenProfileView } from "../profile-sections";

export function RoutinesTab({ onOpen }: { onOpen: OpenProfileView }) {
  return (
    <PageBody data-my-profile-sections="">
      <RoutinesSection onOpen={onOpen} />
    </PageBody>
  );
}
