// The + menu's list as the layout says (src/lib/interface-layout.ts,
// `composer.plus`): the composer's whole add list, phone actions, or the list of the Claude layout's reference
// (#8701): files, this bot's connections (its connectors and their tools,
// the panel Capabilities opens for it), research and the conversation's memory as a
// switch, offered before the first message. That switch is the existing
// confidential conversation (src/lib/confidential-thread.ts): off, nothing
// said in it is remembered, and the server keeps it off for good, so the
// same confirmation as the conversation menu's comes first.
import { useRef, useState, type ReactNode } from "react";
import { Brain, Camera, ImageIcon, Lock, Plus, Puzzle, Sparkles, Telescope } from "lucide-react";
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

export type ResearchToggle = { checked: boolean; toggle: () => void };

/** `items`: the composer's whole add list. `dialog`: what a row of the
 * layout's list opens, drawn beside the menu. */
export function useLayoutPlusItems(items: PlusMenuItem[], bot: Bot | undefined, group: Group | undefined, pickFiles: (files: FileList | null) => void, remoteClient: boolean, research?: ResearchToggle): { items: PlusMenuItem[]; dialog: ReactNode } {
  const plus = useInterfaceLayout().composer.plus;
  const home = useGreetingHome();
  const dispatch = useStoreDispatch();
  const [ask, setAsk] = useState(false);
  const camera = useRef<HTMLInputElement>(null);
  const photos = useRef<HTMLInputElement>(null);
  if (plus === "full") return { items, dialog: null };
  const own = !group && bot ? bot : undefined;
  if (plus === "phone") {
    const attach = items.find((item) => item.id === "attach");
    const capture = typeof document !== "undefined" && "capture" in document.createElement("input");
    const media: PlusMenuItem[] = [];
    if (attach) {
      if (capture) media.push({ id: "camera", label: t("mascot.shape.camera"), icon: <Camera size={16} />, onSelect: () => camera.current?.click() });
      media.push(
        { id: "photos", label: t("step.phone.tool.photos"), icon: <ImageIcon size={16} />, onSelect: () => photos.current?.click() },
        { ...attach, label: t("botPanel.tab.files") },
      );
    }
    if (own && !remoteClient) {
      const open = (page: "plugins" | "skills") => dispatch({ type: "togglePlugins", open: true, surface: "apps", page, botId: own.id });
      media.push(
        { id: "plugins", group: "modes", label: t("connectApps.kind.plugins"), icon: <Puzzle size={16} />, onSelect: () => open("plugins") },
        { id: "skills", group: "modes", label: t("connectApps.kind.skills"), icon: <Sparkles size={16} />, onSelect: () => open("skills") },
        { id: "new", group: "modes", label: t("palette.cmd.newConversation"), icon: <Plus size={16} />, onSelect: () => dispatch({ type: "newTask", botId: own.id }) },
      );
    }
    const picked = (input: HTMLInputElement) => {
      pickFiles(input.files);
      input.value = "";
    };
    return { items: media, dialog: attach && <>
      {capture && <input hidden ref={camera} type="file" accept="image/*" capture="environment" onChange={e => picked(e.currentTarget)} />}
      <input hidden ref={photos} type="file" accept="image/*" multiple onChange={e => picked(e.currentTarget)} />
    </> };
  }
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
    ...(research ? [{
      id: "research",
      group: "add" as const,
      label: t("connectApps.filter.research"),
      icon: <Telescope size={16} aria-hidden="true" />,
      checked: research.checked,
      onSelect: research.toggle,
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
