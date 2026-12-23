// A file an activity names. Click uses the chat's file link: this computer's
// app when the file is here, the preview or a download when the conversation
// serves it, and a visible reason when neither can open it.
import { useState } from "react";

import { t } from "@/lib/i18n";
import { useLocalAbsoluteFileLink, useThreadFileLink } from "@/lib/thread-file-links";
import { ChatFileLink } from "../ChatFileLink";

export function ActivityFileButton({ threadId, path }: { threadId?: string; path: string }) {
  const named = useThreadFileLink(threadId, path);
  const absolute = useLocalAbsoluteFileLink(named ? "" : path);
  const link = named ?? absolute;
  const [error, setError] = useState("");
  if (link) return <ChatFileLink link={link} code={false}>{path}</ChatFileLink>;
  return (
    <button
      type="button"
      data-activity-file={path}
      onClick={() => setError(t("fileLink.missing"))}
      className="min-w-0 truncate text-left font-mono underline decoration-ink-tertiary/60 decoration-dotted underline-offset-[3px] hover:decoration-solid"
      title={path}
    >
      {path}
      {error && <span role="status" className="ms-1 font-sans text-[12px] text-ink-secondary">{error}</span>}
    </button>
  );
}
