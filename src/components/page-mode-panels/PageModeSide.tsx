// Where an open page mounts the side panel of its mode (PageViewer.tsx):
// one panel at a time, in the one shell (PageModePanel.tsx). Changing mode
// swaps the panel's content in place; leaving the mode keeps the last panel
// as a picture for its way out (PAGE_PANEL_EXIT_MS), then unmounts it.
import { useRef } from "react";
import { Palette, Pencil } from "lucide-react";

import { t } from "@/lib/i18n";
import { annotationPrompt, type PageComment, type PublishedPageSummary, type PageVersionSummary } from "../../../shared/published-pages";
import { useMenuMotion } from "../MenuMotion";
import { PAGE_MODE_LABEL, type PagePanel } from "../page-toolbar-mode";
import { PageAnnotationsPanel } from "./PageAnnotationsPanel";
import { PageCommentsPanel } from "./PageCommentsPanel";
import { PageDesignSystemPanel } from "./PageDesignSystemPanel";
import { PageEditorPanel } from "./PageEditorPanel";
import { PAGE_PANEL_EXIT_MS, PageModePanel, PanelLoading, type PanelShell } from "./PageModePanel";
import { PageVersionsPanel } from "./PageVersionsPanel";
import type { Annotation, PageCall } from "./page-mode-data";

export function PageModeSide({ panel, page, pageId, title, version, shown, busy, call, annotations, setAnnotations, sent, onSendNotes, onPage, onPick, onSaved, onClose, className }: {
  /** The panel of the mode that is on, or none. */
  panel: PagePanel | null;
  page: PublishedPageSummary | null;
  pageId: string;
  title: string;
  /** The version on screen, and its entry in the page's list. */
  version: number | null;
  shown: PageVersionSummary | undefined;
  busy: boolean;
  call: PageCall;
  annotations: Annotation[];
  setAnnotations(update: (list: Annotation[]) => Annotation[]): void;
  sent: boolean;
  /** Send the notes' message to the page's bot, in its conversation. */
  onSendNotes(text: string): void;
  onPage(page: PublishedPageSummary): void;
  onPick(version: number): void;
  onSaved(page: PublishedPageSummary, version: number): void;
  onClose(): void;
  className?: string;
}) {
  const open = page !== null && panel !== null;
  const motion = useMenuMotion(open, PAGE_PANEL_EXIT_MS);
  const last = useRef(panel);
  if (panel) last.current = panel;
  const which = panel ?? last.current;
  if (!motion.shown || !page || !which) return null;
  const shell: PanelShell = { name: t(PAGE_MODE_LABEL[which]), motion, onClose, className };
  if (which === "comments") {
    return <PageCommentsPanel shell={shell} pageId={pageId} version={version} count={page.comments ?? 0} call={call} onCount={(count) => onPage({ ...page, comments: count })} />;
  }
  if (which === "versions") return <PageVersionsPanel shell={shell} page={page} version={version} onPick={onPick} />;
  if (which === "annotate") {
    const message = annotationPrompt({ title, version: version ?? 0, items: annotations, lang: document.documentElement.lang.startsWith("en") ? "en" : "fr" });
    return (
      <PageAnnotationsPanel shell={shell} annotations={annotations} setAnnotations={setAnnotations} sent={sent} busy={busy} message={message}
        onSend={() => onSendNotes(message)}
        onComment={async (item) => {
          const answer = await call<{ comment: PageComment }>("/comments", { method: "POST", body: JSON.stringify({ text: item.note || item.anchor.text || item.anchor.tag, version, anchor: item.anchor }) });
          if (answer) onPage({ ...page, comments: (page.comments ?? 0) + 1 });
          return Boolean(answer);
        }} />
    );
  }
  // the editor and the design systems work on the version on screen
  if (!shown) return <PageModePanel {...shell} panel={which} icon={which === "edit" ? Pencil : Palette}><PanelLoading /></PageModePanel>;
  if (which === "edit") return <PageEditorPanel shell={shell} pageId={pageId} version={shown.n} page={page} busy={busy} call={call} onSaved={onSaved} />;
  return <PageDesignSystemPanel shell={shell} version={shown.n} page={page} busy={busy} call={call} onSaved={onSaved} />;
}
