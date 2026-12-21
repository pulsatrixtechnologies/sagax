// The project's deliverables card (GAP-1a): what this project's conversations
// produced, in one list on the project's page. The index is
// src/lib/project-deliverables.ts: it joins the authorized Library results to
// the project's membership on every read, so a conversation moved out of the
// project (or access lost) drops its rows from here with no retained state.
import { useEffect, useMemo, useState } from "react";
import { Package } from "lucide-react";

import { api, type Bot } from "@/state/store";
import { useStoreFields } from "@/state/store-selector";
import { useAllArtifacts } from "@/lib/artifacts";
import { threadFileUrl, type ThreadFile } from "@/lib/chat-files";
import { t } from "@/lib/i18n";
import { relativeTime } from "@/lib/memory";
import { fetchPageCatalog } from "@/lib/page-catalog";
import { projectDeliverables } from "@/lib/project-deliverables";
import type { ProjectDeliverable } from "@/lib/project-deliverables";
import type { ProjectFolder } from "@/lib/projects";
import type { PublishedPageSummary } from "../../../shared/published-pages";
import { formerArtifactPage } from "../../../shared/page-catalog";
import { viewerActorId } from "@/lib/viewer";
import { FileGlyph, PageRowGlyph } from "../bot-settings/LibraryGlyph";
import { ProjectCard } from "./ProjectContentCards";

/** One row's words and link: a file downloads, a page reads, a former
 * artifact reads through its page frame (D-20261209-036). */
function rowTarget(row: Pick<ProjectDeliverable, "threadId" | "item">) {
  if (row.item.kind === "file") {
    const file = row.item.file;
    return { name: file.name, href: threadFileUrl(row.threadId, file.id), download: file.name as string | undefined, at: file.at, glyph: <FileGlyph threadId={row.threadId} file={file} /> };
  }
  const page = row.item.kind === "page" ? row.item.page : formerArtifactPage(row.item.artifact);
  return { name: page.title, href: page.url ?? page.tokenPath ?? null, download: undefined as string | undefined, at: page.updatedAt, glyph: <PageRowGlyph page={page} /> };
}

export function ProjectDeliverablesCard({ bot, project }: { bot: Bot; project: ProjectFolder }) {
  const { config } = useStoreFields("config");
  const artifacts = useAllArtifacts(true);
  const [pages, setPages] = useState<PublishedPageSummary[] | null>(null);
  const [files, setFiles] = useState<ThreadFile[] | null>(null);
  const threadIds = useMemo(
    () => (bot.tasks ?? []).filter((task) => task.projectId === project.id && task.archivedAt === undefined).map((task) => task.threadId),
    [bot.tasks, project.id],
  );
  // The per-thread listing carries no threadId (and uploads no botId); stamp
  // both from the thread being read, so the index can tell which
  // conversation and bot a file came from.
  const threadsKey = threadIds.join(",");
  useEffect(() => {
    let alive = true;
    setFiles(null);
    void Promise.all(threadIds.map((id) =>
      api<{ files: ThreadFile[] }>(`/api/threads/${encodeURIComponent(id)}/files`)
        .then((body) => (Array.isArray(body.files) ? body.files : []).map((file) => ({ ...file, threadId: id, botId: file.botId ?? bot.id })))
        .catch(() => [] as ThreadFile[]),
    )).then((listings) => {
      if (alive) setFiles(listings.flat());
    });
    return () => { alive = false; };
  }, [threadsKey, bot.id]);
  useEffect(() => {
    let alive = true;
    void fetchPageCatalog().then((list) => { if (alive) setPages(list); }).catch(() => { if (alive) setPages([]); });
    return () => { alive = false; };
  }, []);
  const rows = useMemo(
    () => files && artifacts.artifacts && pages !== null
      ? projectDeliverables([bot], viewerActorId(config), files, artifacts.artifacts, pages)
      : [],
    [bot, config, files, artifacts.artifacts, pages],
  );
  if (!rows.length) return null;
  return (
    <ProjectCard id="deliverables" icon={Package} title={t("projects.deliverables")}>
      <ul data-project-deliverables="" className="-mx-1 flex flex-col">
        {rows.map((row) => {
          const target = rowTarget(row);
          return (
            <li key={`${row.threadId}:${row.projectId}:${row.item.kind}:${target.name}`} data-project-deliverable={target.name} className="group flex min-w-0 items-center gap-2 rounded-md px-1 py-1 text-[13px] text-ink hover:bg-hover">
              {target.glyph}
              {target.href
                ? <a href={target.href} download={target.download} title={target.name} className="min-w-0 flex-1 truncate hover:underline">{target.name}</a>
                : <span title={target.name} className="min-w-0 flex-1 truncate">{target.name}</span>}
              <span className="shrink-0 text-[12px] text-ink-tertiary">{relativeTime(target.at)}</span>
            </li>
          );
        })}
      </ul>
    </ProjectCard>
  );
}