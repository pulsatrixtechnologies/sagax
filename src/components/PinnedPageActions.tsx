import { AppWindow, Download, Maximize2, Pencil, PinOff, Share, type LucideIcon } from "lucide-react";
import { useEffect, useState, type KeyboardEvent, type MouseEvent, type RefObject } from "react";

import { PAGE_LIMITS, pageHasEditor, type PublishedPageSummary } from "../../shared/published-pages";
import { t } from "@/lib/i18n";
import { openPage, renameOpenPage } from "@/lib/open-page";
import { latestWebPanels, setWebPanels, usePagePin } from "@/lib/web-panel-preferences";
import { pinnedPageName, type WebPanel } from "@/lib/web-panels";
import { readWidgetTheme } from "@/lib/widget-kit";
import { api, useStoreOptional } from "@/state/store";
import { MenuItem } from "./bot-settings/FilesSection";
import { MENU_EXIT_MS, REDUCED_FADE_MS, reducedMotion, scheduleMotionExit } from "./MenuMotion";
import { pageErrorText, saveFile, usePagesPolicy } from "./page-controls";
import { PageShareLayer } from "./PageManageDialog";
import { pageVersionToShow, renameTitle } from "./PageViewer";
import { useCustomizeMenu } from "./ui-customize/UiCustomizeMenu";

export type PinnedTarget = {
  panel: WebPanel;
  row: HTMLElement;
  chip: HTMLElement | null;
  opener: HTMLElement;
  point: { left: number; top: number; target: { zoneId: "conversationHeader"; id: null } };
};

export function pinnedPageHandlers(panel: WebPanel, ref: RefObject<HTMLElement | null>, show: (target: PinnedTarget) => void) {
  function launch(event: MouseEvent<HTMLButtonElement> | KeyboardEvent<HTMLButtonElement>) {
    const row = ref.current;
    if (!row) return;
    event.preventDefault();
    event.stopPropagation();
    const button = event.currentTarget;
    const chip = button.hasAttribute("data-chat-pinned-page") ? button : null;
    const opener = chip ?? row.querySelector<HTMLElement>("[data-pinned-overflow-slot] button") ?? button;
    const rect = button.getBoundingClientRect();
    const left = "clientX" in event ? event.clientX : rect.left;
    const top = "clientY" in event ? event.clientY : rect.bottom;
    show({ panel, row, chip, opener, point: { left, top, target: { zoneId: "conversationHeader", id: null } } });
  }
  return {
    onContextMenu: launch,
    onKeyDown(event: KeyboardEvent<HTMLButtonElement>) {
      if (event.key === "ContextMenu" || (event.shiftKey && event.key === "F10")) launch(event);
    },
  };
}

// The preference changes immediately, even for the last pin (which unmounts
// the entire row). Only an inert picture lives through the exit.
function leaveChip(chip: HTMLElement) {
  const { left, top, width, height } = chip.getBoundingClientRect();
  const copy = chip.cloneNode(true) as HTMLElement;
  copy.removeAttribute("data-chat-pinned-page");
  copy.inert = true;
  copy.setAttribute("aria-hidden", "true");
  copy.classList.add("animate-pop-out", "pointer-events-none");
  Object.assign(copy.style, { position: "fixed", left: left + "px", top: top + "px", width: width + "px", height: height + "px" });
  document.body.append(copy);
  scheduleMotionExit(() => copy.remove(), reducedMotion() ? REDUCED_FADE_MS : MENU_EXIT_MS);
}

function unpin({ row, chip, panel }: PinnedTarget, toggle: () => void) {
  const bar = row.closest("[data-chat-header-bar]");
  const panels = latestWebPanels();
  const next = panels[panels.findIndex((item) => item.page.pageId === panel.page.pageId) + 1];
  if (chip) leaveChip(chip);
  toggle();
  queueMicrotask(() => {
    const buttons = row.querySelectorAll<HTMLElement>("[data-chat-pinned-page]");
    const following = next && [...buttons].find((button) => button.dataset.chatPinnedPage === next.id);
    const overflow = next && row.querySelector<HTMLElement>("[data-pinned-overflow-slot] button");
    const title = bar?.querySelector<HTMLElement>("[data-chat-header-center] button");
    (following ?? overflow ?? title ?? bar?.querySelector<HTMLElement>("button"))?.focus({ preventScroll: true });
  });
}

