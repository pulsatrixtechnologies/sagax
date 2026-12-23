// What moves into a message's "more" menu, built the same way for 1:1 chats
// and rooms, bot answers and the person's own bubbles.
import { Ban, Code, Download, Eye, Flag, Loader2, Pencil, Pin, PinOff, RefreshCw, Square, UserCheck, Volume2 } from "lucide-react";
import { confirmAsync } from "@/components/ConfirmProvider";
import { MessageMenuItem as MenuRow } from "@/components/MessageHoverActions";
import { t } from "@/lib/i18n";
import type { ConfigStatus } from "@/state/store";
import { ACTION_ICON, type MessageMenuItem } from "@/components/MessageActions";
import { useSpeakAction } from "@/components/SpeakButton";
import { appVersion } from "@/lib/app-links";
import { openBugReport } from "@/lib/bug-report";
import { readShortSummary, reportMessageBug, type ReadableMessage } from "@/lib/message-read-report";
import { replyMarkdownDownload, replyMarkdownFileName } from "@/lib/reply-markdown-download";
import { downloadMarkdownTranscript } from "@/lib/export-transcript";
import { speaker } from "@/lib/tts";
import { voiceSummary } from "@/lib/voice-summary";

export type PinAction = { pinned: boolean; onToggle: () => void; hint?: string };

function pinItem(pin: PinAction | undefined): MessageMenuItem[] {
  if (!pin) return [];
  return [{
    key: "pin",
    icon: pin.pinned ? <PinOff {...ACTION_ICON} /> : <Pin {...ACTION_ICON} />,
    label: pin.pinned ? t("chat.unpinMessage") : t("chat.pinMessage"),
    title: pin.pinned ? t("chat.unpinHint") : pin.hint ?? t("chat.pinHint"),
    onSelect: pin.onToggle,
  }];
}

/** A bot answer: regenerate, pin, then read aloud, raw markdown, this
 * reply as a Markdown file (#9849) and report a bug in the view section.
 * Reply, Copy and Copy request ID come first in every message's menu
 * (MessageHoverActions). */
export function useBotMessageMenu({
  text,
  botId,
  messageId,
  voiceId,
  tts,
  localVoice,
  canSpeak,
  viewRaw,
  onToggleRaw,
  onRegenerate,
  pin,
  menu,
}: {
  text: string;
  botId?: string;
  messageId: string;
  voiceId?: string;
  tts: ConfigStatus["tts"];
  localVoice: boolean;
  canSpeak: boolean;
  viewRaw: boolean;
  onToggleRaw: () => void;
  onRegenerate?: () => void;
  pin?: PinAction;
  /** The message this menu was opened on. The row's message is what was clicked. */
  menu: ReadableMessage;
}): MessageMenuItem[] {
  const speak = useSpeakAction({ text, botId, messageId, voiceId, tts, localVoice });
  // What changes the message first, then how it is shown (2026-10-16).
  const items: MessageMenuItem[] = [];
  if (onRegenerate) items.push({ key: "regenerate", icon: <RefreshCw {...ACTION_ICON} />, label: t("chat.regenerate"), onSelect: onRegenerate });
  items.push(...pinItem(pin));
  items.push(...botAnswerViewItems({
    text, messageId, botId, voiceId, canSpeak, speak, viewRaw, onToggleRaw,
    labelMode: "action",
    markActive: false,
    menu,
  }));
  return items;
}

type SpeakState = {
  mine: boolean;
  ready: boolean;
  label: string;
  toggle: () => void;
  preparing?: boolean;
};

/** The view section of a bot answer, one list for a room and a one-to-one
 * chat: read aloud, a short summary, raw markdown, download this reply,
 * report a bug. Summary, report and download call the shared handlers with
 * the clicked message and the message this menu was opened on; a different
 * message is refused. */
