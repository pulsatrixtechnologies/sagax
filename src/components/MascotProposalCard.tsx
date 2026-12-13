import { useState } from "react";
import { Check } from "lucide-react";
import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import { mascotPresetLabel } from "@/lib/colour-presets";
import { ideaKey, type MascotProposal } from "../../shared/mascot-proposal";
import { ShapeMascot } from "./ShapeMascot";
import { MATERIAL_LABEL } from "./floating-bots/mascot-look-labels";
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
            const picked = answer ? answer === key : selected === index;
            return (
              <button key={key} type="button" aria-pressed={picked} disabled={saving || Boolean(answer)}
                className={cn("relative flex min-w-0 flex-col items-center rounded-xl border-2 bg-ink/5 p-2 text-xs", picked ? "border-accent" : "border-transparent", answer && !picked && "opacity-50")}
                onClick={() => select(index)}>
                {picked && <Check aria-hidden className="absolute end-2 top-2 size-4 rounded-full bg-accent p-0.5 text-accent-ink" />}
                <ShapeMascot shape={idea.shape} color={idea.color} skin="plain" size={76} animated={false} detail="static" engineLook={{ material: idea.material }} label={null} />
                <span className="font-semibold">{t(MATERIAL_LABEL[idea.material])}</span>
                <span className="text-ink-secondary">{t(mascotPresetLabel(idea.color))}</span>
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
