import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { ArrowUp, Check, Expand, Scan, X } from "lucide-react";
import { activeLocale, loadLocale, t } from "@/lib/i18n";
import { accentInk } from "@/lib/brand";
import { mascotHex } from "@/lib/mascot";
import { KeyCap } from "../KeyCap";
import { BotAvatar } from "../Avatar";
import { ChatMarkdown } from "../ChatMarkdown";
import { applyFloatingTheme } from "../floating-bots/theme";
import "../floating-bots/floating-bots.css";
import { PermissionCard } from "./PermissionCard";
import { PickChips, PickNote } from "./PickChips";
import { PickOverlay } from "./PickOverlay";
import { QuickCall } from "./QuickCall";
import { QuickMic } from "./QuickMic";
import type { PermissionAction, QuickView, VoiceHelp } from "./protocol";

const helpLabels = {
  microphone: "osPermission.action.openSystemSettings",
  "open-connections": "voiceMode.openXaiKey",
  "add-key": "voiceMode.addOwnKey",
  retry: "voiceMode.retry",
} as const satisfies Record<VoiceHelp, string>;

type Bridge = NonNullable<Window["quickPanel"]>;

// What takes a press for its own use: a control, a chip, the answer's text. Anywhere else, the press grabs the bar.
const OWN = 'input, button, [data-dictation-chip], [role="log"], [role="slider"]';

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

