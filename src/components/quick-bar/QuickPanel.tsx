import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Check, Expand, X } from "lucide-react";
import { activeLocale, loadLocale, t } from "@/lib/i18n";
import { mascotHex } from "@/lib/mascot";
import { formatCallTime, phaseLabel } from "@/lib/voice-mode/call-labels";
import { webLinksAsLabels } from "../../../shared/plain-text";
import { BotAvatar } from "../Avatar";
import { ChatMarkdown } from "../ChatMarkdown";
import { applyFloatingTheme } from "../floating-bots/theme";
import "../floating-bots/floating-bots.css";
import { DotPanel } from "./DotPanel";
import { QuickEntry } from "./QuickEntry";
import { VoiceAlert } from "./VoiceAlert";
import { CompactBar } from "./CompactBar";
import { PermissionCard } from "./PermissionCard";
import { PickChips, PickNote } from "./PickChips";
import { PickOverlay } from "./PickOverlay";
import { barPlaceholder } from "./placeholder";
import { CallTools, FoldedCall, type CallPanel } from "./QuickCall";
import type { PermissionAction, QuickView } from "./protocol";

type Bridge = NonNullable<Window["quickPanel"]>;

// What takes a press for its own use: a control, the answer's text, a slider. Anywhere else, the press grabs the bar.
const OWN = 'input, button, [role="log"], [role="slider"]';

// The shell moves the window and reads the pointer itself: the page only says when the pointer takes the bar and moves.
function useGrab(input: Bridge["input"]) {
  const [held, setHeld] = useState<number>();
  const free = (event: React.MouseEvent) => {
    if (event.button !== 0) return false;
    for (let node = event.target as Element | null; node && node !== event.currentTarget; node = node.parentElement) {
      // An area that scrolls keeps the press too: it may be on its scrollbar.
      if (node.matches(OWN) || /auto|scroll/.test(getComputedStyle(node).overflowY)) return false;
    }
    return true;
  };
  const drop = () => setHeld(undefined);
  return {
    style: { cursor: held === undefined ? "grab" : "grabbing" },
    // The press moves no focus: the field keeps the keyboard during and after the move.
    onMouseDown: (event: React.MouseEvent) => { if (free(event)) event.preventDefault(); },
    onPointerDown: (event: React.PointerEvent) => {
      if (!free(event)) return;
      try { event.currentTarget.setPointerCapture(event.pointerId); } catch { /* a pointer already gone */ }
      setHeld(event.pointerId);
      input({ kind: "grab" });
    },
    onPointerMove: (event: React.PointerEvent) => {
      if (event.pointerId !== held) return;
      if (event.buttons & 1) input({ kind: "move" });
      else drop();
    },
    onPointerUp: drop,
    onPointerCancel: drop,
  };
}

export function QuickPanel() {
  const [view, setView] = useState<QuickView>();
  useEffect(() => window.quickPanel?.subscribe(setView), []);
  if (!view || !window.quickPanel) return null;
  if (view.picking) return <PickOverlay view={view} input={window.quickPanel.input} />;
  return <QuickBar view={view} input={window.quickPanel.input} />;
}

/** The one Quick bar (D-20261217-018): the compact bar the point layer draws too, at the place the large bar opened
 * (D-20261217-017). What the large bar carried hangs under it: the bot list (its avatar), the answer with Open in
 * the app, the permission guide, why a pick gave nothing, a voice failure with its way out, and a call's own tools. */
