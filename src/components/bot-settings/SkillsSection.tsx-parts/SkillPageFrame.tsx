import { BotPageModal } from "../../bot-profile/BotPageModal";
import { PanelPage, type PanelPageProps } from "../PanelPage";

// The same skill flows live in a panel in settings and a dialog on Knowledge.
export function SkillPageFrame({ modal, ...props }: PanelPageProps & { modal?: boolean }) {
  if (!modal) return <PanelPage {...props} />;
  const review = props["data-skill-review-page"] !== undefined;
  return (
    <BotPageModal id={review ? "skill-review" : "skill-editor"} title={props.name}
      onClose={props.onBack} size="large" footer={props.footer}>
      <div data-skill-editor-page={props["data-skill-editor-page"]} data-skill-review-page={props["data-skill-review-page"]}
        className="flex flex-col">{props.children}</div>
    </BotPageModal>
  );
}
