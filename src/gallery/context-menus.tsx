/** Isolated gallery for Playwright screenshots of the context menus outside
 * the sidebar: the thread menu, the conversation's "..." menu and the
 * section menu. Not shipped in the app. ?skin=<id>&lang=<code> */
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { ThreadMenu } from "../components/ThreadMenu";
import { ExportTranscriptMenu } from "../components/ExportTranscriptMenu";
import { OrgSectionMenuItems, orgSectionMenuItems } from "../components/OrgSectionMenu";
import { MENU_SURFACE, MENU_FIT_ROW } from "../components/menu-look";
import { cn } from "../lib/cn";
import { loadLocale } from "../lib/i18n";
import { applySkin, readSkin, SKIN_IDS, type SkinId } from "../lib/skins";
import type { Message } from "../state/store";
import "../styles.css";

const params = new URLSearchParams(location.search);
const skinParam = params.get("skin") as SkinId | null;
applySkin(skinParam && (SKIN_IDS as readonly string[]).includes(skinParam) ? skinParam : readSkin());
await loadLocale(params.get("lang") ?? "en");

const noop = () => {};
const messages = [{ id: "m1", role: "user", text: "Hello", at: 1 }] as unknown as Message[];

// ?thread=<state>: the room thread's close/reopen row in one state (mockup
// A, [D-20261215-024]): none (the owner does not offer it), success (an open
// thread), loading (the patch in flight, the row turns), error (the thread
// works: Close is greyed, "Stop it first") and closed (Reopen instead);
// reopening is closed with the Reopen patch in flight (the row turns).
const threadState = params.get("thread");
const THREAD_STATES = ["none", "success", "loading", "error", "closed", "reopening"] as const;
const threadFixture = () => {
  const state = THREAD_STATES.includes(threadState as typeof THREAD_STATES[number]) ? threadState : "success";
  const task = {
    threadId: "t1", title: "Quote",
    ...(state === "error" ? { activity: "working" as const } : {}),
    ...(state === "closed" || state === "reopening" ? { closedBy: { botId: "", name: "Bob", at: 3 } } : {}),
  };
  const actions = state === "none"
    ? { onRename: noop, onDelete: noop, onArchive: noop, onSnooze: noop, onCopyLink: noop }
    : { onRename: noop, onDelete: noop, onArchive: noop, onSnooze: noop, onCopyLink: noop, onClosed: () => {} };
  return { state, task, actions };
};

function Gallery() {
  if (threadState) {
    const fixture = threadFixture();
    return (
      <div className="min-h-dvh bg-app p-6">
        <ThreadMenu
          task={fixture.task}
          actions={fixture.actions}
          position={{ left: 24, top: 24 }}
          onClose={noop}
        />
      </div>
    );
  }
  const items = orgSectionMenuItems({ named: true, canMoveUp: true, canMoveDown: true, anyExpanded: true });
  return (
    <div className="min-h-dvh bg-app p-6">
      <ThreadMenu
        task={{ threadId: "t1", title: "Weekly report", link: "https://example.com/pr/1" }}
        folders={[{ id: "work", name: "Research" }]}
        actions={{ onRename: noop, onDelete: noop, onPin: noop, onArchive: noop, onSnooze: noop, onMove: noop, onCopyLink: noop, onRegenerateTitle: noop, onRemoveLink: noop }}
        position={{ left: 24, top: 24 }}
        onClose={noop}
      />
      <div data-section-menu-sample className={cn(MENU_SURFACE, MENU_FIT_ROW, "fixed left-[280px] top-6")}>
        <OrgSectionMenuItems items={items} actions={{ onRename: noop, onMoveUp: noop, onMoveDown: noop, onCollapseAll: noop, onExpandAll: noop, onDelete: noop }} />
      </div>
      <div className="fixed right-6 top-6">
        <ExportTranscriptMenu title="Scout" messages={messages} botName="Scout" onExportBot={noop} onToggleInspector={noop} data={{ label: "Open the Data window", onOpen: noop }} />
      </div>
    </div>
  );
}

createRoot(document.getElementById("root")!).render(<StrictMode><Gallery /></StrictMode>);
