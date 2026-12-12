import { useLayoutEffect, useRef, useState } from "react";
import { Check, GripVertical } from "lucide-react";
import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import { getUiLayout, setUiLayout } from "@/lib/ui-layout/preference";
import type { UiLayoutV1 } from "@/lib/ui-layout/types";
import { MenuItem } from "./bot-settings/FilesSection";
import { MENU_ROW, MenuGlyph } from "./menu-look";
import { Switch } from "./SettingsPrimitives";
import type { PageAction } from "./PageToolbar";

export type BarLayout = NonNullable<UiLayoutV1["pageBar"]>;

function save(pageBar: BarLayout) {
  setUiLayout({ ...getUiLayout(), pageBar });
}

export function PageBarEditor({ items, layout, done }: {
  items: PageAction[]; layout: BarLayout; done(): void;
}) {
  const list = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<string | null>(null);
  const [targetRow, setTargetRow] = useState<string | null>(null);
  const rows = layout.order.filter((id) => items.some((item) => item.id === id));
  useLayoutEffect(() => { list.current?.querySelector("button")?.focus(); }, []);

  // Like UiMovable, drop onto the destination slot or step with the arrows.
  // Unavailable actions keep their slots even when editing a different page.
  function move(id: string, target: number) {
    const from = rows.indexOf(id);
    if (from < 0 || target < 0 || target >= rows.length || from === target) return;
    const next = [...rows];
    next.splice(from, 1);
    next.splice(target, 0, id);
    let index = 0;
    save({ ...layout, order: layout.order.map((key) => rows.includes(key) ? next[index++]! : key) });
  }

  return (
    <div ref={list} className="flex shrink-0 flex-col gap-0.5">
      {rows.map((id, index) => {
        const { Icon, label } = items.find((item) => item.id === id)!;
        const checked = layout.shown.includes(id);
        return (
          <label key={id} data-page-row={id} className={cn(MENU_ROW, "cursor-grab", drag === id && "opacity-50",
            targetRow === id && "ring-1 ring-inset ring-accent")}
            draggable onDragStart={(event) => {
              setDrag(id);
              event.dataTransfer.setData("text/sagax-ui-item", `pageBar:${id}`);
              event.dataTransfer.effectAllowed = "move";
            }}
            onDragOver={(event) => {
              if (!drag || drag === id) return;
              event.preventDefault();
              setTargetRow(id);
            }}
            onDragLeave={() => setTargetRow(null)}
            onDrop={(event) => { event.preventDefault(); if (drag) move(drag, index); setDrag(null); setTargetRow(null); }}
            onDragEnd={() => { setDrag(null); setTargetRow(null); }}
            onKeyDown={(event) => {
              if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
              event.stopPropagation();
              event.preventDefault();
              move(id, index + (event.key === "ArrowUp" ? -1 : 1));
            }}>
            <GripVertical size={14} className="shrink-0 text-ink-tertiary" aria-hidden="true" />
            <MenuGlyph><Icon size={14} /></MenuGlyph>
            <span className="min-w-0 flex-1 truncate">{label}</span>
            <Switch checked={checked} aria-label={`${label}, ${t("pages.mode.showInBar")}`} title={t("pages.mode.showInBar")}
              aria-keyshortcuts="ArrowUp ArrowDown"
              aria-description={`↑ ${t("ui.customize.moveUp")}, ↓ ${t("ui.customize.moveDown")}`}
              onClick={() => save({ ...layout, shown: checked ? layout.shown.filter((key) => key !== id) : [...layout.shown, id] })} />
          </label>
        );
      })}
      <MenuItem data-page-customize-done="" icon={<Check size={14} />} label={t("pages.mode.done")} onClick={done} />
    </div>
  );
}
