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
  if (!entry) return null;
  const listening = voice && voice.dictation.phase !== "idle";
  const busy = listening || entry.creating;
  const fresh = t("palette.cmd.newConversation");
  const choose = (botId: string, threadId?: string) => {
    toggle(false);
    input({ kind: "choose", botId, threadId });
  };
  const row = "block w-full truncate rounded-lg px-3 py-2 text-left hover:bg-ink/5";
  return <section data-page-stage-chat="" className="rounded-2xl border border-composer-ring bg-raised p-5 shadow-xl">
    <div className="mb-4 flex items-center gap-2 text-sm font-medium">
      {busy ? <span>{entry.current ?? fresh}</span> : <button aria-expanded={menu} className="flex min-w-0 items-center gap-2" onClick={() => toggle(!menu)}>
        <span className="truncate">{entry.current ?? fresh}</span><ChevronDown size={16} />
      </button>}
      {voice && !entry.creating && <div className="ml-auto flex items-center gap-2 text-ink-secondary">
        {listening && <button onClick={() => input({ kind: "dictate", action: "stop", botId: bot.id })}>
          {t("composer.dictation.stop")}
        </button>}
        <QuickMic key={bot.id} bot={bot} voice={voice} draft={draft} input={input} />
      </div>}
    </div>
    {menu && !busy && <div data-entry-choices className="mb-3 max-h-64 overflow-auto border-b border-hairline text-sm">
      {bots.map(b => <button key={b.id} className={row} onClick={() => choose(b.id)}>
        {fresh}{bots.length > 1 && " · " + b.name}
      </button>)}
      {entry.recent.map(chat => <button key={chat.botId + ":" + chat.threadId} className={row} onClick={() => choose(chat.botId, chat.threadId)}>
        {chat.title}{bots.length > 1 && " · " + bots.find(b => b.id === chat.botId)?.name}
      </button>)}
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
      {entry.creating ? <span role="status">{t("floatingBots.thinking")}</span> : !listening && draft.trim() &&
        <ComposerSendButton label={t("chat.send")} title={t("chat.send")} disabled={false} queued={false} onClick={() => send(draft)} />}
    </div>
    {entry.failed && <p role="alert">{t("stream.freshFailed")}</p>}
    {view.permission?.canPick && view.target && !busy &&
      <button className="mt-4 w-full border-t border-hairline pt-3 text-left text-sm text-ink-secondary hover:text-ink"
        onClick={() => input({ kind: "permission", action: "pick" })}>{t("quickBar.attach")}</button>}
  </section>;
}
