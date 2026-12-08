// My profile's General tab (My profile v2, lot 1 and lot 6 [M-20261207-034, M-20261207-056]): the showcase
// (the level card inside it), then My team and My computers, each section as it was on the profile's page
// (profile-sections.tsx). What shows is src/lib/my-profile.ts.
import type { ReactNode } from "react";

import type { AchievementSnapshot } from "../../../../shared/achievements";
import { profileTabSections, type ProfileSection } from "@/lib/my-profile";
import { useProfileSummary } from "@/lib/profile-summary";
import { PageBody } from "../../content-page";
import { Showcase } from "../showcase/Showcase";
import { ComputersSection, TeamSection, type OpenProfileView } from "../profile-sections";

export function GeneralTab({ organization, snapshot, remoteClient, onOpen }: {
  organization: boolean;
  snapshot: AchievementSnapshot | null;
  remoteClient: boolean;
  onOpen: OpenProfileView;
}) {
  const summary = useProfileSummary();
  const sections = profileTabSections("general", { remoteClient, achievementsReady: snapshot !== null });
  const draw: Partial<Record<ProfileSection, () => ReactNode>> = {
    team: () => <TeamSection key="team" organization={organization} onOpen={onOpen} />,
    computers: () => <ComputersSection key="computers" organization={organization} summary={summary} onOpen={onOpen} />,
  };
  return (
    <>
      {snapshot && sections.includes("level") && <Showcase snapshot={snapshot} />}
      {/* 24px between the showcase and the first section, as between two sections */}
      <div className="mt-3">
        <PageBody data-my-profile-sections="">
          {sections.map((section) => draw[section]?.())}
        </PageBody>
      </div>
    </>
  );
}
