// An artifact visible to this person can have no registry preview (for
// example, a retained artifact or another person's page visible to an
// admin). Its document still comes through the authenticated artifact
// route, and runs in the existing widget sandbox inside the page reader.
import { useEffect, useMemo, useRef, useState } from "react";
import { Loader2 } from "lucide-react";
import geistLatin from "@fontsource-variable/geist/files/geist-latin-wght-normal.woff2?inline";

import { fetchArtifactVersion, useArtifact } from "@/lib/artifacts";
import { acceptWidgetOpen } from "@/lib/sandboxed-open";
import { buildArtifactDocument } from "@/lib/artifact-document";
import { widgetFontFace, type WidgetTheme } from "@/lib/widget-kit";
import type { Artifact } from "../../shared/artifacts";
import { PageUnavailable } from "./PageUnavailable";
import { postSourceData } from "./PageSource";
import { WidgetHost } from "./WidgetHost";

type Snapshot = Pick<Artifact, "html" | "data">;
const FONT_FACE = widgetFontFace(geistLatin);

export function PageArtifactFrame({ botId, id, history, title, look, onClose }: {
  botId: string;
  id: string;
  history: number | null;
  title: string;
  look: WidgetTheme;
  onClose(): void;
}) {
  const frame = useRef<HTMLIFrameElement>(null);
  const { artifact, gone, error } = useArtifact(botId, id);
  const [past, setPast] = useState<{ version: number; snapshot: Snapshot | null } | null>(null);
  useEffect(() => {
    if (history === null) return;
    let active = true;
    const accept = (snapshot: Snapshot | null) => { if (active) setPast({ version: history, snapshot }); };
    void fetchArtifactVersion(botId, id, history).then(accept, () => accept(null));
    return () => { active = false; };
  }, [botId, id, history]);
  const snapshot = history === null ? artifact : past?.version === history ? past.snapshot : null;
  const html = snapshot?.html;
  const data = snapshot?.data;
  const srcDoc = useMemo(
    () => html === undefined ? null : buildArtifactDocument(html, look, FONT_FACE, data),
    // A new refresh result is posted into the current document.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [html, look, history],
  );
  useEffect(() => { postSourceData(frame.current?.contentWindow, data); }, [data]);
  useEffect(() => {
    const open = (event: MessageEvent) => { acceptWidgetOpen(event, frame.current?.contentWindow ?? null); };
    window.addEventListener("message", open);
    return () => window.removeEventListener("message", open);
  }, []);
  if (gone || error || (past?.version === history && !past.snapshot)) {
    return <PageUnavailable kind={gone ? "gone" : "failed"} pageId={id} onClose={onClose} />;
  }
  if (srcDoc === null) {
    return <div className="flex flex-1 items-center justify-center"><Loader2 size={16} className="animate-spin text-ink-secondary" /></div>;
  }
  return (
    <WidgetHost html={srcDoc} title={title} scheme={look.scheme} loading="eager" frame={frame} data-page-viewer-frame=""
      onLoaded={() => postSourceData(frame.current?.contentWindow, data)}
      className="min-h-0 w-full flex-1 border-0 bg-transparent" />
  );
}
