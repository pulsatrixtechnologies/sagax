// « Open in a window », an entry of the open page's « ⋯ »
// (src/lib/page-windows.ts): the one entry over a conversation
// (ChatView.tsx-parts/ChatViewPagePanel.tsx) and over My apps
// (PublishedPagesPage.tsx), so the page's bar is the same bar wherever the
// page was opened from (D-20261207-005).
import { AppWindow } from "lucide-react";

import { t } from "@/lib/i18n";
import { openPage } from "@/lib/open-page";
import type { PageAction } from "./PageToolbar";

export function pageOpenWindowAction(page: {
  pageId: string; botId?: string; threadId?: string; title?: string;
}): PageAction | null {
  const { botId, threadId } = page;
  if (!botId || !threadId) return null;
  return {
    id: "open-window", Icon: AppWindow, label: t("pages.openWindow"),
    run: () => { void openPage({ pageId: page.pageId, botId, threadId, title: page.title ?? "" }, "window"); },
  };
}
