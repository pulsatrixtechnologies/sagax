// A project's page (D-20261216-056 A, E4 A): two columns. On the left,
// "Start a conversation in Nimbus" then the project's conversations (the
// person's own, not archived, the newest first); on the right the cards
// Place (with Change), Instructions and Files (ProjectContentCards.tsx). The
// header goes back to the Projects page and holds Edit and Delete. A
// conversation opens in the main column as its own conversation
// (D-20261216-058 B), with "Nimbus ›" in its header. The Grok Bot layout
// draws the same project as one of its conversations (ProjectConversationPage.tsx).
import { useState } from "react";
import { FolderOpen, MapPin, Pencil, Send, Trash2 } from "lucide-react";

import { useStoreDispatch, useStoreFields } from "@/state/store-selector";
import { cn } from "@/lib/cn";
import { useInterfaceLayout } from "@/lib/interface-layout";
import { t } from "@/lib/i18n";
import { relativeTime } from "@/lib/memory";
import { openProjectConversation, startProjectConversation } from "@/lib/project-view";
import type { ProjectFolder } from "@/lib/projects";
import { readableError } from "@/lib/plain-error";
import { viewerActorId } from "@/lib/viewer";
import { useConfirm } from "../ConfirmProvider";
import { PAGE_ACTION_BUTTON, PageBody, PageEmpty, PageHeader, PageMenuItem, PageTopStrip, RowMenu } from "../content-page";
import { EditProjectDialog, ProjectPlaceDialog } from "./NewProjectDialog";
import { ProjectFilesCard, ProjectInstructionsCard, ProjectCard } from "./ProjectContentCards";
import { ProjectTabs } from "./ProjectCreations";
import { ProjectBack, ProjectConversationPage, ProjectHead } from "./ProjectConversationPage";
import { ProjectPlaceLine, useProjectPlaceWords } from "./ProjectPlaceLine";
import { projectMembers } from "./useProjectCreations";

const COMPOSER = "flex items-center gap-3 rounded-[22px] border-[0.5px] border-border bg-composer px-4 py-2 text-[14px] text-ink shadow-[0_2px_8px_-1px_#0000000d] focus-within:ring-1 focus-within:ring-focus";

