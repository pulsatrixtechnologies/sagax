import { useEffect, useState, type RefObject } from "react";
import { ArrowUp, MessageCircle, Mic, Phone, PhoneOff } from "lucide-react";
import { t } from "@/lib/i18n";
import { formatCallTime } from "@/lib/voice-mode/call-labels";
import { userBubble } from "@/lib/bubble-colors";
import { mascotHex } from "@/lib/mascot";
import { CallWaveDots } from "../voice-mode/CallWaveDots";
import { webLinksAsLabels } from "../../../shared/plain-text";
import { BotAvatar } from "../Avatar";
import { ChatMarkdown } from "../ChatMarkdown";
import { VoiceAlert } from "./VoiceAlert";
import type { Choice, QuickView } from "./protocol";

const pill = "flex min-h-10 flex-1 items-center justify-center gap-2 rounded-full bg-card text-sm font-medium hover:bg-raised-hover";

export function DotPanel({ view, bot, input, draft, setDraft, field, send, transcript }: {
  view: QuickView; bot: Choice; input: NonNullable<Window["quickPanel"]>["input"];
  draft: string; setDraft: (text: string) => void; field: RefObject<HTMLInputElement | null>;
  send: (text: string) => void; transcript: RefObject<HTMLDivElement | null>;
}) {
  const { voice, answer, dot = [] } = view;
  const call = voice?.call;
  const active = voice && voice.dictation.phase !== "idle";
  const botId = bot.id;
  const color = mascotHex(bot.color);
  const { user, userInk } = userBubble(color);
  const primary = { backgroundColor: user, color: userInk };
  const position = (id: string) => dot.indexOf(id);
  const actionOrder = dot.findIndex(id => id === "dotsRead" || id === "dotsDictate");
  const [, refresh] = useState(0);
  useEffect(() => {
    if (!call?.startedAt) return;
    const timer = window.setInterval(() => refresh(n => n + 1), 1000);
    return () => window.clearInterval(timer);
  }, [call?.startedAt]);
  return <section className="relative flex flex-col gap-3 rounded-3xl bg-app p-3 shadow-xl">
    <span aria-hidden="true" className="absolute -top-1 left-1/2 size-3 -translate-x-1/2 rotate-45 bg-app" />
    <header className="flex items-center gap-3">
      {dot.includes("dotsAvatar") && <span style={{ order: position("dotsAvatar") }}><BotAvatar bot={bot} size={52} state="idle" animated={false} /></span>}
      {dot.includes("dotsName") && <strong style={{ order: position("dotsName") }} className="min-w-0 flex-1 truncate">{bot.name}</strong>}
      {call && <span style={{ order: position("dotsCall") }} className="text-sm tabular-nums">{formatCallTime(Date.now() - call.startedAt)}</span>}
      {(call || (voice?.offer && !active && dot.includes("dotsCall"))) &&
        <button type="button" style={{ ...(!call && primary), order: position("dotsCall") }}
          className={"flex h-10 items-center gap-2 rounded-full px-3 text-sm font-semibold hover:brightness-110 " + (call ? "bg-danger text-danger-ink" : "")}
          onClick={() => input({ kind: "call", action: call ? "end" : "start", botId })}>
          {call ? <PhoneOff size={18} aria-label={t("call.live.hangUp")} /> : <><Phone size={18} />{t("floatingBots.menu.call")}</>}
        </button>}
    </header>
    {call && <div className="flex justify-center">
      <CallWaveDots levels={voice?.dots ?? []} analysers={{ mic: null, bot: null }} quiet={false} muted={call.muted} color={color} />
    </div>}
    {call && <p className="whitespace-pre-line text-center text-sm">{t("dotPanel.continue")}</p>}
    {answer && !call && <div ref={transcript} role="log" className="max-h-64 space-y-2 overflow-y-auto break-words text-sm">
      {answer.lines.map(line => <div key={line.id} style={line.user ? primary : undefined} className={"w-fit max-w-[92%] rounded-2xl p-3 " + (line.user ? "ml-auto" : "bg-card")}>
        {line.user ? webLinksAsLabels(line.text) : <ChatMarkdown text={line.text} inert />}
      </div>)}
      {answer.error && <p role="alert" className="text-danger">{t("step.sendFailed")}</p>}
    </div>}
    {dot.includes("dotsWrite") && <form style={{ order: position("dotsWrite") }} className="flex items-center rounded-full border border-border p-1 focus-within:border-focus" onSubmit={event => {
      event.preventDefault();
      if (!active) send(draft);
    }}>
      <input ref={field} value={draft} placeholder={t("recordWindow.account.write", { name: bot.name })}
        onChange={event => setDraft(event.target.value)} className="h-10 min-w-0 flex-1 bg-transparent px-3 outline-none placeholder:text-ink" />
      {draft.trim() && !active && <button style={primary} className="rounded-full p-2 hover:brightness-110" aria-label={t("chat.send")}><ArrowUp size={20} /></button>}
    </form>}
    {!call && (!answer || active) && <div style={{ order: actionOrder }} className="flex gap-2 empty:hidden">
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
