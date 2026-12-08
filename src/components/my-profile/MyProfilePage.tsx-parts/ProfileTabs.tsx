// My profile's tabs (My profile v2, lot 1 [M-20261207-034, M-20261207-037]): the bot page's pill tabs (the shared
// PillTabs and its place under the head), General, Achievements, Routines, Knowledge. A tab
// switches in place (showProfileTab): the right panels stay as they are, as on a bot page. Which tabs show is
// src/lib/my-profile.ts.
import type { ReactNode } from "react";

import type { ProfileTab } from "@/lib/my-profile";
import { t } from "@/lib/i18n";
import type { LocaleKey } from "@/locales";
import { PillTabs } from "../../PillTabs";

const TAB_LABEL: Record<ProfileTab, LocaleKey> = {
  general: "myProfile.tab.general",
  achievements: "myProfile.tab.achievements",
  routines: "myProfile.tab.routines",
  knowledge: "myProfile.tab.knowledge",
  analytics: "myProfile.tab.analytics",
};

export function ProfileTabs({ tabs, tab, onTab }: { tabs: readonly ProfileTab[]; tab: ProfileTab; onTab: (tab: ProfileTab) => void }) {
  return (
    <div className="mt-4 flex items-start px-1">
      <PillTabs
        tabs={tabs}
        tab={tab}
        // the tab on screen stays as it is: a second click never resets its page
        onTab={(next) => { if (next !== tab) onTab(next); }}
        idPrefix="my-profile"
        ariaLabel={t("myProfile.tabsAria")}
        data-my-profile-tabs=""
        className="flex-1"
        label={(id) => t(TAB_LABEL[id])}
        tabAttributes={(id) => ({ "data-my-profile-tab": id })}
      />
    </div>
  );
}

/** The panel of the tab on screen, named by its tab. */
export function ProfileTabPanel({ tab, children }: { tab: ProfileTab; children: ReactNode }) {
  return (
    <div id={`my-profile-panel-${tab}`} role="tabpanel" aria-labelledby={`my-profile-tab-${tab}`} data-my-profile-panel={tab} className="flex min-w-0 flex-col">
      {children}
    </div>
  );
}