function PinnedShare({ page, close }: { page: PublishedPageSummary; close: () => void }) {
  const policy = usePagesPolicy();
  const [current, update] = useState(page);
  return <PageShareLayer page={current} linkOff={!policy.linkSharing} onChange={update} onClose={close} />;
}

export function PinnedPageActions({ target, close, open }: { target: PinnedTarget; close: () => void; open: () => void }) {
  const { panel, point, opener } = target;
  const pin = usePagePin(panel.page, panel.name);
  const store = useStoreOptional();
  const [page, setPage] = useState<PublishedPageSummary>();
  const [sharing, setSharing] = useState(false);
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const path = "/api/pages/" + encodeURIComponent(panel.page.pageId);
  useEffect(() => {
    let live = true;
    void api<{ page: PublishedPageSummary }>(path).then((result) => {
      if (live) setPage(result.page);
    }).catch(() => { /* An unavailable page can still be unpinned. */ });
    return () => { live = false; };
  }, [path]);

  const fail = (cause: unknown) => store?.dispatch({ type: "error", message: pageErrorText(cause) });
  const version = pageVersionToShow(page ?? null);
  // The summary marks a recipient with sharedBy. Editors may export,
  // but only the owner can change the title or audience.
  const owned = page && page.sharedBy === undefined;
  const canExport = owned || pageHasEditor(page?.editors, store?.state.config?.viewer?.principalId ?? undefined);
  const download = async () => {
    const theme = readWidgetTheme(document.documentElement).scheme;
    try {
      const file = await api<{ filename: string; html: string }>(path + "/versions/" + version + "/export?theme=" + theme);
      saveFile(file.filename, file.html);
    } catch (cause) { fail(cause); }
  };
  const rename = async (value: string) => {
    const title = renameTitle(value, page?.title ?? panel.name);
    if (!title || busy) return;
    setBusy(true);
    try {
      const answer = await api<{ page: PublishedPageSummary }>(path, { method: "PATCH", body: JSON.stringify({ title }) });
      const name = answer.page.title;
      renameOpenPage(panel.page.pageId, name);
      setWebPanels(latestWebPanels().map((item) => item.page.pageId === panel.page.pageId ? { ...item, name: pinnedPageName(name) } : item));
      close();
      opener.focus();
    } catch (cause) { fail(cause); setBusy(false); }
  };
  const action = (Icon: LucideIcon, label: string, run: () => void, keep = false) => (
    <MenuItem icon={<Icon size={14} />} label={label} onClick={() => {
      if (!keep) close();
      run();
    }} />
  );
  const actions = <>
    {action(PinOff, t("pages.unpinFromBar"), () => { if (pin.pinned) unpin(target, pin.toggle); })}
    {page && <>
      {action(AppWindow, t("pages.open"), open)}
      {action(Maximize2, t("pages.openWindow"), () => void openPage({ ...panel.page, title: page.title }, "window"))}
      {owned && !page.conversationOnly && version !== null && action(Share, t("pages.share"), () => setSharing(true), true)}
      {canExport && page.versions.some((entry) => entry.n === version) && action(Download, t("pages.download"), download)}
      {owned && (editing ? (
        <input autoFocus aria-label={t("rename.aria")} defaultValue={page.title} maxLength={PAGE_LIMITS.title}
          disabled={busy} className="h-8 rounded-md border border-border bg-elevated px-2 text-ink"
          onFocus={(event) => event.currentTarget.select()}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.nativeEvent.isComposing) void rename(event.currentTarget.value);
          }} />
      ) : action(Pencil, t("rename.aria"), () => setEditing(true), true))}
    </>}
  </>;
  const menu = useCustomizeMenu(sharing ? null : point, close, { actions, label: panel.name, opener });
  return sharing && page ? <PinnedShare page={page} close={close} /> : menu;
}
