import { useId, useState } from "react";
import { ArrowUp, Expand, Hand, MessageSquareMore, Settings } from "lucide-react";
import { t } from "@/lib/i18n";
import { cn } from "@/lib/cn";
import { mascotHex } from "@/lib/mascot";
import { providerCallOptions } from "@/lib/voice-mode/provider-options";
import { MascotCallPill } from "../floating-bots/MascotCall";
import type { FloatingCall, FloatingCallAction } from "../floating-bots/protocol";
import { VoiceModeSettingsPanel, type VoiceModeList } from "../voice-mode/VoiceModeSettingsPanel";
import type { Choice, QuickVoice } from "./protocol";

type Input = NonNullable<Window["quickPanel"]>["input"];
export type CallPanel = "settings" | "transcript";

const ROUND = "grid size-9 shrink-0 place-items-center rounded-full text-ink-secondary hover:bg-ink/5 hover:text-ink";

/** What a call carries beyond the bar's own row (wave, phase, mute, hang up), under the compact bar in the Quick
 * bar's window (D-20261217-018): push to talk, the call's settings with hold, writing during the call, its note
 * with Try again, and minimize. */
export function CallTools({ bot, call, voice, input, open, toggle, escape, gear, bubble }: {
  bot: Choice;
  call: FloatingCall;
  voice: QuickVoice;
  input: Input;
  open: CallPanel | null;
  toggle: (next: CallPanel) => void;
  escape: () => void;
  gear: React.RefObject<HTMLButtonElement | null>;
  bubble: React.RefObject<HTMLButtonElement | null>;
}) {
  const [list, setList] = useState<VoiceModeList | null>(null);
  const [text, setText] = useState("");
  const cardId = useId();
  const act = (action: FloatingCallAction, patch?: Record<string, unknown>, preview?: string) =>
    input({ kind: "call", botId: bot.id, action, patch, voice: preview });
  const { phase, muted, push } = call;
  const accent = mascotHex(bot.color);
  const options = providerCallOptions(call.settings.tts);
  const ended = phase === "ended";
  const held = phase === "held";
  const line = ended ? call.note : call.note || voice.error || call.notice;
  const show = (next: CallPanel) => {
    setList(null);
    toggle(next);
  };
  return <>
    <div data-voice-controls className="menu-edge mx-auto mt-2 flex w-fit max-w-full items-center gap-1 rounded-full bg-composer p-1 text-xs shadow-xl">
      {push && <button type="button" data-voice-ptt aria-label={t("voiceMode.pushToTalk")} title={t("voiceMode.pushHint")}
        disabled={muted || held} className={cn(ROUND, "disabled:opacity-40", phase === "hearing" && "bg-accent text-accent-ink")}
        onPointerDown={event => {
          event.currentTarget.setPointerCapture?.(event.pointerId);
          act("talk");
        }}
        onPointerUp={() => act("release")} onPointerCancel={() => act("release")}><Hand size={16} /></button>}
      <button ref={gear} type="button" data-voice-gear aria-label={t("call.live.settings")} title={t("voiceMode.settings")}
        aria-expanded={open === "settings"} aria-controls={open === "settings" ? cardId : undefined}
        className={cn(ROUND, open === "settings" && "text-ink ring-2 ring-ink/40")} onClick={() => show("settings")}><Settings size={16} /></button>
      <button ref={bubble} type="button" data-voice-transcript-toggle aria-label={t("quickBar.write")} title={t("quickBar.write")}
        aria-expanded={open === "transcript"} aria-controls={open === "transcript" ? cardId : undefined}
        className={cn(ROUND, open === "transcript" && "bg-ink text-panel hover:bg-ink hover:text-panel")}
        onClick={() => show("transcript")}><MessageSquareMore size={16} /></button>
      {line && <span role="status" className="min-w-0 truncate px-1 text-ink-secondary">{line}</span>}
      {call.note && call.noteRetry !== false && <button type="button"
        className="rounded-full border border-warning/40 px-2.5 py-0.5 hover:bg-warning/10" onClick={() => act("retry")}>{t("voiceMode.retry")}</button>}
      <button type="button" className="rounded-full px-3 py-1.5 hover:bg-ink/5" onClick={escape}>{t(open ? "common.close" : "window.minimize")}</button>
    </div>
    {open === "settings" && <div id={cardId} className="menu-edge mt-2 max-h-[390px] w-full cursor-auto overflow-auto rounded-3xl bg-elevated p-4 shadow-xl">
      <VoiceModeSettingsPanel bot={bot} settings={call.settings} voices={call.voices} voicesError={call.voicesError}
        open={list} onOpen={setList} previewing={call.previewing} call={call.callSettings} enrollment={call.enrollment}
        speeds={options.speeds} languages={options.languages} accent={accent}
        onChange={patch => act("settings", patch)} onCallChange={patch => act("call-settings", patch)}
        onPreview={voiceId => act("preview", undefined, voiceId)} onEnroll={() => act("enroll")} onForget={() => act("forget")} />
      <button type="button" className="mt-2 w-full rounded-lg bg-raised p-2 text-sm" onClick={() => act(held ? "resume" : "hold")}>
        {t(held ? "voiceMode.resume" : "voiceMode.hold")}
      </button>
    </div>}
    {open === "transcript" && <form id={cardId} data-call-write className="menu-edge mt-2 flex items-center gap-1 rounded-full bg-composer px-2 py-1 shadow-xl"
      onSubmit={event => {
        event.preventDefault();
        if (!text.trim() || ended || phase === "connecting") return;
        input({ kind: "callText", botId: bot.id, text: text.trim() });
        setText("");
      }}>
      <input autoFocus value={text} onChange={event => setText(event.target.value)}
        className="h-9 min-w-0 flex-1 bg-transparent px-2 text-sm outline-none"
        placeholder={t("quickBar.message", { name: bot.name })} aria-label={t("quickBar.write")} />
      <button type="submit" className="grid size-8 place-items-center rounded-full bg-accent text-accent-ink disabled:opacity-40"
        disabled={!text.trim() || ended || phase === "connecting"} aria-label={t("floatingBots.send")}><ArrowUp size={16} /></button>
    </form>}
  </>;
}

/** A minimized call: its pill at the top of the bar's screen, the call's controls live, and Expand brings the bar
 * back where it was. */
export function FoldedCall({ root, bot, call, input }: {
  root: React.RefObject<HTMLDivElement | null>;
  bot: Choice;
  call: FloatingCall;
  input: Input;
}) {
  return (
    <div ref={root} className="py-2 text-ink">
      <div className="mx-auto flex w-fit items-center gap-1 rounded-full bg-elevated p-1 shadow-xl">
        <MascotCallPill call={call} name={bot.name} card={null} onCard={() => {}} hover={() => {}}
          onEvent={event => { if (event.type === "call") input({ kind: "call", botId: bot.id, action: event.action }); }} />
        <button type="button" className="grid size-8 place-items-center rounded-full hover:bg-raised" aria-label={t("quickBar.expand")}
          onClick={() => input({ kind: "expand" })}><Expand size={15} /></button>
      </div>
    </div>
  );
}
