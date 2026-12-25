// A file an activity names. Click uses the chat's file link: this computer's
// app when the file is here, the preview or a download when the conversation
// serves it, and a visible reason when neither can open it. The label is the
// path as a person reads it (a Sagax folder names itself, so no id is ever on
// screen), with the full path in the tooltip and Copy path.
import { useState } from "react";

import { t } from "@/lib/i18n";
import { humanPath } from "@/lib/short-path";
import { useLocalAbsoluteFileLink, useThreadFileLink } from "@/lib/thread-file-links";
import { ChatFileLink } from "../ChatFileLink";

/** The path as a person reads it, with a break opportunity at the last
 * separator so the file name stays one run (UX gate 2026-12-22). */
function fileLabel(path: string) {
  const label = humanPath(path);
  const cut = label.lastIndexOf("/");
  if (cut < 0) return label;
  return <>{label.slice(0, cut + 1)}<wbr />{label.slice(cut + 1)}</>;
}

export function ActivityFileButton({ threadId, path }: { threadId?: string; path: string }) {
  const named = useThreadFileLink(threadId, path, true);
  const absolute = useLocalAbsoluteFileLink(named ? "" : threadId ? path : "");
  const link = named ?? absolute;
  const [error, setError] = useState("");
  if (link) return <ChatFileLink link={link} code={false} row>{fileLabel(path)}</ChatFileLink>;
  return (
    <button
      type="button"
      data-activity-file={path}
      onClick={() => setError(t("fileLink.missing"))}
      className="flex min-w-0 flex-col items-start gap-0.5 text-left font-mono underline decoration-ink-tertiary/60 decoration-dotted underline-offset-[3px] hover:decoration-solid"
      title={path}
    >
      <span className="min-w-0 break-words">{fileLabel(path)}</span>
      {error && <span role="status" className="ms-1 font-sans text-[12px] text-ink-secondary">{error}</span>}
    </button>
  );
}