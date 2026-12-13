import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Ellipsis, SlidersHorizontal } from "lucide-react";
import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import { useUiLayout } from "@/lib/ui-layout/preference";
import { viewerActorId } from "@/lib/viewer";
import { useStoreSelector } from "@/state/store-selector";
import { MenuItem, PopoverMenu } from "./bot-settings/FilesSection";
import { PAGE_ROUND_BUTTON } from "./PageHeader";
import { PageButton, type PageAction } from "./PageToolbar";
import { PageBarEditor, type BarLayout } from "./PageBarEditor";
import type { PageMode } from "./page-toolbar-mode";

// Measure the header's content box, excluding native window insets. Keep
// space for the title and both grid gaps before admitting whole buttons.
function useButtonRoom(mode: PageMode | null) {
  const anchor = useRef<HTMLDivElement>(null);
  const [room, setRoom] = useState(0);
  useLayoutEffect(() => {
    const header = anchor.current?.closest("header");
    const options = header?.querySelector<HTMLElement>("[data-page-more]");
    if (!header || !options || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(([entry]) => {
      const gap = parseFloat(getComputedStyle(header).columnGap) || 0;
      const size = options.offsetWidth + gap;
      const fixed = 1 + Number(!!header.querySelector("[data-page-close]")) + (mode ? 2 : 0);
      const titleReserve = 3 * size;
      const available = entry.contentRect.width - titleReserve - gap;
      setRoom(size ? Math.max(0, Math.floor(available / size) - fixed) : 0);
    });
    observer.observe(header);
    return () => observer.disconnect();
  }, [mode]);
  return { anchor, room };
}

export function PageOptions({ actions, mode, children }: {
  actions: (PageAction | false | null | undefined)[];
  mode: PageMode | null;
  children: ReactNode;
}) {
  const { anchor, room } = useButtonRoom(mode);
  const person = useStoreSelector(state => viewerActorId(state.config));
  const saved = useUiLayout().pageBar;
  const available = actions.filter((item): item is PageAction => !!item);
  const byId = new Map(available.map((item) => [item.id, item]));
  const current = saved?.person === person ? saved : undefined;
  const order = [...new Set([...(current?.order ?? []), ...byId.keys()])];
  const layout = { ...current, person, order, shown: current?.shown ?? [] };
  const active = mode === "design" ? "design-system" : mode;
  const shortcuts = order.filter((id) => id !== active && layout.shown.includes(id) && byId.has(id));
  return (
    <div className="contents" ref={anchor}>
      {shortcuts.slice(0, room).map((id) => (
        <PageButton key={id} data-page-shortcut={id} action={{ ...byId.get(id)!, title: undefined }} />
      ))}
      <PopoverMenu label={t("pages.actions")} menuLabel={t("pages.actions")} keyboardNavigation
        menuClassName="overflow-y-auto overscroll-contain" icon={<Ellipsis size={17} />} buttonClass={cn(PAGE_ROUND_BUTTON, "window-no-drag")} data-page-more="">
        {(close) => <PageMenu items={available} layout={layout} close={close}>{children}</PageMenu>}
      </PopoverMenu>
    </div>
  );
}

function PageMenu({ items, layout, close, children }: {
  items: PageAction[]; layout: BarLayout; close(): void; children: ReactNode;
}) {
  const [editing, setEditing] = useState(false);
  const customize = useRef<HTMLDivElement>(null);
  const returning = useRef(false);
  useLayoutEffect(() => {
    if (returning.current && !editing) customize.current?.querySelector("button")?.focus();
    returning.current = editing;
  }, [editing]);
  if (editing) return <PageBarEditor items={items} layout={layout} done={() => setEditing(false)} />;
  return (
    <>
      {items.map(({ id, Icon, label, checked, title, run }) => (
        <MenuItem key={id} icon={<Icon size={14} />} label={label} checked={checked} title={title}
          {...{ [id === "dock-side" ? "data-artifact-dock-side" : `data-page-${id}`]: "" }}
          onClick={() => { close(); run(); }} />
      ))}
      {children}
      <div className="contents" ref={customize}>
        <MenuItem data-page-customize="" icon={<SlidersHorizontal size={14} />} label={t("pages.mode.customizeBar")}
          onClick={() => setEditing(true)} />
      </div>
    </>
  );
}
