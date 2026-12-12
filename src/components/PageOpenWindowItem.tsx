// « Open in a window », an entry of the open page's « ⋯ »
// (src/lib/page-windows.ts): the one entry over a conversation
// (ChatView.tsx-parts/ChatViewPagePanel.tsx) and over My apps
// (PublishedPagesPage.tsx), so the page's bar is the same bar wherever the
// page was opened from (D-20261207-005).
import { AppWindow } from "lucide-react";

import { t } from "@/lib/i18n";
import { openPage } from "@/lib/open-page";
import { MenuItem } from "./bot-settings/FilesSection";

export function PageOpenWindowItem({ page, close }: {
  page: { pageId: string; botId?: string; threadId?: string; title?: string };
  close(): void;
}) {
  const { botId, threadId } = page;
  if (!botId || !threadId) return null;
  return (
    <MenuItem icon={<AppWindow size={14} />} label={t("pages.openWindow")} data-page-open-window="" onClick={() => {
      close();
      void openPage({ pageId: page.pageId, botId, threadId, title: page.title ?? "" }, "window");
    }} />
  );
}
