import { useEffect, useMemo, useState } from "react";

import { api, ApiError, type Bot } from "@/state/store";
import { useArtifactsChanged, fetchAllArtifacts } from "@/lib/artifacts";
import type { ThreadFile } from "@/lib/chat-files";
import { fetchPageCatalog } from "@/lib/page-catalog";
import { projectDeliverables } from "@/lib/project-deliverables";
import { projectList } from "@/lib/projects";

// Match folder ids, never names. Keep the bot with its thread even if two
// bots have the same local thread id.
export function projectMembers(bots: Bot[], viewer: string, projectId: string) {
  const members = new Set(projectList(bots, viewer)
    .filter(entry => entry.project.id === projectId).map(entry => entry.bot.id));
  return bots.filter(bot => members.has(bot.id)).map(bot => ({
    id: bot.id, name: bot.name, projects: bot.projects, ownerUserId: bot.ownerUserId,
    tasks: (bot.tasks ?? []).filter(task =>
      task.projectId === projectId && task.archivedAt === undefined && !task.hidden),
  })).filter(bot => bot.tasks.length);
}

type Members = ReturnType<typeof projectMembers>;

async function loadCreations(members: Members) {
  const threads = members.flatMap(bot => bot.tasks.map(async ({ threadId }) => {
    try {
      const { files } = await api<{ files: ThreadFile[] }>(`/api/threads/${encodeURIComponent(threadId)}/files`);
      return { botId: bot.id, threadId, files: files.filter(file => file.available !== false)
        .map(file => ({ ...file, threadId, botId: file.botId ?? bot.id })) };
    } catch (error) {
      // A catalog entry alone never grants access to a conversation.
      if (error instanceof ApiError && (error.status === 403 || error.status === 404)) return null;
      throw error;
    }
  }));
  const [listings, pages, artifacts] = await Promise.all([Promise.all(threads), fetchPageCatalog(), fetchAllArtifacts()]);
  return { listings: listings.filter(entry => entry !== null), pages, artifacts };
}

// The caller keys this hook's component by viewer and membership. A move
// or a change of account discards cached authorizations before painting.
export function useProjectCreations(members: Members, viewer: string) {
  const [data, setData] = useState<Awaited<ReturnType<typeof loadCreations>> | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const retry = () => setAttempt(value => value + 1);
  useArtifactsChanged(retry);
  useEffect(() => {
    let alive = true;
    setFailed(false);
    setData(null);
    if (members.length) {
      void loadCreations(members).then(result => { if (alive) setData(result); })
        .catch(() => { if (alive) setFailed(true); });
    }
    return () => { alive = false; };
  }, [attempt]);
  const rows = useMemo(() => {
    if (!data) return [];
    const readable = members.map(bot => ({
      ...bot, tasks: bot.tasks.filter(task => data.listings.some(entry =>
        entry.botId === bot.id && entry.threadId === task.threadId)),
    }));
    return projectDeliverables(readable, viewer, data.listings.flatMap(entry => entry.files), data.artifacts, data.pages)
      .sort((a, b) => b.item.at - a.item.at).map(row => {
        const bot = readable.find(member => member.id === row.botId)!;
        const task = bot.tasks.find(entry => entry.threadId === row.threadId)!;
        const { item } = row;
        const name = item.kind === "file" ? item.file.name : item.kind === "page" ? item.page.title : item.artifact.title;
        return { ...row, name, bot: bot.name, conversation: task.title?.trim() };
      });
  }, [members, viewer, data]);
  return { rows, retry, failed, loading: members.length > 0 && !failed && !data };
}

export type Creation = ReturnType<typeof useProjectCreations>["rows"][number];
