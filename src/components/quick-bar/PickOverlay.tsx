import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { activeLocale, loadLocale, t } from "@/lib/i18n";
import { mascotHex } from "@/lib/mascot";
import { applyFloatingTheme } from "../floating-bots/theme";
import { gazeToOffset } from "@/lib/owl/owl-art";
import { BotAvatar, type MausAvatarHandle } from "../Avatar";
import { useReducedMotion } from "../skin-fx/skin-fx";
import { VoiceAlert } from "./VoiceAlert";
import { CompactBar } from "./CompactBar";
import { PickNote } from "./PickChips";
import { NAME_HOLD_MS, SEND_FADE_MS, SEND_FLIGHT_MS, MASCOT_LEAN, SEND_WAIT_MS, flightTo, overBar, pillFlips,
  pointState, pointerHeading, roleKey, sendSeen, tagPlace, type SendSeen } from "./pointOverlay";
import { barPlaceholder } from "./placeholder";
import type { PickFrame, QuickView } from "./protocol";
import "./point-overlay.css";

type Bridge = NonNullable<Window["quickPanel"]>;

const box = (frame: PickFrame) => ({ left: frame.x, top: frame.y, width: frame.width, height: frame.height });
const moved = (at: { x: number; y: number }) => `translate3d(${at.x}px, ${at.y}px, 0)`;
const same = (a: PickFrame, b: PickFrame) => a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height;

/** Covers the screen while the person picks in another app. The main process reads what is under the
 * pointer and says where its outline goes; a press here only says "take it" (and whether the add key is
 * held), never where. The Quick bar stays where it is (D-20261217-017): the same compact bar, drawn in the
 * Quick bar's own frame, and its voice controls reach the bar's page. */