export function QuickBar({ view, input }: { view: QuickView; input: Bridge["input"] }) {
  const [draft, setDraft] = useState("");
  const [menu, setMenu] = useState(false);
  const [tools, setTools] = useState<CallPanel | null>(null);
  const [, refresh] = useState(0);
  const { style: grabStyle, ...grab } = useGrab(input);
  const root = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const transcript = useRef<HTMLDivElement>(null);
  const gear = useRef<HTMLButtonElement>(null);
  const bubble = useRef<HTMLButtonElement>(null);
  // Opening the bar starts picking at once when picking is allowed (M-20261216-001): the same press the
  // entry used to send, once per opening (the bar is a new page each opening); without the permission the
  // card below shows as before, and the keys keep working.
  const autoPick = useRef(false);
  const { bots, answer, selected, app, locale, theme, voice, permission } = view;
  const call = voice?.call;
  // A call takes the bar: the guide waits behind it and returns when the call ends.
  const card = Boolean(permission?.list) && !call;
  const act = (action: PermissionAction) => input({ kind: "permission", action });
  const dictating = Boolean(voice && voice.dictation.phase !== "idle");
  useEffect(() => {
    if (!view.entry && !autoPick.current && permission?.canPick) { autoPick.current = true; act("pick"); }
  }, [permission?.canPick, Boolean(view.entry)]);
  useLayoutEffect(() => {
    if (voice?.dictation.text !== undefined) setDraft(voice.dictation.text);
  }, [voice?.dictation.text]);
  const entry = view.entry && !call;
  const pending = useRef("");
  const returnToSelector = useRef(false);
  useLayoutEffect(() => {
    if ((view.entry?.failed || (view.dot && answer?.error)) && pending.current) {
      setDraft(pending.current);
      pending.current = "";
      field.current?.focus();
    }
  }, [view.entry, answer?.error]);
  const index = bots.findIndex(bot => bot.id === selected);
  const bot = bots[index]!;
  useLayoutEffect(() => {
    applyFloatingTheme(theme);
    if (activeLocale() !== locale) void loadLocale(locale).then(() => refresh(n => n + 1));
  }, [locale, theme]);
  const folded = Boolean(call && voice?.folded);
  // The folded pill draws its own root: watch the one on screen.
  useLayoutEffect(() => {
    const element = root.current!;
    const observer = new ResizeObserver(() => input({ kind: "size", height: element.offsetHeight, card }));
    observer.observe(element);
    return () => observer.disconnect();
  }, [input, card, folded, Boolean(entry)]);
  useLayoutEffect(() => {
    if (card) root.current?.querySelector<HTMLButtonElement>('[role="dialog"] button')?.focus();
    else if (call || dictating) { if (!folded && !root.current?.contains(document.activeElement)) root.current?.focus(); }
    else if (entry && menu) root.current?.querySelector<HTMLButtonElement>("[data-entry-choices] button")?.focus();
    else if (entry && returnToSelector.current) {
      returnToSelector.current = false;
      root.current?.querySelector<HTMLButtonElement>('[aria-haspopup="menu"]')?.focus();
    } else field.current?.focus();
  }, [selected, menu, card, Boolean(call), folded, dictating, Boolean(entry)]);
  useLayoutEffect(() => {
    const box = transcript.current;
    if (box) box.scrollTop = box.scrollHeight;
  }, [answer]);
  useEffect(() => { if (!call) setTools(null); }, [call]);
  // A call keeps the avatar's row, so the bot list closes when it starts: no choice switches the bot mid-call.
  useLayoutEffect(() => { if (call || (view.entry && dictating)) setMenu(false); }, [Boolean(call), Boolean(view.entry), dictating]);
  const choose = (botId: string) => {
    setMenu(false);
    input({ kind: "choose", botId });
  };
  const color = mascotHex(bot.color);
  const send = (value: string) => {
    const text = value.trim();
    if (!text) return;
    pending.current = value;
    input({ kind: call && view.dot ? "callText" : "send", botId: selected, text });
    setDraft("");
    setMenu(false);
    field.current?.focus();
  };
  // Escape closes what is open first: the guide, the dictation, a call's card; a call minimizes, else the bar closes.
  const callEscape = () => {
    if (!tools) return input({ kind: "fold" });
    const back = tools === "settings" ? gear : bubble;
    setTools(null);
    back.current?.focus();
  };
  if (call && folded) return <FoldedCall root={root} bot={bot} call={call} input={input} />;
  if (view.dot) return <div ref={root} tabIndex={-1} className="p-2 text-ink outline-none" onKeyDown={event => {
    if (event.key === "Escape" && !event.nativeEvent.isComposing) input({ kind: "close" });
  }}>
    <DotPanel view={view} bot={bot} input={input} draft={draft} setDraft={setDraft} field={field}
      transcript={transcript} send={send} />
  </div>;
  const avatar = call
    ? { label: t(call.botAudible ? "call.visual.interrupt" : "call.visual.reduce", { name: bot.name }),
      title: `${bot.name} · ${formatCallTime(Date.now() - call.startedAt)} · ${phaseLabel(call.phase, call.muted)}`,
      press: () => input(call.botAudible ? { kind: "call", botId: bot.id, action: "interrupt" } : { kind: "fold" }) }
    : { label: t("floatingBots.menu.switch"), expanded: menu, press: () => { if (!dictating) setMenu(!menu); } };
  const under = Boolean(menu || call || view.picks?.length || view.pickNote || voice?.error || answer);
  const chips = view.picks && <PickChips picks={view.picks} color={color} windows={view.pointParts?.includes("window") !== false} remove={id => input({ kind: "unpick", id })} />;
  return (
    <div ref={root} {...grab} data-quick-place tabIndex={-1} className="w-full p-6 text-ink outline-none"
      style={{ ...grabStyle, "--bot": color } as React.CSSProperties} onKeyDown={event => {
        if (event.nativeEvent.isComposing) return;
        if (event.key === "Escape") {
          if (entry && menu && !dictating) {
            returnToSelector.current = true;
            setMenu(false);
          } else if (permission && !["entry", "closed"].includes(permission.state)) act("dismiss");
          else if (dictating) input({ kind: "dictate", botId: selected, action: "cancel" });
          else if (call) callEscape();
          else input({ kind: "close" });
        }
        if (!entry && !dictating && !call && event.key === "Tab" && event.target === field.current) {
          event.preventDefault();
          choose(bots[(index + (event.shiftKey ? bots.length - 1 : 1)) % bots.length]!.id);
          field.current?.focus();
        }
      }}>
      <div hidden={card}>
        {entry ? <QuickEntry view={view} bot={bot} input={input} field={field} draft={draft} setDraft={setDraft}
          send={send} top={chips} menu={menu} toggle={setMenu} /> : <CompactBar bot={bot} voice={voice} state={call || dictating ? "listening" : "rest"} input={input}
          draft={draft} setDraft={text => { setDraft(text); setMenu(false); }} send={send}
          placeholder={barPlaceholder(bot, Boolean(answer))} field={field} avatar={avatar} wide={under} finish
          fieldClick={() => setMenu(false)}
          top={chips} />}
      </div>
      {permission && <PermissionCard view={permission} app={app} act={act} />}
      <div hidden={card} className="mx-auto w-full max-w-[495px]">
        {call && voice && <CallTools bot={bot} call={call} voice={voice} input={input} open={tools} escape={callEscape}
          gear={gear} bubble={bubble} toggle={next => {
            if (next === "settings" && tools !== "settings") input({ kind: "call", botId: bot.id, action: "voices" });
            setTools(next === tools ? null : next);
          }} />}
        {view.pickNote && <PickNote note={view.pickNote} />}
        <VoiceAlert voice={voice} selected={selected} input={input} />
        {menu && !call && !entry ? (
          <div className="animate-pop-in origin-top menu-edge mt-2 max-h-80 w-fit min-w-64 cursor-auto overflow-auto rounded-2xl bg-panel p-2 shadow-xl">
            {bots.map(choice => <button key={choice.id} type="button" onClick={() => choose(choice.id)}
              className="flex w-full items-center gap-3 rounded-xl p-2 text-left hover:bg-ink/5" aria-pressed={choice.id === selected}>
              <BotAvatar bot={choice} size={24} state="idle" animated={false} />
              <span className="flex-1">{choice.name}<small className="block text-ink-secondary">{choice.title}</small></span>
              {choice.id === selected && <Check size={16} />}
            </button>)}
          </div>
        ) : answer && !call && (
          <section className="animate-pop-in origin-top menu-edge mt-2 overflow-hidden rounded-[22px] bg-panel shadow-xl">
            <header className="flex items-center gap-2 border-b border-hairline px-4 py-2 text-sm">
              <BotAvatar bot={bot} size={20} state="idle" animated={false} />
              <strong className="flex-1 truncate">{bot.name}</strong>
              <button className="flex items-center gap-2 rounded-full bg-ink/5 px-3 py-1.5 hover:bg-ink/10"
                onClick={() => input({ kind: "open", botId: selected })}><Expand size={14} />{t("floatingBots.open", { app })}</button>
              <button aria-label={t("common.close")} onClick={() => input({ kind: "close" })}><X size={18} /></button>
            </header>
            <div role="log" ref={transcript} className="flex max-h-72 cursor-auto flex-col gap-3 overflow-auto p-4 text-[15px]">
              {answer.lines.map(line => line.user ?
                <div key={line.id} className="max-w-[85%] self-end rounded-2xl bg-bubble-user px-3 py-2 whitespace-pre-wrap break-words">{webLinksAsLabels(line.text)}</div> :
                <div key={line.id} className="chat-text break-words"><ChatMarkdown text={line.text} inert /></div>)}
              {answer.error ? t("floatingBots.error") : answer.waiting ? t("floatingBots.approval", { name: bot.name }) :
                answer.busy && t("floatingBots.thinking")}
            </div>
          </section>
        )}
      </div>
    </div>
  );
}
