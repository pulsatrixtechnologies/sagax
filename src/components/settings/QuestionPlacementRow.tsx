import { dockQuestions } from "@/lib/compact-positions";
import { t } from "@/lib/i18n";
import { CompactRow, PillSelect } from "../SettingsPrimitives";

export function QuestionPlacementRow() {
  const label = t("settings.dockQuestions.title");
  const docked = t("settings.dockQuestions.docked");
  const inline = t("settings.dockQuestions.inline");
  return (
    <CompactRow label={label} rowId="dockQuestions" keywords={`${docked} ${inline}`}>
      <PillSelect value={dockQuestions.use()} ariaLabel={label} onChange={dockQuestions.set}
        options={[{ value: "on", label: docked }, { value: "off", label: inline }]} />
    </CompactRow>
  );
}
