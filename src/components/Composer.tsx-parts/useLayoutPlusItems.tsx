// The + menu's list as the layout says (src/lib/interface-layout.ts,
// `composer.plus`): the composer's whole add list, files and window capture
// (Claude Duet's, #8712), or the list of the Claude layout's reference
// (#8701): files, this bot's connections (its connectors and their tools,
// the panel Capabilities opens for it), and the conversation's memory as a
// switch, offered before the first message. That switch is the existing
// confidential conversation (src/lib/confidential-thread.ts): off, nothing
// said in it is remembered, and the server keeps it off for good, so the
// same confirmation as the conversation menu's comes first.
import { useState, type ReactNode } from "react";
import { attachWindow } from "@/lib/window-capture";
import { Brain, Lock, AppWindow } from "lucide-react";
import { t } from "@/lib/i18n";
import { openThreadConfidential } from "@/lib/confidential-thread";
import { useGreetingHome } from "@/lib/greeting-home";
import { useInterfaceLayout } from "@/lib/interface-layout";
import type { Bot, Group } from "@/state/store";
import { useStoreDispatch } from "@/state/store-selector";
import { AppsGridIcon } from "../AppsGridIcon";
import { ConfirmDialog } from "../ConfirmDialog";
import type { PlusMenuItem } from "../ComposerControls";

/** The ways to add a file: kept by every list that is not the whole one. */
const FILE_ROWS = new Set(["attach", "attach-page"]);

/** Nothing was ever sent in the conversation open on this bot. */
function nothingSentYet(bot: Bot): boolean {
  const task = bot.tasks?.find((candidate) => candidate.threadId === bot.threadId);
  const untouched = !task || typeof task.updatedAt !== "number" || typeof task.createdAt !== "number" || task.updatedAt <= task.createdAt;
  return bot.messages.length === 0 && untouched;
}

/** `items`: the composer's whole add list. `dialog`: what a row of the
 * layout's list opens, drawn beside the menu. */
export function useLayoutPlusItems(items: PlusMenuItem[], bot: Bot | undefined, group: Group | undefined,
  pickFiles: (files: File[]) => Promise<void>, fail: (message: string) => void,
): { items: PlusMenuItem[]; dialog: ReactNode } {
  const plus = useInterfaceLayout().composer.plus;
  const home = useGreetingHome();
  const dispatch = useStoreDispatch();
  const [ask, setAsk] = useState(false);
  if (plus === "full") return { items, dialog: null };
  if (plus === "attachOnly") {
    const attachments = items.filter(item => item.id === "attach");
    if (window.ogb?.pickWindow || typeof navigator.mediaDevices?.getDisplayMedia === "function") attachments.push({
      id: "capture-window", group: "add", label: t("composer.plus.captureWindow"),
      icon: <AppWindow size={16} aria-hidden="true" />,
      onSelect: () => void attachWindow(pickFiles, fail),
    });
    return { items: attachments, dialog: null };
  }
  const own = !group && bot ? bot : undefined;
  const confidential = openThreadConfidential(own);
  const listed: PlusMenuItem[] = [
    ...items.filter((item) => FILE_ROWS.has(item.id)),
    ...(own ? [{
      id: "connections",
      group: "add" as const,
      label: t("connectApps.title"),
      icon: <AppsGridIcon size={16} />,
      onSelect: () => dispatch({ type: "togglePlugins", open: true, surface: "apps", botId: own.id }),
    }] : []),
    ...(own && home && nothingSentYet(own) ? [{
      id: "memory",
      group: "modes" as const,
      label: t("sidebar.nav.memory"),
      icon: <Brain size={16} aria-hidden="true" />,
      checked: !confidential,
      disabled: confidential,
      onSelect: () => setAsk(true),
    }] : []),
  ];
  const dialog = own ? (
    <ConfirmDialog open={ask} tone="neutral" icon={<Lock size={14} />}
      title={t("confidential.confirmTitle")} body={t("confidential.confirmBody")} confirmLabel={t("confidential.confirm")}
      onCancel={() => setAsk(false)}
      onConfirm={() => { setAsk(false); dispatch({ type: "makeTaskConfidential", botId: own.id, threadId: own.threadId }); }} />
  ) : null;
  return { items: listed, dialog };
}
