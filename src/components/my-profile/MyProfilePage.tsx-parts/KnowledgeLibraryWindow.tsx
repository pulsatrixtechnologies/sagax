// The Knowledge tab's Library window (My profile v2, lot 12 [M-20261207-056]): the same list a person's Library
// tab already draws (LibraryTab.tsx). It is not a profile view, so the view table shared with the phone does not change.
import { t } from "@/lib/i18n";
import { PersonLibraryTab } from "../../bot-settings/LibraryTab";
import { BotPageModal } from "../../bot-profile/BotPageModal";

export function KnowledgeLibraryWindow({ personId, onClose }: { personId: string; onClose: () => void }) {
  return (
    <BotPageModal id="my-profile-library" title={t("personPanel.tab.library")} description={t("myProfile.knowledge.libraryWindow")} size="large" onClose={onClose}>
      <PersonLibraryTab personId={personId} emptyText={t("myProfile.knowledge.libraryEmpty")} />
    </BotPageModal>
  );
}
