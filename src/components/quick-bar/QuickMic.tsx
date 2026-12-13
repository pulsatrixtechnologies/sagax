import { useEffect, useRef } from "react";
import { AudioLines } from "lucide-react";
import { t } from "@/lib/i18n";
import { botCtaColors } from "@/lib/voice-cta";
import { isDictationHold } from "@/lib/composer-dictation";
import { ComposerMicButton, DictationChip } from "../ComposerControls";
import type { Choice, QuickVoice } from "./protocol";

export function QuickMic({ voice, bot, draft, input, send }: {
  voice: QuickVoice;
  bot: Choice;
  draft: string;
  input: NonNullable<Window["quickPanel"]>["input"];
  send: (value: string) => void;
}) {
  const { engine, offer, dictation } = voice;
  const active = dictation.phase !== "idle";
  const pointer = useRef(false);
  const held = useRef<number | null>(null);
  const pending = useRef(false);
  const dictate = (action: "start" | "stop" | "cancel") =>
    input({ kind: "dictate", action, botId: bot.id, text: action === "start" ? draft : undefined });
  const press = () => {
    if (!engine || active || held.current !== null) return;
    held.current = Date.now();
    dictate("start");
  };
  const release = () => {
    if (held.current === null) return;
    if (isDictationHold(held.current, Date.now())) dictate("stop");
    held.current = null;
    window.setTimeout(() => { pointer.current = false; }, 0);
  };
  useEffect(() => {
    if (active || !pending.current) return;
    pending.current = false;
    if (!voice.error) send(dictation.text ?? draft);
  }, [active, dictation.text, draft, send, voice.error]);
  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (!engine || !e.metaKey || e.key.toLowerCase() !== "d") return;
      e.preventDefault();
      if (!e.repeat) {
        if (active) dictate("stop");
        else press();
      }
    };
    const up = (e: KeyboardEvent) => { if (e.key.toLowerCase() === "d") release(); };
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    window.addEventListener("pointerup", release);
    window.addEventListener("pointercancel", release);
    return () => {
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
      window.removeEventListener("pointerup", release);
      window.removeEventListener("pointercancel", release);
    };
  });
  return <>
    {engine && <ComposerMicButton engine={engine} shortcut="⌘D" hidden={active}
      onPress={() => { pointer.current = true; press(); }}
      onRelease={release} onClick={() => {
        if (!pointer.current) dictate("start");
        pointer.current = false;
      }} />}
    {active ? <DictationChip seconds={dictation.seconds} levels={dictation.levels}
      processing={dictation.phase === "processing"} sendTone={botCtaColors(bot.color)}
      onStop={() => dictate("stop")} onCancel={() => dictate("cancel")}
      onSend={() => { pending.current = true; dictate("stop"); }} />
      : offer && !draft.trim() && <button type="button" aria-label={t("voiceMode.start", { name: bot.name })}
        className="grid size-10 place-items-center rounded-full bg-ink text-panel hover:opacity-90"
        onClick={() => input({ kind: "call", botId: bot.id, action: "start" })}><AudioLines size={19} /></button>}
  </>;
}