export function ProjectPage({ botId, projectId }: { botId: string; projectId: string }) {
  const { bots, config } = useStoreFields("bots", "config");
  const talk = useInterfaceLayout().projectPages === "conversation";
  const dispatch = useStoreDispatch();
  const confirm = useConfirm();
  const bot = bots.find((candidate) => candidate.id === botId);
  const project = (bot?.projects as ProjectFolder[] | undefined)?.find((folder) => folder.id === projectId && folder.project);
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [dialog, setDialog] = useState<"edit" | "place" | null>(null);
  const back = () => dispatch({ type: "showProjects" });
  const words = useProjectPlaceWords(project ?? { id: projectId, name: "" }, bot ?? {});
  if (!bot || !project) {
    if (talk) {
      return (
        <main data-project-page="" data-project-look="conversation" className="relative flex h-full min-w-0 flex-1 flex-col bg-app text-ink">
          <PageTopStrip />
          <div className="content-card-body relative flex min-h-0 flex-1 flex-col">
            <ProjectHead onBack={<ProjectBack onBack={back} />} />
            <p className="m-auto px-4 text-[14px] leading-5 text-ink-secondary">{t("projects.gone")}</p>
          </div>
        </main>
      );
    }
    return (
      <main data-project-page="" className="relative flex h-full min-w-0 flex-1 flex-col bg-app text-ink">
        <PageTopStrip />
        <PageHeader name="project" icon={FolderOpen} title={t("projects.title")} onBack={back} backLabel={t("projects.back")} topbar />
        <PageBody><PageEmpty icon={FolderOpen}>{t("projects.gone")}</PageEmpty></PageBody>
      </main>
    );
  }
  const conversations = (bot.tasks ?? [])
    .filter((task) => task.projectId === project.id && task.archivedAt === undefined)
    .sort((a, b) => (b.updatedAt ?? b.createdAt ?? 0) - (a.updatedAt ?? a.createdAt ?? 0));
  const start = async () => {
    const text = draft.trim();
    if (!text || sending) return;
    setSending(true);
    setError(null);
    try {
      await startProjectConversation(dispatch, bot, project.id, text);
      setDraft("");
    } catch (failure) {
      setError(readableError(failure));
    } finally {
      setSending(false);
    }
  };
  const remove = async () => {
    const files = project.project?.files ?? 0;
    const ok = await confirm({
      title: t("projects.delete.title", { name: project.name }),
      body: files ? t("projects.delete.bodyFiles", { count: files }) : t("projects.delete.body"),
      confirmLabel: t("common.delete"),
      tone: "danger",
    });
    if (ok) dispatch({ type: "deleteProject", botId: bot.id, projectId: project.id, onDeleted: back });
  };
  const menu = (
    <RowMenu kind="project" manageFocus={talk} menu={{
      name: project.name,
      items: (close) => (
        <>
          <PageMenuItem icon={Pencil} data-project-edit="" onClick={() => { close(); setDialog("edit"); }}>{t("projects.edit")}</PageMenuItem>
          <PageMenuItem icon={Trash2} danger data-project-delete="" onClick={() => { close(); void remove(); }}>{t("projects.delete")}</PageMenuItem>
        </>
      ),
    }} />
  );
  const tabs = (
    <ProjectTabs projectId={project.id}>
      {conversations.length === 0 ? (
        <p data-project-conversations-empty="" className={cn("py-6 text-[13px] text-ink-secondary", talk ? "m-0" : "px-3 text-center")}>{t("projects.conversations.empty")}</p>
      ) : (
        <ul data-project-conversations="" className={cn("flex flex-col", talk && "-mx-3")}>
          {conversations.map((task) => (
            <li key={task.threadId}>
              <button type="button" data-project-conversation={task.threadId} onClick={() => openProjectConversation(dispatch, bot.id, task.threadId)}
                className={cn("flex w-full min-w-0 items-center gap-3 rounded-lg px-3 py-2.5 text-left hover:bg-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60")}>
                <span className="min-w-0 flex-1 truncate text-[14px] text-ink">{task.title?.trim() || t("projects.conversation.untitled")}</span>
                <span className="shrink-0 text-[12.5px] text-ink-tertiary">{relativeTime(task.updatedAt ?? task.createdAt ?? Date.now())}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </ProjectTabs>
  );
  const dialogs = (
    <>
      {dialog === "edit" && <EditProjectDialog botId={bot.id} project={project} onClose={() => setDialog(null)} />}
      {dialog === "place" && <ProjectPlaceDialog botId={bot.id} project={project} onClose={() => setDialog(null)} />}
    </>
  );
  if (talk) {
    // the project's own conversations here, or another bot's in the same project: either has something to list
    const fresh = conversations.length === 0 && projectMembers(bots, viewerActorId(config), project.id).length === 0;
    return <ProjectConversationPage bot={bot} project={project} words={words} menu={menu} content={tabs} fresh={fresh} draft={draft} onDraft={setDraft} sending={sending} error={error}
      onStart={() => void start()} onBack={back} onEdit={() => setDialog("edit")} onPlace={() => setDialog("place")} dialogs={dialogs} />;
  }
  const title = project.emoji ? `${project.emoji} ${project.name}` : project.name;
  return (
    <main data-project-page={project.id} className="relative flex h-full min-w-0 flex-1 flex-col bg-app text-ink">
      <PageTopStrip />
      <PageHeader name="project" icon={FolderOpen} title={title} count={bot.name} subtitle={<ProjectPlaceLine words={words} />} topbar
        onBack={back} backLabel={t("projects.back")}
        actions={(
          <>
            <button type="button" data-project-change-place="" onClick={() => setDialog("place")} className={PAGE_ACTION_BUTTON}><MapPin size={14} aria-hidden="true" />{t("projects.place.changeShort")}</button>
            {menu}
          </>
        )} />
      <PageBody>
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
          <div className="flex min-w-0 flex-col gap-4">
            <form data-project-start="" className={COMPOSER} onSubmit={(event) => { event.preventDefault(); void start(); }}>
              <input value={draft} disabled={sending} onChange={(event) => setDraft(event.target.value)} placeholder={t("projects.start", { name: project.name })} aria-label={t("projects.start", { name: project.name })}
                className="min-h-9 min-w-0 flex-1 text-ellipsis bg-transparent text-ink outline-none placeholder:text-ink-secondary" />
              <button type="submit" disabled={sending || !draft.trim()} aria-label={t("projects.startSend")} title={t("projects.startSend")}
                className="flex size-8 shrink-0 items-center justify-center rounded-full text-ink-secondary hover:bg-hover hover:text-ink disabled:opacity-40"><Send size={15} aria-hidden="true" /></button>
            </form>
            {error && <p role="alert" className="text-[12.5px] text-danger">{error}</p>}
            {tabs}
          </div>
          <div className="flex min-w-0 flex-col gap-3">
            <ProjectCard id="place" icon={MapPin} title={t("projects.place.title")}>
              <ProjectPlaceLine words={words} />
            </ProjectCard>
            <ProjectInstructionsCard botId={bot.id} project={project} />
            <ProjectFilesCard botId={bot.id} project={project} />
          </div>
        </div>
      </PageBody>
      {dialogs}
    </main>
  );
}
