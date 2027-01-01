import { useDotsWorn } from "@/lib/dots-appearance";
import { KeyCap } from "./KeyCap";
// The keyboard shortcuts sheet, the reference's way (#4097, measured on the
// reference app, docs/design/ux-reference-grokbot-cursor.md 8.9): a wide
// dialog (900px), the title, then TWO columns of groups (one when narrow),
// each a plain title over borderless rows with a hairline under each: a
// short label with a grey hint beside it, the keys at the right as small
// separate caps. No search field and no footer: the list is generated from
// the one registry (lib/keyboard-shortcuts.ts) and scrolls when it is longer
// than the window. Up to 852px high: the longest list (the Dots layout's
// chords, #8717) shows whole in a 900px window; a shorter one keeps its height.
import { Fragment, useLayoutEffect, useRef, type ReactNode } from "react";

import {
  isMacPlatform,
  shortcutKeysForPlatform,
  type ShortcutGroup,
  type ShortcutItem,
} from "@/lib/keyboard-shortcuts";
import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import { useInterfaceLayout } from "@/lib/interface-layout";
import { shortcutGroupsForChords } from "@/lib/layout-chords";
import { useSendKey } from "@/lib/send-key";
import { DIALOG, DialogCloseButton } from "./SettingsPrimitives";
import { ShortcutAssign } from "./ShortcutAssign";

/** Props for the KeyboardShortcutsModal component. */
export interface KeyboardShortcutsModalProps {
  /** Whether the dialog is currently visible. */
  open: boolean;
  /** Callback fired when the user requests closing the dialog. */
  onClose: () => void;
}

/** One row of the sheet: the label, its grey hint, the caps. */
export interface ShortcutRowModel {
  id: string;
  label: string;
  hint?: string;
  wrapHint?: boolean;
  assignable?: boolean;
  keys: string[];
  /** A second chord for the same row, after a grey slash. */
  altKeys?: string[];
}

/** The groups as the sheet shows them: the new-line row becomes the Send
 * row's grey hint ("⇧ Return for new line"), as the reference's Send row;
 * every other row keeps its own line. */
export function shortcutSheetGroups(groups: readonly ShortcutGroup[], isMac: boolean): Array<{ id: string; title: string; rows: ShortcutRowModel[] }> {
  const items = groups.flatMap((group) => group.items);
  const newLine = items.find((item) => item.id === "new-line");
  const toRow = (item: ShortcutItem): ShortcutRowModel => ({
    id: item.id,
    label: item.description,
    hint: item.id === "send-message" && newLine
      ? t("shortcuts.hint.sendNewLine", { keys: shortcutKeysForPlatform(newLine, isMac).join(" ") })
      : item.hint,
    ...(item.wrapHint ? { wrapHint: true } : {}),
    ...(item.assignable ? { assignable: true } : {}),
    keys: shortcutKeysForPlatform(item, isMac),
    ...(item.alt && shortcutKeysForPlatform(item.alt, isMac).length > 0 ? { altKeys: shortcutKeysForPlatform(item.alt, isMac) } : {}),
  });
  return groups
    .map((group) => ({
      id: group.id ?? group.category,
      title: group.category,
      rows: group.items
        .filter((item) => !(item.id === "new-line" && newLine))
        // a shortcut this platform does not have (Settings is macOS's ⌘,)
        .filter((item) => item.assignable || shortcutKeysForPlatform(item, isMac).length > 0)
        .map(toRow),
    }))
    .filter((group) => group.rows.length > 0);
}

/** The reference's split: groups fill the first column until it holds at
 * least half of the rows, the rest go to the second. */
export function splitShortcutColumns<T extends { rows: unknown[] }>(groups: readonly T[]): [T[], T[]] {
  const total = groups.reduce((sum, group) => sum + group.rows.length, 0);
  let count = 0;
  let index = 0;
  while (index < groups.length && count < total / 2) {
    count += groups[index]!.rows.length;
    index += 1;
  }
  return [groups.slice(0, index), groups.slice(index)];
}

/** The caps of a row; "[ / ]" is two caps with a grey "/" between them. */
function KeyCaps({ keys }: { keys: string[] }) {
  return (
    <span dir="ltr" className="inline-flex shrink-0 items-center gap-1" data-shortcut-keys="">
      {keys.map((key, index) => {
        const parts = key.includes(" / ") ? key.split(" / ") : [key];
        return (
          <Fragment key={index}>
            {parts.map((part, at) => (
              <Fragment key={at}>
                {at > 0 && <span className="text-[11px] leading-4 text-ink-tertiary">/</span>}
                <KeyCap>{part}</KeyCap>
              </Fragment>
            ))}
          </Fragment>
        );
      })}
    </span>
  );
}

/** A row: borderless, 34px high, a hairline under it but the last; on a
 * narrow window the hint wraps under the label instead of being cut, and a
 * long label wraps instead of running under the keys (#8717). */
