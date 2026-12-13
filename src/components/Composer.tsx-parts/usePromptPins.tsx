import { Pin, PinOff } from "lucide-react";
import { useEffect, useState } from "react";
import { currentDraftText } from "@/lib/drafts";
import { t } from "@/lib/i18n";
import { api } from "@/state/store/api";
import type { PlusMenuItem } from "../ComposerControls";

const path = "/api/me/preferences?view=promptPins";

/** Read the field on menu open. Typing neither rerenders the bar nor
 * sends draft changes. Only the explicit pin action posts any text. */
export function usePromptPins(draftId: string, edit: (text: string) => void, fail: (message: string) => void) {
  const [open, setOpen] = useState(false);
  const [pins, setPins] = useState<string[]>([]);
  useEffect(() => {
    if (!open) return;
    let live = true;
    void api<string[]>(path).then(rows => {
      if (live && Array.isArray(rows)) setPins(rows);
    }).catch(() => { if (live) fail(t("recordCard.edit.saveFailed")); });
    return () => { live = false; };
  }, [open, draftId, fail]);
  const text = open ? currentDraftText(draftId) : "";
  const pinned = pins.includes(text);
  const items: PlusMenuItem[] = [];
  if (text.trim()) items.push({
    id: "pin-prompt", label: t(pinned ? "attention.unpin" : "attention.pin"),
    icon: pinned ? <PinOff size={16} /> : <Pin size={16} />,
    onSelect: () => {
      void api<string[]>(path, { method: "PATCH", body: JSON.stringify({ text, pinned: !pinned }) })
        .then(rows => { if (Array.isArray(rows)) setPins(rows); else fail(t("recordCard.edit.saveFailed")); })
        .catch(() => fail(t("recordCard.edit.saveFailed")));
    },
  });
  pins.forEach((pin, index) => {
    if (pin === text) return;
    items.push({
      id: "prompt-" + index, label: pin, icon: <Pin size={16} />,
      onSelect: () => edit([currentDraftText(draftId), pin].filter(Boolean).join("\n")),
    });
  });
  return { items, setOpen };
}
