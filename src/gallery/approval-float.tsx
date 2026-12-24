/** #10228: the floating approval copy over the composer, at any width.
 * The reader scrolls up: the transcript's own card leaves the screen and
 * ApprovalReminder floats its copy above the dock. Not part of the packaged
 * app. ?lang=<code>&skin=<id>&width=N. Synthetic data only. */
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BotEditorStore, type Bot, type Message, type useStore } from "../state/store";
import { pendingApprovals } from "../components/PendingApproval";
import { InlineApproval } from "../components/InlineApproval";
import { ComposerPendingStrip } from "../components/Composer.tsx-parts/ComposerPendingStrip";
import { usePinnedWaiting } from "../components/Composer.tsx-parts/PinnedWaitingCard";
import type { ServedWaitingItem } from "../../shared/waiting-items";
import { CHAT_BUBBLE_WIDTH_CLASS } from "../lib/chat-bubble-width";
import { loadLocale, t } from "../lib/i18n";
import { applySkin, readSkin, SKIN_IDS, type SkinId } from "../lib/skins";
import "../styles.css";

const params = new URLSearchParams(location.search);
const skinParam = params.get("skin") as SkinId | null;
applySkin(skinParam && (SKIN_IDS as readonly string[]).includes(skinParam) ? skinParam : readSkin());
const lang = params.get("lang") ?? "fr";
await loadLocale(lang);
const fr = lang === "fr";
const width = Number(params.get("width") ?? 1440);

declare global {
  interface Window { __decisions: unknown[] }
}
window.__decisions = [];
const realFetch = window.fetch.bind(window);
window.fetch = async (input, init) => {
  const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  if (url.includes("/api/auth/session")) return new Response(JSON.stringify({}), { status: 200, headers: { "content-type": "application/json" } });
  if (url.includes("/api/custom-rules/policy")) return new Response(JSON.stringify({ alwaysAllow: true, orgRules: 0 }), { status: 200, headers: { "content-type": "application/json" } });
  return realFetch(input, init);
};

const bot = { id: "bot-orla", name: "Orla", title: "Chief of Staff", color: "violet", threadId: "thread-main", messages: [], tasks: [] } as unknown as Bot;
const store = {
  state: { bots: [bot], instances: [], groups: [], routines: [], config: { viewer: { principalId: "p-ana" } } },
  dispatch: (action: unknown) => { window.__decisions.push(action); },
  flushBotPatches: async () => null,
} as unknown as ReturnType<typeof useStore>;

const COMMAND = "ls /workspace/notes 2>/dev/null; echo READY";
const approvalMessage = {
  id: "ap1", role: "bot", kind: "options", at: 5, text: "", from: { botId: bot.id, name: bot.name, color: "violet" },
  card: {
    requestId: "req-ap1", tool: "Bash", title: fr ? "Autorisation requise" : "Approval needed", subtitle: COMMAND,
    toolInput: JSON.stringify({ command: COMMAND }), options: ["Allow", "Deny"], allowSession: true,
  },
} as unknown as Message;
const pending = pendingApprovals([approvalMessage])[0]!;
const bubbles = Array.from({ length: 40 }, (_, index) => (fr
  ? `Orla : message ${index + 1} du fil, autour de la demande.`
  : `Orla: thread message ${index + 1}, around the request.`));

function Gallery() {
  const items: ServedWaitingItem[] = [{
    id: "req-ap1", kind: "approval", botId: bot.id, botName: bot.name, threadId: "thread-main", messageId: approvalMessage.id, at: 5, ageMs: 0,
    title: "", text: "", options: [], answerWith: "text" as const, freeText: true, skippable: true as const, message: approvalMessage,
  }];
  const pinned = usePinnedWaiting(items, "thread-main", [], [pending], true);
  return (
    <div data-shot="chat" data-approval-column="" className="flex flex-col bg-canvas text-ink" style={{ width, height: width < 600 ? 844 : 900 }}>
      <div className="flex h-12 shrink-0 items-center border-b border-hairline px-4 text-[14px] font-semibold" data-chat-header="">Orla · Chief of Staff</div>
      <div className="relative min-h-0 flex-1">
        <div data-virtual-root="" className="h-full overflow-y-auto overscroll-y-contain px-4 pb-48">
          <div className="mx-auto flex max-w-[760px] flex-col gap-3 pt-4">
            {bubbles.slice(0, 2).map((text) => (
              <div key={text} className={`rounded-[18px] bg-card px-3 py-[7px] text-[13px] leading-5 text-ink ${CHAT_BUBBLE_WIDTH_CLASS.fit}`}>{text}</div>
            ))}
            <InlineApproval pending={pending} threadId="thread-main" bot={bot} askerName={bot.name} />
            {bubbles.slice(2).map((text) => (
              <div key={text} className={`rounded-[18px] bg-card px-3 py-[7px] text-[13px] leading-5 text-ink ${CHAT_BUBBLE_WIDTH_CLASS.fit}`}>{text}</div>
            ))}
          </div>
        </div>
        <div data-composer-dock="" className="pointer-events-none absolute inset-x-0 bottom-0 z-[2]">
          <div className="pointer-events-auto mx-auto w-full max-w-[760px] px-6 pb-6">
            <ComposerPendingStrip bot={bot} pinned={pinned} threadId="thread-main" storeBots={[bot]} approvalBotFor={() => bot} onCancelTurn={() => {}} />
            <div className="rounded-2xl border border-hairline bg-card px-4 py-3 text-[14px] text-ink-secondary">{t("composer.placeholder.approval")}</div>
          </div>
        </div>
      </div>
    </div>
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode><BotEditorStore value={store}><Gallery /></BotEditorStore></StrictMode>,
);