export function PickOverlay({ view, input }: { view: QuickView; input: Bridge["input"] }) {
  const [, refresh] = useState(0);
  // The pointer moves by transform alone, written on the node once per move the browser delivers (one a frame):
  // no render follows it, and nothing runs while it rests. React draws it only as it comes and goes.
  const pointer = useRef<{ x: number; y: number } | null>(null);
  const cursorRef = useRef<HTMLDivElement>(null);
  // The mascot beside it looks where the pointer goes: written on the node too, and only as the heading turns.
  const mascotRef = useRef<HTMLSpanElement>(null);
  const avatarRef = useRef<MausAvatarHandle>(null);
  const heading = useRef<{ from: { x: number; y: number }; held: { x: number; y: number } | null } | null>(null);
  const still = useReducedMotion();
  const [held, setHeld] = useState(false);
  const [named, setNamed] = useState(true);
  // The pill that says what to do shows only if it came in while it was held: a late first pointer never flashes it.
  const nameSeen = useRef(false);
  const [draft, write] = useState("");
  const typing = useRef(false);
  const setDraft = (text: string) => {
    const on = Boolean(text.trim());
    if (on !== typing.current) input({ kind: "typing", on });
    typing.current = on;
    write(text);
  };
  const roster = useRef({ ids: [] as string[], selected: "" });
  const barRef = useRef<HTMLDivElement>(null);
  const { bots, selected, locale, theme, voice } = view;
  const bot = bots.find(choice => choice.id === selected) ?? bots[0]!;
  const color = mascotHex(bot.color);
  roster.current = { ids: bots.map(choice => choice.id), selected: bot.id };
  // Only a send made from this layer looks like one: an answer already running when it opened does not.
  const seen = useRef<SendSeen | undefined>(undefined);
  const before = seen.current;
  seen.current = sendSeen(before, view);
  // A send keeps its look at least 1500 ms, so "Asking {bot}" is read even when the answer starts at once.
  const now = pointState(view, seen.current.mine);
  const [sendHeld, setSendHeld] = useState(false);
  const sendTimer = useRef<number | undefined>(undefined);
  useEffect(() => {
    if (now !== "sending") return;
    setSendHeld(true);
    window.clearTimeout(sendTimer.current);
    sendTimer.current = window.setTimeout(() => setSendHeld(false), SEND_WAIT_MS);
  }, [now]);
  useEffect(() => () => window.clearTimeout(sendTimer.current), []);
  const state = sendHeld && now !== "listening" ? "sending" : now;
  const frame = view.picking?.frame;
  const picked = view.picking?.picked ?? [];
  const dictation = voice?.dictation;
  // Once the mic's words are in, the bar comes back with them in its field and the picks as chips.
  const phase = dictation?.phase ?? "idle";
  const lastPhase = useRef(phase);
  const words = useRef("");
  words.current = dictation?.text ?? "";
  useEffect(() => {
    const before = lastPhase.current;
    lastPhase.current = phase;
    if (before !== "idle" && phase === "idle" && words.current.trim()) input({ kind: "close" });
  }, [phase, input]);
  useLayoutEffect(() => {
    applyFloatingTheme(theme);
    if (activeLocale() !== locale) void loadLocale(locale).then(() => refresh(n => n + 1));
  }, [locale, theme]);
  useEffect(() => {
    const down = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.isComposing) input({ kind: "close" });
      // Tab turns to the next bot (Shift+Tab the one before) through the bar's own switch, and the layer stays.
      if (event.key === "Tab" && !event.metaKey && !event.ctrlKey && !event.altKey) {
        event.preventDefault();
        const ring = roster.current;
        const at = ring.ids.indexOf(ring.selected);
        if (ring.ids.length > 1) input({ kind: "choose", botId: ring.ids[(at + (event.shiftKey ? ring.ids.length - 1 : 1)) % ring.ids.length]! });
      }
      setHeld(event.metaKey);
    };
    const up = (event: KeyboardEvent) => setHeld(event.metaKey);
    const blur = () => setHeld(false);
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    window.addEventListener("blur", blur);
    return () => {
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
      window.removeEventListener("blur", blur);
    };
  }, [input]);
  // What to do shows by the pointer when the layer opens, then leaves; a screen reader hears the bot's name with it.
  useEffect(() => {
    const timer = window.setTimeout(() => setNamed(false), NAME_HOLD_MS);
    return () => window.clearTimeout(timer);
  }, []);
  // The bar is the pill of the bar itself (M-20261216-001): the person types here while picking and the
  // picks go with the message, as the chips do; no key hint is drawn, the keys keep working.
  const send = (value: string) => {
    const text = value.trim();
    if (!text) return;
    setDraft("");
    input({ kind: "send", botId: bot.id, text });
  };
  // With several picks, an outline already picked carries no tag: it would cover the other frames (mockup A state 4).
  const onPicked = Boolean(frame && picked.some(done => same(done, frame)));
  const tag = frame && state !== "listening" && state !== "sending" && !(onPicked && picked.length > 1) ? tagPlace(frame) : null;
  const hovering = frame && !picked.some(done => same(done, frame)) && state !== "sending";
  const sent = state === "sending";
  // On send the picks fly into the bar: the outlines picked just before (the page drops them as it sends).
  const pickedNow = useRef(picked);
  const lastPicked = useRef<PickFrame[]>([]);
  pickedNow.current = picked;
  // Tab drops the other bot's picks: their frames go with them, so the next send flies none.
  if (before && before.bot !== view.selected) lastPicked.current = [];
  if (!sent && picked.length) lastPicked.current = picked;
  const [flights, setFlights] = useState<{ frame: PickFrame; to: ReturnType<typeof flightTo> }[]>([]);
  useLayoutEffect(() => {
    if (!sent) return setFlights([]);
    const from = pickedNow.current.length ? pickedNow.current : lastPicked.current;
    const bar = barRef.current?.getBoundingClientRect();
    lastPicked.current = [];
    if (!from.length || !bar) return;
    setFlights(from.map(frame => ({ frame, to: flightTo(frame, bar) })));
    const timer = window.setTimeout(() => setFlights([]), SEND_FLIGHT_MS + SEND_FADE_MS);
    return () => window.clearTimeout(timer);
  }, [sent]);
  const at = pointer.current ?? view.picking?.pointer ?? null;
  const kept = (part: string) => view.pointParts?.includes(part) !== false;
  const mascot = Boolean(view.picking?.mascot);
  const windowName = mascot ? view.picking?.window : undefined;
  if (at && named) nameSeen.current = true;
  // The mascot steps aside where the bar is, its voice button under it; written on the node, and only as it changes.
  // The pill goes to the pointer's left where the screen's right edge would cut it.
  const stepAside = (to: { x: number; y: number }) => {
    const cursor = cursorRef.current;
    if (!cursor) return;
    const name = named ? cursor.querySelector<HTMLElement>(".point-name")?.offsetWidth ?? 0 : 0;
    const flips = named ? pillFlips(to.x, name, window.innerWidth, mascot) : cursor.hasAttribute("data-flip");
    if (flips !== cursor.hasAttribute("data-flip")) cursor.toggleAttribute("data-flip", flips);
    const bar = mascot ? barRef.current?.getBoundingClientRect() : undefined;
    if (!bar) return;
    const aside = overBar(to, bar, name, flips);
    if (aside !== cursor.hasAttribute("data-over-bar")) cursor.toggleAttribute("data-over-bar", aside);
  };
  useLayoutEffect(() => { if (at) stepAside(at); });
  const lookAhead = (to: { x: number; y: number }) => {
    const node = mascotRef.current;
    if (!node || still) return;
    heading.current ??= { from: to, held: null };
    const next = pointerHeading(heading.current.from, to, heading.current.held);
    if (!next) return;
    heading.current = { from: to, held: next.turned ? next : heading.current.held };
    if (!next.turned) return;
    node.style.rotate = `${Math.round(next.x * MASCOT_LEAN)}deg`;
    avatarRef.current?.setPointerGaze(gazeToOffset(next));
  };
  const place = view.picking?.bar;
  return (
    <div data-pick-overlay data-state={state} className="fixed inset-0 overflow-hidden font-sans text-ink select-none"
      style={{ "--bot": color } as React.CSSProperties}
      onMouseMove={event => {
        pointer.current = { x: event.clientX, y: event.clientY };
        if (cursorRef.current) {
          cursorRef.current.style.transform = moved(pointer.current);
          stepAside(pointer.current);
          lookAhead(pointer.current);
        } else refresh(n => n + 1);
      }}
      onMouseLeave={() => {
        pointer.current = null;
        heading.current = null;
        refresh(n => n + 1);
      }}
      onMouseDown={event => {
        if (event.button !== 0 || (event.target as Element).closest('[data-point-bar], [role="alert"]')) return;
        input(event.metaKey ? { kind: "pickAt", more: true } : { kind: "pickAt" });
      }}>
      {picked.map(done => <div key={`${done.x},${done.y},${done.width},${done.height}`} data-pick-picked data-sent={sent || undefined}
        className="point-frame point-picked" style={box(done)}>
        <svg className="point-sweep" aria-hidden><rect pathLength={1} /></svg>
      </div>)}
      {flights.map(({ frame: from, to }) => <div key={`fly-${from.x},${from.y},${from.width},${from.height}`} data-pick-flight
        className="point-frame point-picked point-flight"
        style={{ ...box(from), "--fx": `${to.x}px`, "--fy": `${to.y}px`, "--sx": to.sx, "--sy": to.sy } as React.CSSProperties} />)}
      {hovering && <div data-pick-outline className="point-frame point-hover" style={box(frame)} />}
      {tag && (!mascot || kept("label")) && <div data-pick-tag key={`${frame!.x},${frame!.y}`} className="point-tag" style={{ left: tag.left, top: tag.top }}>
        {view.picking?.app && <>
          {/* The app's own icon, read with its name; its initial only when the system gives none. */}
          {view.picking.icon ? <img className="point-tag-icon" src={`data:image/png;base64,${view.picking.icon}`} alt="" draggable={false} />
            : <span className="point-tag-icon" aria-hidden>{view.picking.app.slice(0, 1).toUpperCase()}</span>}
          <span className="point-tag-app">{view.picking.app}</span>
        </>}
        <span className="point-tag-label">{windowName ? windowName : view.picking?.title
          ? t("quickBar.pick.tag", { kind: t(roleKey(view.picking.role)), title: view.picking.title })
          : t(roleKey(view.picking?.role))}</span>
      </div>}
      {at && <div ref={cursorRef} data-point-cursor className="point-cursor" style={{ transform: moved(at) }}>
        <svg className="point-arrow" width="34" height="34" viewBox="-4 -4 30 30" aria-hidden>
          <g strokeLinejoin="round" style={{ filter: "drop-shadow(0 1px 1.5px rgba(0, 0, 0, .35))" }}>
            <path d="M0 0 5 19 8 8 19 5Z" fill="#fff" stroke="#fff" strokeWidth={4.2} />
            <path d="M0 0 5 19 8 8 19 5Z" fill={color} stroke={color} strokeWidth={1.6} />
            {held && <g data-point-more>
              <circle cx="18" cy="18" r="6" fill={color} stroke="#fff" strokeWidth={1.4} />
              <path d="M18 15v6M15 18h6" stroke="#fff" strokeWidth={1.6} strokeLinecap="round" />
            </g>}
          </g>
        </svg>
        {mascot && kept("mascot") && <span ref={mascotRef} data-point-mascot className="point-mascot">
          <BotAvatar bot={bot} size={32} state="idle" animated={false} sidebarAlive={!still} mascotRef={avatarRef} />
        </span>}
        {nameSeen.current && <span className="point-name" data-out={named ? undefined : ""}><span className="sr-only">{bot.name}. </span>{t("quickBar.pick.how")}</span>}
      </div>}
      {/* Where the Quick bar's window is inside this layer: the same frame, so the bar stays put. */}
      <div data-quick-place className="point-place" style={place ? { left: place.x, top: place.y, width: place.width } : undefined}>
        <CompactBar bot={bot} voice={voice} state={state} input={input} draft={draft} setDraft={setDraft} send={send}
          placeholder={barPlaceholder(bot, false)} bar={barRef} />
        {view.picking?.missed && <div className="mx-auto w-full max-w-[495px]"><PickNote note="unavailable" /></div>}
        {voice?.actions?.includes("microphone") && <VoiceAlert voice={voice} selected={selected} input={input} />}
      </div>
    </div>
  );
}
