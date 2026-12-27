import { CheckCheck, ChevronRight, CircleAlert, FileText, MessageCircle } from "lucide-react";
import type { ReactNode } from "react";
import type { InboxRoomMessage } from "../../../shared/approvals-inbox";
import { withoutIds } from "@/lib/approvals-inbox";
import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import { useLocalFileSave } from "@/lib/message-file";
import { plainPreviewText } from "@/lib/plain-preview";
import { ageLabel } from "./ApprovalRow";
import { TRAY_CARD, TRAY_PILL } from "./InboxTrayCard";

// A note with an attachment opens on the note, where every file is
// available. Only a standalone file goes straight to download.
export function isFileDelivery(row: InboxRoomMessage): boolean {
  return Boolean(row.file && !row.text.trim());
}

type Delivery = "message" | "handoff" | "empty";

export function DeliveryRow({ kind, heading, children, age, action, failed, busy, onClick }: {
  kind: Delivery;
  heading: string;
  children: ReactNode;
  age?: string;
  action?: string;
  failed?: boolean;
  busy?: boolean;
  onClick: () => void;
}) {
  const Icon = failed ? CircleAlert : kind === "message" ? MessageCircle : kind === "empty" ? CheckCheck : FileText;
  return (
    <button type="button" data-inbox-item={kind} data-inbox-file={busy !== undefined && kind === "handoff" ? "" : undefined}
      data-approvals-empty={kind === "empty" ? "calm" : undefined}
      title={kind === "empty" ? t("empty.inbox.history") : undefined}
      disabled={busy} onClick={onClick}
      className={cn(TRAY_CARD, "flex w-full shrink-0 items-start gap-2.5 px-3 py-[11px] text-start transition-colors hover:bg-ink/[0.05] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus motion-reduce:transition-none")}>
      <span className={cn("flex size-8 shrink-0 items-center justify-center rounded-full bg-ink/[0.07] text-ink-secondary",
        kind === "message" && "text-accent", failed && "bg-danger/15 text-danger")}>
        <Icon size={17} aria-hidden="true" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex items-center justify-between gap-2 text-[12px] leading-[17px] text-ink-secondary">
          <span className="min-w-0 wrap-anywhere">{heading}</span>
          {age && <span className="shrink-0">{age}</span>}
        </span>
        <span role={failed ? "alert" : undefined} className="mt-0.5 block wrap-anywhere text-[14px] font-medium leading-5 text-ink">{children}</span>
        {action && <span className={cn(TRAY_PILL, "mt-2 inline-flex")}>{action}</span>}
      </span>
      {!action && kind !== "empty" && <ChevronRight className="shrink-0 self-center" size={16} aria-hidden="true" />}
    </button>
  );
}

export function RoomDelivery({ row, now, onOpen }: { row: InboxRoomMessage; now: number; onOpen: () => void }) {
  const file = isFileDelivery(row) ? row.file : undefined;
  const download = useLocalFileSave(file?.path ?? "", file?.name, row);
  const failed = download.state === "failed";
  const text = withoutIds(plainPreviewText(row.text));
  const title = row.file ? withoutIds(row.file.name) : text;
  const action = failed ? t("chat.retry") : !file && text.length > 100 ? t("chat.reply") : undefined;
  return (
    <DeliveryRow kind={file ? "handoff" : "message"} heading={`${withoutIds(row.name)} · ${t(file ? "inbox.tray.work" : "inbox.tray.message")}`}
      age={ageLabel(row.at, now)} failed={failed} busy={download.state === "saving"} action={action}
      onClick={file ? () => void download.save() : onOpen}>
      {failed ? t("inbox.tray.failed", { name: title }) : file ? title : text}
      {row.file && !file && <span className="block text-ink-secondary">{title}</span>}
    </DeliveryRow>
  );
}
