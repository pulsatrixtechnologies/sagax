import { Pin, PinOff } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { currentDraftText } from "@/lib/drafts";
import { t } from "@/lib/i18n";
import { api } from "@/state/store/api";
import type { PlusMenuItem } from "../ComposerControls";

const path = "/api/me/preferences?view=promptPins";

const refreshMs = 30_000;

/** Reuse the viewer's list on quick reopens. Typing neither rerenders the bar nor
 * sends draft changes. Only the explicit pin action posts any text. */
export function usePromptPins(draftId: string, edit: (text: string) => void, fail: (message: string) => void) {
  const [open, setOpen] = useState(false);
  const [pins, setPins] = useState<string[]>([]);
  const freshUntil = useRef(0);
  const revision = useRef(0);
  const accept = (rows: string[]) => {
    if (!Array.isArray(rows)) throw new Error("Invalid prompt pins");
    freshUntil.current = Date.now() + refreshMs;
    setPins(rows);
  };
  useEffect(() => {
    if (!open || Date.now() < freshUntil.current) return;
    let live = true;
    const start = revision.current;
    void api<string[]>(path).then(rows => {
      if (live && start === revision.current) accept(rows);
    }).catch(() => { if (live && start === revision.current) fail(t("recordCard.edit.saveFailed")); });
    return () => { live = false; };
  }, [open, fail]);
  const text = open ? currentDraftText(draftId) : "";
  const pinned = pins.includes(text);
  const items: PlusMenuItem[] = [];
  if (text.trim()) items.push({
    id: "pin-prompt", label: t(pinned ? "attention.unpin" : "attention.pin"),
    icon: pinned ? <PinOff size={16} /> : <Pin size={16} />,
    onSelect: () => {
      const write = ++revision.current;
      void api<string[]>(path, { method: "PATCH", body: JSON.stringify({ text, pinned: !pinned }) })
        .then(rows => { if (write === revision.current) accept(rows); })
        .catch(() => { freshUntil.current = 0; fail(t("recordCard.edit.saveFailed")); });
    },
  });
  pins.forEach((pin, index) => {
    if (pin === text) return;
    items.push({
      id: "prompt-" + index, label: pin, icon: <Pin size={16} />,
      onSelect: () => edit([currentDraftText(draftId), pin].filter(Boolean).join("\n")),
    });
  });
  return { items, open, setOpen };
}
