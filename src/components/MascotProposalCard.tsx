import { useState } from "react";
import { Check } from "lucide-react";
import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import { mascotPresetLabel } from "@/lib/colour-presets";
import { choiceLabel, pickedLook, ideaKey, type MascotProposal } from "../../shared/mascot-proposal";
import { ShapeMascot } from "./ShapeMascot";
import { completeMascotLook, engineLookOf } from "../../shared/mascot-look";
import { CHARACTER_SKINS, skinPreview } from "./floating-bots/skin-catalog";
import { CHARACTER_LABEL, OWL_SKIN_LABEL, MATERIAL_LABEL } from "./floating-bots/mascot-look-labels";
import { QuestionSheet, SheetSend } from "./QuestionSheet";

export function MascotProposalCard({ proposal, answer, onAnswer, embedded, targetName }: {
  proposal: MascotProposal;
  targetName?: string;
  answer?: string;
  onAnswer: (choice: string) => Promise<void>;
  embedded?: boolean;
}) {
  const [selected, select] = useState(0);
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  async function submit(choice: string) {
    if (saving || answer) return;
    setSaving(true);
    setFailed(false);
    try {
      await onAnswer(choice);
    } catch {
      setFailed(true);
    } finally {
      setSaving(false);
    }
  }
  const title = t("appearance.ideas.title");
  return (
    <QuestionSheet ariaLabel={title} meta={targetName} title={answer ? undefined : title} settled={Boolean(answer)} embedded={embedded}>
      {answer === "keep" ? t("appearance.ideas.kept") : (
        <div className="grid grid-cols-3 gap-2">
          {proposal.ideas.map((idea, index) => {
            const key = ideaKey(idea);
            const picked = answer ? answer === key || answer === choiceLabel(idea) : selected === index;
            const character = idea.character ?? "shape";
            const look = completeMascotLook(pickedLook(idea));
            const skin = character === "owl" ? idea.mascotSkin ?? "none" : look.skins[character];
            return (
              <button key={key} type="button" aria-pressed={picked} disabled={saving || Boolean(answer)}
                className={cn("relative flex min-w-0 flex-col items-center rounded-xl border-2 bg-ink/5 p-2 text-xs", picked ? "border-accent" : "border-transparent", answer && !picked && "opacity-50")}
                onClick={() => select(index)}>
                {picked && <Check aria-hidden className="absolute end-2 top-2 size-4 rounded-full bg-accent p-0.5 text-accent-ink" />}
                {character === "shape" ? <>
                  <ShapeMascot shape={look.shape} color={idea.bodyColor ?? idea.color} skin={look.skins.shape} size={76} animated={false} detail="static" engineLook={engineLookOf(look)} avatarDef={look.avatarDef} label={null} />
                  <span className="font-semibold">{t(MATERIAL_LABEL[idea.material ?? "flat"])}</span>
                  <span className="text-ink-secondary">{look.skins.shape === "plain" ? idea.bodyColor ?? t(mascotPresetLabel(idea.color)) : t(CHARACTER_SKINS.shape.label[look.skins.shape]!) }</span>
                </> : <>
                  {skinPreview(character, skin, look, idea.color, 76)}
                  <span className="font-semibold">{t(CHARACTER_LABEL[character])}</span>
                  <span className="text-ink-secondary">{t(character === "owl" ? OWL_SKIN_LABEL[idea.mascotSkin ?? "none"] : CHARACTER_SKINS[character].label[skin]!)}</span>
                </>}
              </button>
            );
          })}
        </div>
      )}
      {!answer && <SheetSend disabled={saving} actions={[
        { label: t("appearance.ideas.more"), onClick: () => void submit("more") },
        { label: t("appearance.ideas.keep"), onClick: () => void submit("keep") },
        { label: t("appearance.ideas.take"), onClick: () => void submit(ideaKey(proposal.ideas[selected]!)) },
      ]} />}
      {failed && <p role="alert">{t("appearance.ideas.error")}</p>}
    </QuestionSheet>
  );
}