export function botAnswerViewItems({
  text,
  messageId,
  botId,
  voiceId,
  canSpeak,
  speak,
  labelMode,
  markActive,
  viewRaw,
  onToggleRaw,
  menu,
}: {
  text: string;
  messageId: string;
  botId?: string;
  voiceId?: string;
  canSpeak: boolean;
  speak: SpeakState;
  /** "action": the group menu's "Read this aloud". "status": the one-to-one
   * menu, whose label says when a voice is missing. */
  labelMode: "action" | "status";
  markActive: boolean;
  viewRaw: boolean;
  onToggleRaw: () => void;
  /** The message this menu was opened on, distinct from the clicked row. */
  menu: ReadableMessage;
}): MessageMenuItem[] {
  const allowed = messageId === menu.id;
  const items: MessageMenuItem[] = [];
  if (canSpeak && text) {
    items.push({
      key: "speak",
      icon: speakIcon(speak, markActive),
      label: labelMode === "status" ? speak.label : (speak.mine ? t("chat.speak.stop") : t("chat.speak.read")),
      title: labelMode === "status" ? undefined : speak.label,
      disabled: !speak.ready,
      active: markActive && speak.mine ? true : undefined,
      onSelect: speak.toggle,
      section: "view",
    });
    if (allowed && voiceSummary(text)) {
      items.push({
        key: "voice-summary",
        icon: <Volume2 {...ACTION_ICON} />,
        label: t("chat.voiceSummary"),
        title: t("chat.voiceSummaryTitle"),
        disabled: !speak.ready,
        onSelect: () => {
          readShortSummary({
            clicked: { id: messageId, text },
            menu,
            speak: (summary, spokenId) => { void speaker.speak(summary, { botId, messageId: spokenId, voiceId, readAloud: true }); },
          });
        },
        section: "view",
      });
    }
  }
  if (text) {
    items.push({
      key: "raw",
      icon: viewRaw ? <Eye {...ACTION_ICON} /> : <Code {...ACTION_ICON} />,
      label: t(viewRaw ? "chat.showRenderedMarkdown" : "chat.showRawMarkdown"),
      active: markActive ? viewRaw : undefined,
      onSelect: onToggleRaw,
      section: "view",
    });
    if (allowed) {
      items.push({
        key: "download-markdown",
        icon: <Download {...ACTION_ICON} />,
        label: t("chat.export.download"),
        title: t("chat.export.downloadReply"),
        onSelect: () => {
          // the one reply, as it is written: its code blocks stay, and
          // nothing of another exchange comes with it (#9849)
          downloadMarkdownTranscript(replyMarkdownFileName(), replyMarkdownDownload({ text }));
        },
        section: "view",
      });
      items.push({
        key: "report",
        icon: <Flag {...ACTION_ICON} />,
        label: t("chat.reportBug"),
        title: t("chat.reportBugTitle"),
        onSelect: () => {
          reportMessageBug({
            clicked: { id: messageId, text },
            menu,
            open: (excerpt) => {
              void openBugReport({
                excerpt,
                version: appVersion(),
                confirm: (preview) => confirmAsync({
                  title: t("chat.reportBugConfirm"),
                  body: preview,
                  confirmLabel: t("common.confirm"),
                  tone: "neutral",
                }),
                open: (url) => { window.open(url, "_blank", "noopener"); },
              });
            },
          });
        },
        section: "view",
      });
    }
  }
  return items;
}

function speakIcon(speak: SpeakState, rich: boolean) {
  if (rich && speak.preparing) return <Loader2 {...ACTION_ICON} className="animate-spin" />;
  if (speak.mine) return rich ? <Square {...ACTION_ICON} className="fill-current" /> : <Square {...ACTION_ICON} />;
  return <Volume2 {...ACTION_ICON} />;
}

/** The same view section on a one-to-one answer. */
export function useOneToOneAnswerMenu({
  text,
  messageId,
  botId,
  voiceId,
  tts,
  localVoice,
  canSpeak,
  viewRaw,
  onToggleRaw,
  menu,
}: {
  text: string;
  messageId: string;
  botId?: string;
  voiceId?: string;
  tts: ConfigStatus["tts"];
  localVoice: boolean;
  canSpeak: boolean;
  viewRaw: boolean;
  onToggleRaw: () => void;
  /** The message this menu was opened on. The row's message is what was clicked. */
  menu: ReadableMessage;
}): MessageMenuItem[] {
  const speak = useSpeakAction({ text, botId, messageId, voiceId, tts, localVoice });
  return botAnswerViewItems({
    text, messageId, botId, voiceId, canSpeak, speak, viewRaw, onToggleRaw,
    labelMode: "status",
    markActive: true,
    menu,
  });
}

/** Renders one menu list as rows. Shared so a one-to-one chat does not
 * copy the room's entries. */
export function MessageMenuEntries({ items }: { items: MessageMenuItem[] }) {
  return <>
    {items.map((item) => (
      <MenuRow key={item.key} icon={item.icon} label={item.label} title={item.title} disabled={item.disabled} active={item.active} onSelect={item.onSelect} />
    ))}
  </>;
}

/** The person's own message: edit, pin. */
export function userMessageMenu({ onEdit, pin }: { onEdit?: () => void; pin?: PinAction }): MessageMenuItem[] {
  return [
    ...(onEdit ? [{ key: "edit", icon: <Pencil {...ACTION_ICON} />, label: t("chat.editMessage"), onSelect: onEdit }] : []),
    ...pinItem(pin),
  ];
}

/** Another person's line (App Store 1.2, src/lib/moderation.ts): Report it
 * to the admins, and Block or Unblock its author for yourself only. */
export function personModerationMenu({ name, blocked, onReport, onToggleBlock }: {
  name: string;
  blocked: boolean;
  onReport: () => void;
  onToggleBlock: () => void;
}): MessageMenuItem[] {
  return [
    { key: "report", icon: <Flag {...ACTION_ICON} />, label: t("moderation.report.action"), onSelect: onReport },
    blocked
      ? { key: "unblock", icon: <UserCheck {...ACTION_ICON} />, label: t("moderation.unblock.action", { name }), onSelect: onToggleBlock }
      : { key: "block", icon: <Ban {...ACTION_ICON} />, label: t("moderation.block.action", { name }), onSelect: onToggleBlock },
  ];
}