function ShortcutRow({ row, assign }: { row: ShortcutRowModel; assign: (row: ShortcutRowModel) => ReactNode }) {
  if (row.assignable) {
    return <li className="flex border-b-[0.5px] border-ink/[0.08] text-[14px] leading-5 text-ink last:border-transparent" data-shortcut={row.id}>{assign(row)}</li>;
  }
  return (
    <li className="flex min-h-[34px] items-center justify-between gap-3 border-b-[0.5px] border-ink/[0.08] text-[14px] leading-5 text-ink last:border-transparent" data-shortcut={row.id}>
      <span className={cn("flex min-w-0 flex-wrap items-baseline gap-x-2 py-1.5", !row.wrapHint && "md:flex-nowrap md:overflow-hidden md:whitespace-nowrap md:py-0")}>
        <span className="md:shrink-0">{row.label}</span>
        {row.hint && <span className={cn("min-w-0 text-[13px] leading-[18px] text-ink-tertiary", !row.wrapHint && "md:truncate")} data-shortcut-hint="">{row.hint}</span>}
      </span>
      <span className="inline-flex shrink-0 items-center gap-1.5">
        <KeyCaps keys={row.keys} />
        {row.altKeys && <span className="text-[11px] leading-4 text-ink-tertiary" data-shortcut-or="">/</span>}
        {row.altKeys && <KeyCaps keys={row.altKeys} />}
      </span>
    </li>
  );
}

function ShortcutColumn({ groups, assign }: { groups: ReturnType<typeof shortcutSheetGroups>; assign: (row: ShortcutRowModel) => ReactNode }) {
  return (
    <div className="flex min-w-0 flex-1 basis-0 flex-col gap-5" data-shortcut-column="">
      {groups.map((group) => (
        <section key={group.id} aria-labelledby={`shortcuts-group-${group.id}`} data-shortcut-group={group.id}>
          <h3 id={`shortcuts-group-${group.id}`} className="pb-1 text-[13px] font-medium leading-[18px] text-ink">{group.title}</h3>
          <ul className="m-0 list-none p-0">
            {group.rows.map((row) => <ShortcutRow key={row.id} row={row} assign={assign} />)}
          </ul>
        </section>
      ))}
    </div>
  );
}

/**
 * The keyboard shortcuts sheet: every shortcut of the registry, in the
 * reference's groups and columns.
 */
export function KeyboardShortcutsModal({ open, onClose }: KeyboardShortcutsModalProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const isMac = isMacPlatform();
  const sendKey = useSendKey();
  // the chords of the layout the person wears (#8697)
  const { chords } = useInterfaceLayout();
  // #8718: the Dots theme adds its text size reset chord to the sheet
  const dots = useDotsWorn();

  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    if (!open || !dialog) return;
    dialog.showModal();
    bodyRef.current?.focus();
    // Close before unmount so the browser restores focus to the opener.
    return () => dialog.close();
  }, [open]);

  if (!open) return null;

  const groups = shortcutGroupsForChords(sendKey, chords, dots);
  const [left, right] = splitShortcutColumns(shortcutSheetGroups(groups, isMac));
  if (chords === "dots" && isMac && window.ogb?.quickBar) {
    right.push({ id: "dots", title: t("settings.skin.texture.dots"), rows: [{ id: "dot-panel", label: t("dotPanel.open"), assignable: true, keys: [] }] });
  }
  const assign = (row: ShortcutRowModel) => <ShortcutAssign panel={row.id === "dot-panel"} label={row.label} groups={groups} isMac={isMac} />;

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby="shortcuts-dialog-title"
      className={`m-auto h-fit max-h-[min(852px,calc(var(--dialog-height)-48px))] w-[calc(100%-32px)] ${DIALOG.width.xxl} overflow-hidden rounded-[14px] border border-border bg-app p-0 text-ink backdrop:bg-black/50`}
      onCancel={(event) => { event.preventDefault(); onClose(); }}
      onKeyDown={(event) => event.stopPropagation()}
      onMouseDown={(event) => event.target === event.currentTarget && onClose()}
    >
      <div className="relative flex max-h-[min(852px,calc(var(--dialog-height)-48px))] flex-col">
        <DialogCloseButton label={t("shortcuts.close")} onClick={onClose} />
        <div className="flex shrink-0 items-center gap-2 pb-2 pl-5 pr-12 pt-4 md:pl-8">
          <h2 id="shortcuts-dialog-title" className="text-[15px] font-semibold leading-[22px] text-ink">
            {t("shortcuts.title")}
          </h2>
        </div>
        <div
          ref={bodyRef}
          tabIndex={-1}
          className="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto px-5 pb-4 pt-2 outline-none md:flex-row md:gap-16 md:px-8"
          data-shortcut-columns=""
        >
          <ShortcutColumn groups={left} assign={assign} />
          {right.length > 0 && <ShortcutColumn groups={right} assign={assign} />}
        </div>
      </div>
    </dialog>
  );
}