export function QuickBar({ view, input }: { view: QuickView; input: Bridge["input"] }) {
  const [draft, setDraft] = useState("");
  const [menu, setMenu] = useState(false);
  const [, refresh] = useState(0);
  const grab = useGrab(input);
  const root = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const picker = useRef<HTMLButtonElement>(null);
  const transcript = useRef<HTMLDivElement>(null);
  const { bots, answer, selected, app, locale, theme, voice, permission } = view;
  // A call takes the whole panel: the guide waits behind it and returns when the call ends.
  const card = Boolean(permission?.list) && !voice?.call;
  const act = (action: PermissionAction) => input({ kind: "permission", action });
  const active = Boolean(voice && voice.dictation.phase !== "idle");
  useLayoutEffect(() => {
    if (voice?.dictation.text !== undefined) setDraft(voice.dictation.text);
  }, [voice?.dictation.text]);
  const index = bots.findIndex(bot => bot.id === selected);
  const bot = bots[index]!;
  useLayoutEffect(() => {
    applyFloatingTheme(theme);
    if (activeLocale() !== locale) void loadLocale(locale).then(() => refresh(n => n + 1));
  }, [locale, theme]);
  const inCall = Boolean(voice?.call);
  // A call draws its own root, and so does its folded pill: watch the one on screen.
  useLayoutEffect(() => {
    const element = root.current!;
    const observer = new ResizeObserver(() => input({ kind: "size", height: element.offsetHeight, card }));
    observer.observe(element);
    return () => observer.disconnect();
  }, [input, card, inCall, voice?.folded]);
  useLayoutEffect(() => {
    if (card) root.current?.querySelector<HTMLButtonElement>('[role="dialog"] button')?.focus();
    else if (inCall && !voice?.folded) root.current?.focus();
    else field.current?.focus();
  }, [selected, menu, card, inCall, voice?.folded, active]);
  useLayoutEffect(() => {
    const box = transcript.current;
    if (box) box.scrollTop = box.scrollHeight;
  }, [answer]);
  const choose = (botId: string) => {
    setMenu(false);
    input({ kind: "choose", botId });
  };
  const placeholder = answer ? t("quickBar.follow", { name: bot.name }) :
    t("quickBar.message", { name: bot.name }) + (bot.title ? " · " + bot.title : "");
  const color = mascotHex(bot.color);
  const send = (value: string) => {
    const text = value.trim();
    if (!text) return;
    input({ kind: "send", botId: selected, text });
    setDraft("");
    setMenu(false);
    field.current?.focus();
  };
  if (voice?.call) return (
    <QuickCall root={root} grab={grab} bot={bot} call={voice.call} voice={voice} input={input} />
  );
  return (
    <div ref={root} {...grab} className="mx-auto w-full max-w-[728px] p-6 text-ink [&_[data-dictation-chip]]:cursor-auto" onKeyDown={event => {
      if (event.nativeEvent.isComposing) return;
      if (event.key === "Escape") {
        if (permission && !["entry", "closed"].includes(permission.state)) act("dismiss");
        else input({ kind: "close" });
      }
      const onField = event.target === field.current;
      if (!active && event.key === "Tab" && !event.shiftKey && (onField || event.target === picker.current)) {
        event.preventDefault();
        if (onField && picker.current && index === bots.length - 1) return picker.current.focus();
        // From the pick entry, Tab goes on to the next bot, so the ring never ends on the last one.
        choose(bots[(index + 1) % bots.length]!.id);
        field.current?.focus();
      }
    }}>
      <div hidden={card} data-quick-field className={"menu-edge bg-composer shadow-xl " + (view.picks ? "rounded-[26px]" : "rounded-full")}>
      {view.picks && <PickChips picks={view.picks} color={color} remove={id => input({ kind: "unpick", id })} />}
      <form className="flex h-16 items-center gap-2 px-2.5"
        onSubmit={event => {
          event.preventDefault();
          if (!active) send(draft);
        }}>
        <button type="button" className="grid size-[46px] place-items-center rounded-2xl hover:bg-ink/5"
          disabled={active} aria-expanded={menu} aria-label={t("floatingBots.menu.switch")} onClick={() => setMenu(!menu)}>
          <BotAvatar bot={bot} size={34} state="idle" animated={false} />
        </button>
        <input ref={field} readOnly={active} value={draft} placeholder={placeholder} aria-label={placeholder}
          className="h-11 min-w-0 flex-1 bg-transparent text-[17px] outline-none placeholder:text-ink-tertiary"
          style={{ caretColor: color }} autoComplete="off" onClick={() => setMenu(false)}
          onChange={e => { setDraft(e.target.value); setMenu(false); }} />
        {voice && <QuickMic key={selected} voice={voice} input={input} bot={bot} draft={draft} send={send} />}
        {!active && draft.trim() && <button type="submit" aria-label={t("floatingBots.send")}
          className="grid size-10 place-items-center rounded-full" style={{ backgroundColor: color, color: accentInk(color) }}>
          <ArrowUp size={19} />
        </button>}
      </form>
      </div>
      {permission && <PermissionCard view={permission} app={app} act={act} />}
      <div hidden={card}>
      {view.pickNote && <PickNote note={view.pickNote} />}
      {voice?.error && <div role="alert" className="menu-edge mt-2 rounded-2xl bg-panel p-4 text-sm shadow-xl">
        {voice.error}
        {voice.actions?.map(action => <button key={action} type="button" data-voice-action={action}
          onClick={() => input({ kind: "voiceHelp", action, botId: selected })}
          className="mt-2 mr-2 block rounded-lg bg-accent px-3 py-1.5 text-xs font-medium text-accent-ink hover:brightness-110">
          {t(helpLabels[action])}
        </button>)}
      </div>}
      {menu ? (
        <div className="menu-edge mt-2 max-h-80 w-fit min-w-64 cursor-auto overflow-auto rounded-2xl bg-panel p-2 shadow-xl">
          {bots.map(choice => <button key={choice.id} type="button" onClick={() => choose(choice.id)}
            className="flex w-full items-center gap-3 rounded-xl p-2 text-left hover:bg-ink/5" aria-pressed={choice.id === selected}>
            <BotAvatar bot={choice} size={24} state="idle" animated={false} />
            <span className="flex-1">{choice.name}<small className="block text-ink-secondary">{choice.title}</small></span>
            {choice.id === selected && <Check size={16} />}
          </button>)}
        </div>
      ) : answer && (
        <section className="menu-edge mt-2 overflow-hidden rounded-[22px] bg-panel shadow-xl">
          <header className="flex items-center gap-2 border-b border-hairline px-4 py-2 text-sm">
            <BotAvatar bot={bot} size={20} state="idle" animated={false} />
            <strong className="flex-1 truncate">{bot.name}</strong>
            <button className="flex items-center gap-2 rounded-full bg-ink/5 px-3 py-1.5 hover:bg-ink/10"
              onClick={() => input({ kind: "open", botId: selected })}><Expand size={14} />{t("floatingBots.open", { app })}</button>
            <button aria-label={t("common.close")} onClick={() => input({ kind: "close" })}><X size={18} /></button>
          </header>
          <div role="log" ref={transcript} className="flex max-h-72 cursor-auto flex-col gap-3 overflow-auto p-4 text-[15px]">
            {answer.lines.map(line => line.user ?
              <div key={line.id} className="max-w-[85%] self-end rounded-2xl bg-bubble-user px-3 py-2 whitespace-pre-wrap break-words">{line.text}</div> :
              <div key={line.id} className="chat-text break-words"><ChatMarkdown text={line.text} inert /></div>)}
            {answer.error ? t("floatingBots.error") : answer.waiting ? t("floatingBots.approval", { name: bot.name }) :
              answer.busy && t("floatingBots.thinking")}
          </div>
        </section>
      )}
      <div className="menu-edge mx-auto mt-2 flex min-h-9 w-fit flex-wrap items-center justify-center gap-2 rounded-full bg-composer px-1.5 text-[12.5px] whitespace-nowrap text-ink-secondary shadow-xl">
        {permission?.canPick && <button ref={picker} type="button" className="inline-flex items-center gap-1.5 rounded-full px-2 py-1 hover:bg-ink/5 hover:text-ink"
          onClick={() => act("pick")}>
          <Scan size={14} />{t("quickBar.pick")}{permission.needs && <span>{t("quickBar.needs")}</span>}
        </button>}
        {!active && <span className="inline-flex items-center gap-1.5 px-2">
          <KeyCap>{t("desktopViewer.keyTab")}</KeyCap>{t("floatingBots.menu.switch")}
        </span>}
        <button type="button" className="inline-flex h-6.5 items-center gap-1.5 rounded-full px-2 hover:bg-ink/5 hover:text-ink"
          onClick={() => input({ kind: "close" })}>
          <KeyCap>{t("desktopViewer.keyEscape")}</KeyCap>{t("common.close")}
        </button>
      </div>
      </div>
    </div>
  );
}
