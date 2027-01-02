import { useId } from "react";
import { moveMenuFocus } from "@/lib/menu-keys";
import { plainPreviewText } from "@/lib/plain-preview";
import { ChevronDown } from "lucide-react";
import { t } from "@/lib/i18n";
import { ComposerSendButton } from "../ComposerControls";
import { QuickMic } from "./QuickMic";
import { barPlaceholder } from "./placeholder";
import type { Choice, QuickView } from "./protocol";

export function QuickEntry({ view, bot, input, field, draft, setDraft, send, top, menu, toggle }: {
  view: QuickView;
  bot: Choice;
  input: NonNullable<Window["quickPanel"]>["input"];
  field: React.RefObject<HTMLInputElement | null>;
  draft: string;
  setDraft: (text: string) => void;
  send: (text: string) => void;
  top: React.ReactNode;
  menu: boolean;
  toggle: (open: boolean) => void;
}) {
  const { entry, voice, bots } = view;
  const menuId = useId();
  if (!entry) return null;
  const listening = voice && voice.dictation.phase !== "idle";
  const busy = listening || entry.creating;
  const fresh = t("palette.cmd.newConversation");
  const choose = (botId: string, threadId?: string) => {
    toggle(false);
    input({ kind: "choose", botId, threadId });
  };
  const title = (raw: string) => plainPreviewText(raw).trim() || `${t("activity.view.conversation")} (${t("ids.untitled")})`;
  const current = entry.current === undefined ? fresh : title(entry.current);
  const focus = "focus-visible:outline-2 focus-visible:outline-focus";
  const row = (id: string, label: string, threadId?: string) => {
    const name = bots.length > 1 && bots.find(b => b.id === id)?.name;
    return <button key={JSON.stringify([id, threadId])} type="button" role="menuitem" title={label}
      className={`flex w-full items-center gap-1 rounded-lg px-3 py-2 text-left hover:bg-ink/5 focus-visible:-outline-offset-2! ${focus}`}
      onClick={() => choose(id, threadId)}>
      <span className="truncate">{label}</span>
      {name && <span className="max-w-[45%] shrink-0 truncate">{" · " + name}</span>}
    </button>;
  };
  return <section data-page-stage-chat="" className="animate-pop-in origin-top rounded-2xl border border-composer-ring bg-raised p-5 shadow-xl">
    <div className="mb-4 flex items-center gap-2 text-sm font-medium">
      {busy ? <span className="truncate">{current}</span> : <button type="button" aria-haspopup="menu"
        aria-expanded={menu} aria-controls={menu ? menuId : undefined} className={`flex min-w-0 items-center gap-2 rounded ${focus}`} onClick={() => toggle(!menu)}>
        <span className="truncate">{current}</span><ChevronDown size={16} />
      </button>}
      {voice && !entry.creating && <div className="ml-auto flex items-center gap-2 text-ink-secondary">
        {listening && <button type="button" className={focus} onClick={() => input({ kind: "dictate", action: "stop", botId: bot.id })}>
          {t("composer.dictation.stop")}
        </button>}
        <QuickMic key={bot.id} bot={bot} voice={voice} draft={draft} input={input} />
      </div>}
    </div>
    {menu && !busy && <div data-entry-choices id={menuId} role="menu" aria-label={t("activity.view.conversation")}
      className="mb-3 max-h-64 overflow-auto border-b border-hairline text-sm"
      onKeyDown={event => {
        if (event.key === "Enter" && event.target instanceof HTMLButtonElement && !event.nativeEvent.isComposing) {
          event.preventDefault();
          if (!event.repeat) event.target.click();
        }
        if (moveMenuFocus(event.currentTarget, event.key, document.activeElement)) event.preventDefault();
      }}>
      {bots.map(b => row(b.id, fresh))}
      {entry.recent.map(chat => row(chat.botId, title(chat.title), chat.threadId))}
    </div>}
    {top}
    <div className="flex items-center justify-between gap-3">
      <input ref={field} className="min-w-0 flex-1 bg-transparent text-lg outline-none"
        placeholder={listening ? t("voiceMode.listening") : barPlaceholder(bot, Boolean(view.answer))} aria-label={t("quickBar.message", { name: bot.name })}
        value={draft} onClick={() => toggle(false)} readOnly={busy}
        onChange={event => { setDraft(event.target.value); toggle(false); }}
        onKeyDown={event => {
          if (event.key === "Enter" && !event.nativeEvent.isComposing && !event.repeat && !busy) send(draft);
        }} />
      {entry.creating ? <span role="status">{t("folder.creating")}</span> : !listening && draft.trim() &&
        <ComposerSendButton label={t("chat.send")} title={t("chat.send")} disabled={false} queued={false} onClick={() => send(draft)} />}
    </div>
    {entry.failed && <p role="alert" className="mt-3 text-sm text-danger">{t("quickBar.createFailed")}</p>}
    {view.permission?.canPick && view.target && !busy &&
      <button type="button" className={`${focus} mt-4 w-full border-t border-hairline pt-3 text-left text-sm text-ink-secondary hover:text-ink`}
        onClick={() => input({ kind: "permission", action: "pick" })}>{t("quickBar.attach")}</button>}
  </section>;
}
