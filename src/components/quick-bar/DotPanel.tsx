import { useEffect, type RefObject } from "react";
import { ArrowUp, MessageCircle, Mic, Phone, PhoneOff } from "lucide-react";
import { t } from "@/lib/i18n";
import { formatCallTime } from "@/lib/voice-mode/call-labels";
import { BotAvatar } from "../Avatar";
import { ChatMarkdown } from "../ChatMarkdown";
import { VoiceAlert } from "./VoiceAlert";
import type { Choice, QuickView } from "./protocol";

const pill = "flex min-h-10 flex-1 items-center justify-center gap-2 rounded-full bg-inset text-sm font-medium hover:bg-raised-hover";

export function DotPanel({ view, bot, input, draft, setDraft, field, send, refresh }: {
  view: QuickView; bot: Choice; input: NonNullable<Window["quickPanel"]>["input"];
  draft: string; setDraft: (text: string) => void; field: RefObject<HTMLInputElement | null>;
  send: (text: string) => void; refresh: () => void;
}) {
  const { voice, answer, dot = [] } = view;
  const call = voice?.call;
  const active = voice && voice.dictation.phase !== "idle";
  const botId = bot.id;
  useEffect(() => {
    if (!call) return;
    const timer = window.setInterval(refresh, 1000);
    return () => window.clearInterval(timer);
  }, [call?.startedAt]);
  return <section className="menu-edge space-y-3 rounded-3xl bg-panel p-3 shadow-xl">
    <header className="flex items-center gap-3">
      {dot.includes("dotsAvatar") && <BotAvatar bot={bot} size={48} state="idle" animated={false} />}
      <strong className="min-w-0 flex-1 truncate">{bot.name}</strong>
      {call && <span className="text-sm tabular-nums">{formatCallTime(Date.now() - call.startedAt)}</span>}
      {(call || (voice?.offer && !active && dot.includes("dotsCall"))) &&
        <button type="button" className={"flex h-10 items-center gap-2 rounded-full px-3 text-sm font-semibold text-accent-ink " + (call ? "bg-danger" : "bg-accent")}
          onClick={() => input({ kind: "call", action: call ? "end" : "start", botId })}>
          {call ? <PhoneOff size={18} aria-label={t("call.live.hangUp")} /> : <><Phone size={18} />{t("floatingBots.menu.call")}</>}
        </button>}
    </header>
    {call && <p className="whitespace-pre-line text-center text-sm">{t("dotPanel.continue")}</p>}
    {answer && <div role="log" className="max-h-64 space-y-2 overflow-y-auto break-words text-sm">
      {answer.lines.map(line => <div key={line.id} className={"w-fit max-w-[92%] rounded-2xl p-3 " + (line.user ? "ml-auto bg-accent text-accent-ink" : "bg-inset")}>
        <ChatMarkdown text={line.text} />
      </div>)}
      {answer.error && <p role="alert" className="text-danger">{t("step.sendFailed")}</p>}
    </div>}
    <form className="flex items-center rounded-full border border-border p-1" onSubmit={event => {
      event.preventDefault();
      if (!active) send(draft);
    }}>
      <input ref={field} value={draft} placeholder={t("recordWindow.account.write", { name: bot.name })}
        onChange={event => setDraft(event.target.value)} className="h-10 min-w-0 flex-1 bg-transparent px-3 outline-none" />
      {draft.trim() && !active && <button className="rounded-full bg-accent p-2 text-accent-ink" aria-label={t("chat.send")}><ArrowUp size={20} /></button>}
    </form>
    {!call && <div className="flex gap-2">
      {dot.map(id => {
        if (id === "dotsRead" && !answer && !active) return <button key={id} className={pill} onClick={() => input({ kind: "read", botId })}>
          <MessageCircle size={18} />{t("dotPanel.read")}</button>;
        if (id === "dotsDictate" && voice?.engine && (!answer || active)) return <button key={id} className={pill}
          onClick={() => input({ kind: "dictate", action: active ? "stop" : "start", botId, text: draft })}>
          <Mic size={18} />{t(active ? "composer.dictation.stop" : "shortcuts.item.dictate")}</button>;
        return null;
      })}
    </div>}
    <VoiceAlert voice={voice} selected={botId} input={input} />
  </section>;
}
