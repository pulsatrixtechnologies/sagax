// D-20261226-002: a card whose yes covers its words (shared/wire.ts `wholeText`) keeps all its answers. While some of
// those words were never on screen, one line beside them says that "Always allow" will keep no rule; it folds away
// once every line was seen (src/lib/request-review.ts).
import { TriangleAlert } from "lucide-react";
import { t } from "@/lib/i18n";
import { useWordsLeft } from "@/lib/request-review";
import { REVEAL_SHELL_CLASS, useReveal } from "../MenuMotion";

export function KeepsNoRule({ messageId }: { messageId: string }) {
  const { shown, shellProps, exitProps } = useReveal(useWordsLeft(messageId));
  return (
    // always there, so a screen reader hears the line come; it takes no place while it is empty
    <div role="status" className="contents">
      {shown && (
        <div {...shellProps} {...exitProps} className={`${REVEAL_SHELL_CLASS} basis-full min-w-0`}>
          <div className="flex min-w-0 items-start gap-1.5 overflow-hidden text-[12.5px] leading-5 text-ink-secondary">
            <TriangleAlert size={13} aria-hidden="true" className="mt-[3.5px] shrink-0 text-warning" />
            <span className="min-w-0" data-keeps-no-rule="">{t("approval.keepsNoRule")}</span>
          </div>
        </div>
      )}
    </div>
  );
}
