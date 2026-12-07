// Chat links opened from outside the app (#2383): sagax://thread/… and
// sagax://bot/…, handed over by the desktop shell. Subscribed from the
// always-mounted shell, not a view: the sidebar is not mounted on every page,
// and a link must work from any of them.
//
// An installed app's launcher sends sagax://page/<app-id> the same way
// (#6601): the app opens in its own window, the one way an app opens in a
// window (openPage(page, "window")), and nothing else on screen changes.
import { useEffect, useState } from "react";
import { openChatLink } from "@/components/ThreadRefs";
import { appIdOfLink } from "@/lib/installed-apps";
import { openPage } from "@/lib/open-page";
import { useShowThreads } from "@/lib/thread-preferences";
import { api, type Action, type AppState } from "@/state/store";
import type { PublishedPageSummary } from "../../shared/published-pages";

/** Open an installed app in its own window: the app as the server has it now
 * (its bot, its title), so an update shows at once. Resolves whether it opened. */
export async function openInstalledApp(appId: string): Promise<boolean> {
  try {
    const { page } = await api<{ page: PublishedPageSummary }>(`/api/pages/${encodeURIComponent(appId)}`);
    return (await openPage({ pageId: page.id, botId: page.botId, threadId: page.threadId, title: page.title }, "window")) !== null;
  } catch {
    return false;
  }
}

export function useExternalChatLinks(state: AppState, dispatch: (action: Action) => void): void {
  const [link, setLink] = useState<string | null>(null);
  const showThreads = useShowThreads();
  useEffect(() => window.ogb?.onChatLink?.(setLink), []);
  // One that arrives at launch waits until the bots have loaded, so it can
  // find its chat; a newer link replaces one still waiting.
  useEffect(() => {
    if (!link || !state.hydrated) return;
    setLink(null);
    const appId = appIdOfLink(link);
    if (appId) {
      void openInstalledApp(appId);
      return;
    }
    // Settings and the shortcuts list are modals over the chat: the link's
    // chat, or its notice, would open behind them. Closing them loses
    // nothing; a backdrop click does it. Dialogs that hold unsaved input
    // (New Bot, a trigger draft) stay open.
    if (state.appSettingsOpen) dispatch({ type: "toggleAppSettings", open: false });
    if (state.shortcutsOpen) dispatch({ type: "toggleShortcuts", open: false });
    openChatLink(dispatch, link, state, showThreads);
  }, [link, state, showThreads, dispatch]);
}
