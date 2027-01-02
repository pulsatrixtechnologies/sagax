// The floating bot's stage: the character (or away badge), its effects, the
// count of what waits, the prompt field, captions and the call's pill. Owns pointer drag, stroke and click.
import { useCallback, useEffect, useLayoutEffect, useRef, type Dispatch, type MutableRefObject, type PointerEvent as ReactPointerEvent, type RefObject, type SetStateAction } from "react";
import { waitsOnPerson } from "./awake";
import type { MascotActivity, MascotInput } from "./behavior";
import { mascotMotion } from "./behavior";
import { clickGesture, eventsForClick, strokeLeave, strokeStep, type StrokeState } from "./gestures";
import { CAPTIONS_WIDTH, MascotCaptions } from "./MascotControls";
import { ActivityBell, MascotBadge } from "./MascotWaiting";
import { MascotCallPill, type LevelSource, type MascotCallCard } from "./MascotCall";
import { ReplyPill, usesReplyBubble } from "./ReplyBubble";
import { DRAG_SLOP as CLICK_SLOP, grownPoint, grownUnderPointer, HOVER_GROWTH, hoverControlsShown, PRESS_GIVE, isDrag, mascotClick, onCircle, SCROLL_END_MS, scrollMove } from "./hover-controls";
import { effectLane, fieldShift, pillTop, wordsShift, type EffectSide, type PillSide } from "./placement";
import type { FloatingEvent, FloatingSnapshot } from "./protocol";
import { AwayBadge, Character, StageEffects } from "./FloatingBotDecor";
import type { DragState } from "./use-mascot-life";
import type { FloatingMover } from "./floating-view-types";
import { HIT_CIRCLE, OWL_BOX, OWL_SIZE, STAGE } from "./stage-size";

const DRAG_SLOP = CLICK_SLOP;
/** The field under the pointer, px wide (floating-bots.css .fb-reply-call). */
const FIELD_WIDTH = Math.min(240, STAGE.width);
/** The id a two-finger scroll carries the character under (a pointer's is never negative here). */
const SCROLL_ID = -1;
/** A press held this long opens the menu where there is no right click (touch). */
const LONG_PRESS_MS = 550;
const now = () => (typeof performance === "undefined" ? Date.now() : performance.now());

/** The pointer over the mascot or its field; `closed`: put away, until the pointer leaves. */
export interface FieldHover { over: boolean; since: number; shown: boolean; closed?: boolean }

export interface FloatingBotStageProps {
  snapshot: FloatingSnapshot;
  onEvent: (event: FloatingEvent) => void;
  mover: FloatingMover;
  interactive?: (on: boolean) => void;
  wantsKeyboard?: (on: boolean) => void;
  onLevels?: LevelSource;
  menuAt?: (x: number, y: number) => void;
  activity: MascotActivity;
  prowling: boolean;
  away: boolean;
  burst: { kind: "hearts" | "sparkles"; key: number } | null;
  task: FloatingSnapshot["task"];
  dispatch: (input: MascotInput) => void;
  mascot: {
    frame: (at: number) => ReturnType<typeof mascotMotion>;
    fps: () => number;
    onHitTest: (test: ((x: number, y: number) => boolean) | null) => void;
  };
  hitTest: MutableRefObject<((x: number, y: number) => boolean) | null>;
  stageRef: RefObject<HTMLDivElement | null>;
  owlHoverRef: MutableRefObject<boolean>;
  owlHover: boolean;
  setOwlHover: (on: boolean) => void;
  pet: MutableRefObject<StrokeState>;
  lastClick: MutableRefObject<number | null>;
  drag: MutableRefObject<DragState | null>;
  hovering: MutableRefObject<boolean>;
  controlsHoverRef: MutableRefObject<boolean>;
  controls: FieldHover;
  setControls: Dispatch<SetStateAction<FieldHover>>;
  menuOpen: boolean;
  setMenuOpen: Dispatch<SetStateAction<boolean>>;
  asleep: boolean;
  fxSide: EffectSide;
  captionSide: "left" | "right";
  pillSideNow: PillSide;
  /** How far the chat slides to stay on its display (placement.ts placeChat). */
  shift: number;
  callCard: MascotCallCard;
  setCallCard: (card: MascotCallCard) => void;
  setReplyBusy: (busy: boolean) => void;
  openMenu: (x: number, y: number) => void;
  hover: (on: boolean) => void;
  /** What is typed to the mascot and not sent (FloatingBotView). */
  words: MutableRefObject<string>;
  owlColor: string;
}

