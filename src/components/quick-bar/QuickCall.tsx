import { useId, useRef, useState } from "react";
import { ArrowUp, Expand } from "lucide-react";
import { t } from "@/lib/i18n";
import { mascotHex } from "@/lib/mascot";
import { formatCallTime, phaseLabel } from "@/lib/voice-mode/call-labels";
import { INITIAL_CALL } from "@/lib/voice-mode/call-machine";
import { providerCallOptions } from "@/lib/voice-mode/provider-options";
import { MascotCallPill } from "../floating-bots/MascotCall";
import type { FloatingCall, FloatingCallAction } from "../floating-bots/protocol";
import { CallBarRow } from "../voice-mode/CallBarRow";
import { VoiceModeSettingsPanel, type VoiceModeList } from "../voice-mode/VoiceModeSettingsPanel";
import { KeyCap } from "../KeyCap";
import type { Choice, QuickVoice } from "./protocol";

export function QuickCall({ root, grab, bot, call, voice, input }: {
  root: React.RefObject<HTMLDivElement | null>;
  grab: React.HTMLAttributes<HTMLDivElement>;
  bot: Choice;
  call: FloatingCall;
  voice: QuickVoice;
  input: NonNullable<Window["quickPanel"]>["input"];
}) {
  const [panel, setPanel] = useState<"settings" | "transcript" | null>(null);
  const [list, setList] = useState<VoiceModeList | null>(null);
  const [text, setText] = useState("");
  const gear = useRef<HTMLButtonElement>(null);
  const bubble = useRef<HTMLButtonElement>(null);
  const cardId = useId();
  const act = (action: FloatingCallAction, patch?: Record<string, unknown>, preview?: string) =>
    input({ kind: "call", botId: bot.id, action, patch, voice: preview });
  const fold = () => input({ kind: "fold" });
  const { phase, muted, botAudible, push } = call;
  const status = phaseLabel(phase, muted);
  const accent = mascotHex(bot.color);
  const options = providerCallOptions(call.settings.tts);
  const escape = () => {
    if (!panel) return fold();
    setPanel(null);
    setList(null);
    (panel === "settings" ? gear : bubble).current?.focus();
  };
  if (voice.folded) return (
    <div ref={root} className="py-2 text-ink">
      <div className="mx-auto flex w-fit items-center gap-1 rounded-full bg-elevated p-1 shadow-xl">
        <MascotCallPill call={call} name={bot.name} card={null} onCard={() => {}} hover={() => {}}
          onEvent={event => { if (event.type === "call") act(event.action); }} />
        <button className="grid size-8 place-items-center rounded-full hover:bg-raised" aria-label={t("quickBar.expand")}
          onClick={() => input({ kind: "expand" })}><Expand size={15} /></button>
      </div>
    </div>
  );
  const write = panel === "transcript";
  const settings = panel === "settings";
  const ended = phase === "ended";
  return <div ref={root} {...grab} className="@container/callpill mx-auto w-full max-w-[728px] p-6 text-ink outline-none"
    data-voice-phase={phase} tabIndex={-1} onKeyDown={event => {
      if (event.key === "Escape" && !event.nativeEvent.isComposing) escape();
    }}>
    <CallBarRow bot={bot} state={{ ...INITIAL_CALL, phase, muted, botAudible }} push={push}
      call={{ analysers: { bot: null, mic: null }, interrupt: () => act("interrupt"),
        pushToTalk: down => act(down ? "talk" : "release"), setMuted: next => act(next ? "mute" : "unmute") }}
      dotLevels={voice.dots ?? []} accent={accent} time={formatCallTime(Date.now() - call.startedAt)} status={status}
      gear={gear} bubble={bubble} cardId={cardId} expanded={false} held={phase === "held"} muted={muted}
      settingsOpen={settings} transcriptOpen={write} writeLabel={t("quickBar.write")}
      onEnd={() => act("end")} onReduce={fold} toggle={next => {
        setList(null);
        if (next === "settings" && !settings) act("voices");
        setPanel(next === panel ? null : next);
      }}
      inline={write ? (
        <form id={cardId} className="flex w-64 min-w-0 items-center gap-1 rounded-full bg-raised px-2 py-1"
          onSubmit={event => {
            event.preventDefault();
            if (!text.trim() || ended || phase === "connecting") return;
            input({ kind: "callText", botId: bot.id, text: text.trim() });
            setText("");
          }}>
          <input autoFocus value={text} onChange={event => setText(event.target.value)}
            className="min-w-0 flex-1 bg-transparent px-2 text-sm outline-none"
            placeholder={t("quickBar.message", { name: bot.name })} aria-label={t("quickBar.write")} />
          <button className="grid size-7 place-items-center rounded-full bg-accent text-accent-ink disabled:opacity-40"
            disabled={!text.trim() || ended || phase === "connecting"} aria-label={t("floatingBots.send")}><ArrowUp size={16} /></button>
        </form>
      ) : <span role="status" className={muted || phase === "connecting" || ended || phase === "held"
        ? "text-sm text-ink-secondary" : "sr-only"}>{ended ? call.note : status}</span>} />
    {settings && <div id={cardId} className="menu-edge mt-2 ml-auto max-h-[390px] w-full max-w-[420px] cursor-auto overflow-auto rounded-3xl bg-elevated p-4 shadow-xl">
      <VoiceModeSettingsPanel bot={bot} settings={call.settings} voices={call.voices} voicesError={call.voicesError}
        open={list} onOpen={setList} previewing={call.previewing} call={call.callSettings} enrollment={call.enrollment}
        speeds={options.speeds} languages={options.languages} accent={accent}
        onChange={patch => act("settings", patch)} onCallChange={patch => act("call-settings", patch)}
        onPreview={voiceId => act("preview", undefined, voiceId)} onEnroll={() => act("enroll")} onForget={() => act("forget")} />
      <button className="mt-2 w-full rounded-lg bg-raised p-2 text-sm" onClick={() => act(phase === "held" ? "resume" : "hold")}>
        {t(phase === "held" ? "voiceMode.resume" : "voiceMode.hold")}
      </button>
    </div>}
    <div className="menu-edge mx-auto mt-2 flex w-fit items-center gap-3 rounded-full bg-composer px-4 py-2 text-xs shadow-xl">
      {!ended && (call.note || voice.error || call.notice)}
      {call.note && call.noteRetry !== false && <button className="rounded-full border border-warning/40 px-2.5 py-0.5 hover:bg-warning/10" onClick={() => act("retry")}>{t("voiceMode.retry")}</button>}
      <button className="flex items-center gap-2" onClick={escape}><KeyCap>{t("desktopViewer.keyEscape")}</KeyCap>{t(panel ? "common.close" : "window.minimize")}</button>
    </div>
  </div>;
}
