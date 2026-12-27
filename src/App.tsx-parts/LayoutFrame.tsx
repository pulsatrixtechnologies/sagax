// The frame a layout draws around the main column. Only the Dots layout draws
// one, for its work review sheet (#8717), opened over the conversation on its
// chord alone; every other layout gets the main column back untouched.
import { useCallback, useEffect, useLayoutEffect, useState, type ReactNode } from "react";
import "../styles/layout-claude.css";
import "../styles/layout-claude-small.css";
import { useLayoutMainBot } from "@/components/layout-main-bot";
import { WorkReview } from "@/components/WorkReview";
import { DOTS_WORK_REVIEW_EVENT } from "@/lib/dots-events";
import { interfaceLayoutChoice } from "@/lib/interface-layout";
import { useStoreSelector } from "@/state/store-selector";

export function LayoutFrame({ children }: { children: ReactNode }) {
  const [drafts] = useState(() => new Map<string, string>());
  const selectedId = useStoreSelector((state) => state.selectedId);
  const activeView = useStoreSelector((state) => state.activeView);
  const layout = interfaceLayoutChoice.use();
  const dots = layout === "dots";
  // the root says which layout is worn, so a layout's own sheet (styles/layout-claude.css)
  // reaches the menus and windows drawn outside the shell
  useLayoutEffect(() => {
    document.documentElement.dataset.interfaceLayout = layout;
    return () => { delete document.documentElement.dataset.interfaceLayout; };
  }, [layout]);
  const [review, setReview] = useState(false);
  const mainBot = useLayoutMainBot();
  const closeReview = useCallback(() => setReview(false), []);
  // a conversation opened (the sidebar, a link) or another screen closes the sheet
  useEffect(() => setReview(false), [selectedId, activeView]);
  useEffect(() => {
    if (!dots) return;
    const open = () => setReview(true);
    window.addEventListener(DOTS_WORK_REVIEW_EVENT, open);
    return () => window.removeEventListener(DOTS_WORK_REVIEW_EVENT, open);
  }, [dots]);
  if (!dots || !review) return children;
  return (
    <div data-layout-frame="" className="relative flex min-h-0 w-full flex-1 flex-col items-center bg-app">
      {children}
      <WorkReview key={mainBot?.threadId ?? ""} bot={mainBot} drafts={drafts} onClose={closeReview} />
    </div>
  );
}