export function FloatingBotStage({
  snapshot,
  onEvent,
  mover,
  interactive,
  wantsKeyboard,
  onLevels,
  menuAt,
  activity,
  prowling,
  away,
  burst,
  task,
  dispatch,
  mascot,
  hitTest,
  stageRef,
  owlHoverRef,
  owlHover,
  setOwlHover,
  pet,
  lastClick,
  drag,
  hovering,
  controlsHoverRef,
  controls,
  setControls,
  menuOpen,
  setMenuOpen,
  asleep,
  fxSide,
  captionSide,
  pillSideNow,
  shift,
  callCard,
  setCallCard,
  setReplyBusy,
  openMenu,
  hover,
  words,
  owlColor,
}: FloatingBotStageProps) {
  const reduced = snapshot.reduced;
  const call = snapshot.call ?? null;
  const balloon = away ? null : snapshot.balloon;
  const tray = away ? null : snapshot.tray ?? null;
  const retro = snapshot.retro || snapshot.mascot?.character === "trombi";
  const lane = effectLane(fxSide, OWL_BOX);
  // the prompt field: pinned by a press on the mascot, else out while the pointer is over it
  const pinned = Boolean(!call && balloon && usesReplyBubble(balloon, retro));
  const peek = away || call || balloon ? null : snapshot.field ?? null;
  const waiting = away ? null : snapshot.waiting ?? null;
  const controlsBlocked = away || menuOpen || Boolean(tray) || Boolean(controls.closed) || Boolean(drag.current?.moved);
  const peekShown = Boolean(peek) && controls.shown && !controlsBlocked;
  const captionGap = 8 + (captionSide === fxSide ? lane.width + 2 : 0);
  const captionBox = {
    x: captionSide === "right" ? OWL_BOX.left + OWL_BOX.size + captionGap : OWL_BOX.left - captionGap - CAPTIONS_WIDTH,
    y: Math.max(0, OWL_BOX.top - 8),
    width: CAPTIONS_WIDTH,
    height: OWL_SIZE,
  };

  useEffect(() => {
    const next = hoverControlsShown({ over: controls.over, since: controls.since, now: now(), shown: controls.shown, blocked: controlsBlocked });
    if (next.shown !== controls.shown) setControls((current) => ({ ...current, shown: next.shown }));
    if (next.recheckIn === null) return;
    const later = setTimeout(() => setControls((current) => ({ ...current })), next.recheckIn);
    return () => clearTimeout(later);
  }, [controls, controlsBlocked, setControls]);

  // On a call the mascot bounces with its bot's voice (the stage's --fb-voice)
  useEffect(() => {
    const stage = stageRef.current;
    if (!call || !onLevels || !stage) return;
    const off = onLevels((levels) => stage.style.setProperty("--fb-voice", String(levels.bot)));
    return () => {
      off();
      stage.style.removeProperty("--fb-voice");
    };
  }, [Boolean(call), onLevels, stageRef]);

  const grow = useRef<HTMLSpanElement>(null);
  const overOwl = (event: { clientX: number; clientY: number }) => {
    // anywhere on the circle around it, between its shapes too; past it, on what is painted (a raised hand, an ear)
    const stage = stageRef.current?.getBoundingClientRect();
    if (stage && onCircle({ x: event.clientX - stage.left, y: event.clientY - stage.top }, HIT_CIRCLE)) return true;
    const painted = hitTest.current;
    if (!painted || painted(event.clientX, event.clientY)) return true;
    // grown under the pointer: still over it where its outline at rest was
    const box = owlHoverRef.current ? grow.current?.getBoundingClientRect() : undefined;
    if (!box) return false;
    const drawn = grownPoint({ x: event.clientX, y: event.clientY }, box, OWL_SIZE);
    return painted(drawn.x, drawn.y);
  };
  // a finger has no hover: it brings nothing out, its press opens the field
  const byTouch = useRef(false);
  const fieldBusy = useRef(false);
  // point and chat put the field away: its words are kept, but they hold it out again only once the pointer is back
  const released = useRef(false);
  // put away under the pointer, it is for the pointer to come back, not to be there still
  const putAway = useRef(false);
  putAway.current = Boolean(controls.closed);
  const controlsOver = useCallback(() => {
    const pointed = (owlHoverRef.current && !byTouch.current) || controlsHoverRef.current;
    if (pointed && !putAway.current) released.current = false;
    const over = pointed || (fieldBusy.current && !released.current);
    setControls((current) => (current.over === over ? current : { ...current, over, since: now(), closed: over && current.closed }));
  }, [controlsHoverRef, owlHoverRef, setControls]);
  const onFieldBusy = useCallback((busy: boolean) => {
    fieldBusy.current = busy;
    controlsOver();
  }, [controlsOver]);
  const owlHovered = (on: boolean, touch = false) => {
    if (!on) pet.current = strokeLeave(pet.current);
    if (owlHoverRef.current === on) return;
    owlHoverRef.current = on;
    byTouch.current = on && touch;
    setOwlHover(on);
    hover(on);
    controlsOver();
  };
  /** The field goes at once, and stays away until the pointer leaves the mascot. */
  const putFieldAway = () => {
    controlsHoverRef.current = false;
    hover(owlHoverRef.current);
    setControls({ over: owlHoverRef.current, since: now(), shown: false, closed: owlHoverRef.current });
  };
  // Point and chat took the mascot off the desktop, whatever started it (a press, the menu, its key): a hidden
  // window hears no pointer leave, so the stay ends here. Back in its place, the field waits for the pointer again.
  const canPoint = snapshot.point === true;
  useEffect(() => {
    if (!canPoint) return;
    const onHidden = () => {
      if (!document.hidden) return;
      const typing = document.activeElement;
      if (typing instanceof HTMLElement && typing.closest(".fb-reply-call[data-peek]")) typing.blur();
      controlsHoverRef.current = false;
      owlHovered(false);
      hover(false);
      released.current = true;
      setControls({ over: false, since: now(), shown: false });
    };
    document.addEventListener("visibilitychange", onHidden);
    return () => document.removeEventListener("visibilitychange", onHidden);
    // what it calls reads refs and setters only
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canPoint]);
  const wasPinned = useRef(pinned);
  useLayoutEffect(() => {
    if (wasPinned.current && !pinned) {
      putFieldAway();
      // words it kept do not hold it out
      released.current = true;
    }
    wasPinned.current = pinned;
    // only as it is unpinned
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pinned]);
  // the field is not drawn any more (a call starts from it): the pointer's stay on it ends, no event says so
  const fieldDrawn = pinned || Boolean(peek);
  useLayoutEffect(() => {
    // drawn again (an approval answered, a call over), the words it kept wait for the pointer
    released.current = true;
    if (fieldDrawn || !controlsHoverRef.current) return;
    controlsHoverRef.current = false;
    hover(owlHoverRef.current);
    controlsOver();
    // only as it comes and goes
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fieldDrawn]);
  // the card opens: the count it came from and the field go, and the pointer's stay on them ends here, no event says so
  const trayOpen = Boolean(tray);
  useLayoutEffect(() => {
    if (!trayOpen) return;
    controlsHoverRef.current = false;
    owlHovered(false);
    hover(false);
    controlsOver();
    // only as it opens
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [trayOpen]);
  // parked at the edge the character is not drawn, and no pointer ever leaves it: it comes back at its own size
  useEffect(() => {
    if (away) owlHovered(false);
    // only when it leaves or comes back
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [away]);
  const controlsHover = (on: boolean) => {
    controlsHoverRef.current = on;
    hover(on);
    controlsOver();
  };
  const stroke = (event: ReactPointerEvent) => {
    if (event.pointerType === "touch") return;
    const at = now();
    const step = strokeStep(pet.current, event.clientX, event.clientY, at);
    pet.current = step.state;
    if (step.pet) {
      dispatch({ type: "pet", now: at });
      onEvent({ type: "pet" });
    }
  };
  /**
   * A press on the mascot (or Enter on it), and nothing else, decides here what it starts: point and chat where the
   * desktop app has it (#11705), the prompt field elsewhere and under a finger, the app on a second press.
   */
  const onMascotPress = (gesture: "single" | "double", touch = false) => {
    const pointing = canPoint && !touch;
    if (pointing && gesture === "single") {
      putFieldAway();
      released.current = true;
    }
    // a second press puts the chat away for the app: it closes the field, it does not drop what is typed
    const typed = words.current;
    for (const event of eventsForClick(gesture, pointing)) onEvent(event);
    words.current = typed;
  };
  const point = (event: ReactPointerEvent) => (mover.coords === "screen" ? { x: event.screenX, y: event.screenY } : { x: event.clientX, y: event.clientY });
  const artCenter = () => {
    const rect = stageRef.current?.getBoundingClientRect();
    return rect ? { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 } : { x: 0, y: 0 };
  };

  // Two fingers on the pad over the character carry it, as a drag does (#11701). The scroll keeps going to this
  // window while the character leaves the pointer behind, so the window stays clickable until the fingers are off.
  const scrollEnd = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const endScroll = () => {
    clearTimeout(scrollEnd.current);
    if (drag.current?.id !== SCROLL_ID) return;
    drag.current = null;
    mover.moved();
    dispatch({ type: "drag", now: now(), on: false });
    if (!hovering.current) interactive?.(false);
  };
  const onScroll = (event: WheelEvent) => {
    const carrying = drag.current?.id === SCROLL_ID;
    const move = scrollMove(event);
    if (!move || (drag.current && !carrying)) return;
    if (!carrying) {
      if (!(event.target instanceof Element) || !event.target.closest(".fb-art") || !overOwl(event)) return;
      drag.current = { x: 0, y: 0, moved: true, id: SCROLL_ID };
      interactive?.(true);
      dispatch({ type: "drag", now: now(), on: true });
    }
    event.preventDefault();
    mover.moveBy(move.dx, move.dy);
    clearTimeout(scrollEnd.current);
    scrollEnd.current = setTimeout(endScroll, SCROLL_END_MS);
  };
  const onScrollRef = useRef(onScroll);
  onScrollRef.current = onScroll;
  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;
    // not React's: its wheel listener cannot keep the page under the in-app mascot from scrolling too
    const listener = (event: WheelEvent) => onScrollRef.current(event);
    stage.addEventListener("wheel", listener, { passive: false });
    return () => {
      stage.removeEventListener("wheel", listener);
      clearTimeout(scrollEnd.current);
    };
  }, [stageRef]);

  const onPointerDown = (event: ReactPointerEvent<HTMLButtonElement>) => {
    if (event.button !== 0 || !overOwl(event)) return;
    endScroll();
    event.currentTarget.setPointerCapture?.(event.pointerId);
    const start = { ...point(event), moved: false, id: event.pointerId } as DragState;
    if (event.pointerType === "touch") {
      const at = { x: event.clientX, y: event.clientY };
      start.timer = setTimeout(() => {
        start.menu = true;
        if (menuAt) menuAt(at.x, at.y);
        else setMenuOpen(true);
      }, LONG_PRESS_MS);
    }
    drag.current = start;
    interactive?.(true);
  };
  const onPointerMove = (event: ReactPointerEvent<HTMLButtonElement>) => {
    const start = drag.current;
    // carried by a scroll, it moves under a pointer that does not: no stroke, and it stays in hand
    if (start?.id === SCROLL_ID) return;
    if (!start || start.id !== event.pointerId) {
      const over = overOwl(event);
      owlHovered(over, event.pointerType === "touch");
      if (over) stroke(event);
      return;
    }
    const here = point(event);
    const dx = here.x - start.x;
    const dy = here.y - start.y;
    if (!start.moved && !isDrag(dx, dy, DRAG_SLOP)) return;
    if (!start.moved) {
      clearTimeout(start.timer);
      dispatch({ type: "drag", now: now(), on: true });
    }
    start.moved = true;
    start.x = here.x;
    start.y = here.y;
    mover.moveBy(dx, dy);
  };
  const onPointerUp = (event: ReactPointerEvent<HTMLButtonElement>) => {
    const start = drag.current;
    drag.current = null;
    if (!start || start.id !== event.pointerId) return;
    clearTimeout(start.timer);
    if (start.moved) {
      mover.moved();
      dispatch({ type: "drag", now: now(), on: false });
    } else if (!start.menu) {
      setMenuOpen(false);
      // a plain click on the idle character opens the chat balloon, never a call; on a call it only
      // cuts the bot's voice while it speaks; a second click soon after opens the app
      const gesture = clickGesture(lastClick.current, now());
      lastClick.current = gesture === "double" ? null : now();
      const click = mascotClick({ moved: false, menu: false, onCall: Boolean(snapshot.call), botAudible: Boolean(snapshot.call?.botAudible), gesture });
      if (click === "interrupt") onEvent({ type: "call", action: "interrupt" });
      else if (click === "chat" || click === "open") onMascotPress(gesture, event.pointerType === "touch");
    }
    if (!hovering.current) interactive?.(false);
  };

  return (
    <div
      ref={stageRef}
      className="fb-stage"
      data-pose={snapshot.pose}
      data-activity={activity}
      data-asleep={asleep ? "" : undefined}
      data-3d=""
      data-away={away ? "" : undefined}
      data-hover={grownUnderPointer({ over: owlHover, away, character: snapshot.mascot?.character, activity }) ? "" : undefined}
      data-call={call && !away ? (call.muted || call.phase === "held" ? "quiet" : call.phase) : undefined}
      style={{ "--fb-owl": owlColor, ...(away ? {} : { width: STAGE.width, height: STAGE.height, "--fb-feet": `${STAGE.top + OWL_SIZE - 2}px` }) } as React.CSSProperties}
    >
      {away ? (
        <AwayBadge snapshot={snapshot} hover={hover} onOpen={() => onEvent({ type: "open" })} onMenu={(x, y) => {
          onEvent({ type: "context" });
          openMenu(x, y);
        }} />
      ) : (
        <>
          <StageEffects
            snapshot={snapshot}
            activity={activity}
            burst={burst}
            reduced={reduced}
            asleep={asleep}
            fxSide={fxSide}
            lane={lane}
          />
          {call && (
            <MascotCaptions call={call} box={captionBox} side={captionSide} captions={call.captions !== false} />
          )}
          <button
            type="button"
            className="fb-art"
            aria-label={snapshot.label}
            title={snapshot.label}
            aria-haspopup="menu"
            aria-expanded={menuOpen}
            onPointerEnter={(event) => owlHovered(overOwl(event), event.pointerType === "touch")}
            onPointerLeave={() => owlHovered(false)}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerCancel={() => {
              clearTimeout(drag.current?.timer);
              if (drag.current?.moved) {
                // the system took the pointer mid-drag: the move still ends (the window sizes itself again)
                mover.moved();
                dispatch({ type: "drag", now: now(), on: false });
              }
              drag.current = null;
            }}
            onKeyDown={(event) => {
              if (event.key === "Enter" || event.key === " ") {
                event.preventDefault();
                onMascotPress("single");
              } else if (event.key === "ContextMenu" || (event.shiftKey && event.key === "F10")) {
                event.preventDefault();
                const at = artCenter();
                openMenu(at.x, at.y);
              }
            }}
            onContextMenu={(event) => {
              event.preventDefault();
              onEvent({ type: "context" });
              openMenu(event.clientX, event.clientY);
            }}
          >
            <span
              ref={grow}
              className="fb-grow"
              style={{ left: STAGE.left, top: STAGE.top, width: OWL_SIZE, height: OWL_SIZE, "--fb-grow": HOVER_GROWTH, "--fb-give": PRESS_GIVE } as React.CSSProperties}
            >
              <span className="fb-body" style={{ width: OWL_SIZE, height: OWL_SIZE }}>
                <Character
                  color={snapshot.color}
                  skin={snapshot.skin}
                  avatarSrc={snapshot.avatar?.src ?? null}
                  avatarX={snapshot.avatar?.focusX ?? 0.5}
                  avatarY={snapshot.avatar?.focusY ?? 0.5}
                  look={snapshot.mascot ? JSON.stringify(snapshot.mascot) : ""}
                  pose={snapshot.pose}
                  activity={activity}
                  prowling={prowling}
                  task={task}
                  waits={waitsOnPerson(snapshot)}
                  mascot={mascot}
                />
              </span>
            </span>
          </button>
          {!pinned && (
            <MascotBadge waiting={waiting} open={trayOpen} spell={!balloon && !(pillSideNow === "above" && (peekShown || call))} shift={wordsShift(shift, STAGE.width, OWL_BOX)} onEvent={onEvent} hover={owlHovered} />
          )}
          {fieldDrawn && (
            // one field for both, so a press on the mascot pins what is already typed
            <div
              className="fb-call fb-reply-call"
              data-pill-side={pillSideNow}
              data-peek={pinned ? undefined : ""}
              data-shown={peekShown ? "" : undefined}
              inert={!pinned && !peekShown}
              style={{ top: pillTop(pillSideNow, OWL_BOX), "--fb-pill-x": `${pinned ? 0 : fieldShift(shift, STAGE.width, FIELD_WIDTH)}px` } as React.CSSProperties}
            >
              <ReplyPill
                balloon={pinned ? balloon! : { input: peek, open: "", close: "" }}
                peek={!pinned}
                onEvent={onEvent}
                hover={controlsHover}
                wantsKeyboard={wantsKeyboard}
                callLabel={snapshot.hints.call}
                onFocusChange={setReplyBusy}
                onBusy={onFieldBusy}
                onPutAway={putFieldAway}
                words={words}
                end={<ActivityBell count={pinned || waiting?.hidden ? waiting?.count ?? 0 : 0} open={trayOpen} onEvent={onEvent} />}
              />
            </div>
          )}
          {call && (
            <div className="fb-call" data-pill-side={pillSideNow} style={{ top: pillTop(pillSideNow, OWL_BOX) }}>
              <MascotCallPill call={call} name={snapshot.name} card={callCard} onCard={setCallCard} onEvent={onEvent} hover={hover} levels={onLevels} />
            </div>
          )}
        </>
      )}
    </div>
  );
}
