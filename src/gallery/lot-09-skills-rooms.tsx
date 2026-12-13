// Gallery for skill install and room plans. ?lang=fr|en&skin=<id>
import { useRef } from "react";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { ApprovalCard } from "@/components/ApprovalCard";
import { ComposerCommandMenu } from "@/components/ComposerCommandMenu";
import { ComposerMentionMenu } from "@/components/Composer.tsx-parts/ComposerMentionMenu";
import { DesktopCapabilitiesProvider } from "@/components/DesktopCapabilities";
import { RoomPlanPanel } from "@/components/group-panel/RoomPlanPanel";
import { loadLocale, t } from "@/lib/i18n";
import { composerGroupCommandMenu } from "@/lib/composer-commands";
import { applySkin, type SkinId } from "@/lib/skins";
import { StoreProvider, type Bot, type Message } from "@/state/store";
import "../styles.css";

const params = new URLSearchParams(location.search);
await loadLocale(params.get("lang") ?? "fr");
applySkin((params.get("skin") ?? "midnight") as SkinId);

const QUILL = { id: "quill", name: "Quill", title: "Notes", color: "blue", soul: "" } as unknown as Bot;

const VERSIONS = [
  { revision: 1, text: "Keep the shore log short." },
  { revision: 2, text: "Add the field note." },
];

function batchMessage(id: string, outcomes: Array<"waiting" | "installed" | "refused" | "failed">): Message {
  const names = ["field-note", "shore-log", "pebble"];
  return {
    id,
    role: "bot",
    kind: "options",
    at: 1,
    card: {
      title: "Install these skills",
      subtitle: "field-note, shore-log, pebble",
      options: ["Allow", "Deny"],
      requestId: `req-${id}`,
      skillRequest: {
        version: 1,
        requestId: `req-${id}`,
        botId: "quill",
        threadId: "lumen",
        stagedId: `staged-${id}`,
        action: "create",
        name: "field-note",
        gist: names.join(", "),
        preview: "name: field-note",
        sha256: "ab".repeat(32),
        warnings: [],
        createdAt: 1,
        batch: names.map((name, index) => ({
          stagedId: `${id}-${name}`,
          name,
          action: "create" as const,
          gist: name,
          outcome: outcomes[index],
          detail: outcomes[index] === "failed" ? "disk full" : undefined,
          preview: name,
          sha256: "cd".repeat(32),
        })),
      },
    },
  } as Message;
}

function Preview() {
  const mentionRef = useRef<HTMLDivElement>(null);
  const commandRef = useRef<HTMLDivElement>(null);
  const commands = composerGroupCommandMenu([], [], "", [{ name: "field-note", description: "A shared note" }]);
  return (
    <div className="min-h-screen bg-app p-8 text-ink">
      <div className="mx-auto flex max-w-[840px] flex-col gap-8">
        <section className="relative h-40">
          <ComposerMentionMenu
            listRef={mentionRef}
            className="static"
            candidates={[
              { id: "app:ledger", name: "Ledger", app: { slug: "ledger" } },
              { id: "bot:quill", name: "Quill", bot: QUILL },
            ]}
            highlight={0}
            roomPeopleCount={0}
            mentionEveryoneCount={0}
            onPick={() => {}}
            onHighlight={() => {}}
          />
        </section>
        <section className="flex flex-col gap-2 rounded-3xl bg-composer px-4 py-3 ring-1 ring-composer-ring">
          <button type="button" className="self-start rounded-full bg-accent px-3 py-1 text-[12.5px] text-white" data-skill-upload-folder="">
            {t("botPanel.skills.upload.folder")}
          </button>
          <p className="text-[12.5px] text-ink-secondary">{t("botPanel.skills.upload.folderHelp")}</p>
          <p className="text-[12.5px] text-ink-secondary">{t("botPanel.skills.upload.companions", { files: "notes/pencil.txt" })}</p>
          <p className="text-[13px] text-ink">{t("connectApps.skill.importMany")}</p>
          <p className="text-[12.5px] text-ink-secondary">{t("connectApps.skill.importManyHelp")}</p>
        </section>
        <ApprovalCard threadId="lumen" bot={QUILL} message={batchMessage("waiting", ["waiting", "waiting", "waiting"])} />
        <ApprovalCard threadId="lumen" bot={QUILL} message={batchMessage("results", ["installed", "refused", "failed"])} />
        <section className="relative h-48">
          <ComposerCommandMenu
            listRef={commandRef}
            className="static"
            items={commands}
            highlight={0}
            loading={false}
            onPick={() => {}}
            onHighlight={() => {}}
          />
        </section>
        <RoomPlanPanel groupId="lumen" canEdit seed={{ versions: VERSIONS, text: "Add the field note.", status: t("room.plan.saved", { revision: 2 }) }} />
        <RoomPlanPanel groupId="lumen-read" canEdit={false} seed={{ versions: VERSIONS, text: "Add the field note." }} />
      </div>
    </div>
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <DesktopCapabilitiesProvider>
      <StoreProvider>
        <Preview />
      </StoreProvider>
    </DesktopCapabilitiesProvider>
  </StrictMode>,
);
