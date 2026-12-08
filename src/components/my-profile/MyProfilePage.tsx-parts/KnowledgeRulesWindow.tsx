// The Knowledge tab's rules window (My profile v2, lot 11 [M-20261207-056, D-20261207-047]): the custom rules every
// bot follows, and the approval rules the person already has. Both editors already exist. This window holds them.
// It is not a profile view, so the view table shared with the phone does not change.
import { t } from "@/lib/i18n";
import { CustomRulesCard } from "../../bot-settings/CustomRulesCard";
import { BotPageModal } from "../../bot-profile/BotPageModal";
import { MyApprovalRules } from "../../settings/MyApprovalRules";

export function KnowledgeRulesWindow({ onClose }: { onClose: () => void }) {
  return (
    <BotPageModal id="my-profile-rules" title={t("myProfile.knowledge.rules")} description={t("myProfile.knowledge.rulesWindow")} size="large" onClose={onClose}>
      <CustomRulesCard />
      <MyApprovalRules />
    </BotPageModal>
  );
}
