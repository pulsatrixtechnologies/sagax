// A bot that waits for the person keeps its eyes open, whatever set the wait
// (#11747): every character, every clip, read off the faces and lids the rigs
// draw from.
import { describe, expect, it } from "vitest";
import type { MascotCharacter } from "../../../shared/mascot-look";
import { FROG_FACES } from "@/components/frog-art";
import { frogExpressionForMood } from "@/components/FrogMascot";
import { frogCueFor, frogHeldFor, frogMoveAt, frogMoveFor, FROG_TRACKS } from "@/components/frog-moves";
import { GRUMP_FACES } from "@/components/grump-art";
import { grumpExpressionForMood } from "@/components/GrumpMascot";
import { GRUMP_MOVE_TIMING, grumpMoveAt, grumpMoveFor } from "@/components/grump-moves";
import { OGRE_FACES } from "@/components/ogre-art";
import { OGRE_MOVE_TIMING, ogreDesktopAction, ogreDesktopShot, ogreMoveFrame } from "@/components/ogre-moves";
import { SHIBA_FACES } from "@/components/shiba-art";
import { shibaExpressionForMood } from "@/components/ShibaMascot";
import { SHIBA_MOVE_TIMING, shibaMoveAt, shibaMoveFor } from "@/components/shiba-moves";
import { crabExpressionForMood } from "@/components/CrabMascot";
import { crabEyeDraw } from "@/components/crab-art";
import { crabHeldFor, crabMoveAt, crabMoveFor, CRAB_TRACKS } from "@/components/crab-moves";
import { hdKeyForActivity } from "@/components/hd-mascots/manifest";
import { EXPRESSIONS, expressionForMood } from "@/components/shape-engine";
import { awakeActivity, awakePose, waitsOnPerson } from "./awake";
import { mascotMotion, newMascotState, stepMascot, type MascotActivity, type MascotOptions } from "./behavior";
import { CLIP_MS } from "./clips";
import { bunbuMoodFor, grumpHeldFor, shapeExpressionForClip, shapeMoodForClip, shibaHeldFor, trombiPoseFor } from "./mascots";
import { mascotAsleep } from "./sleep";
import type { FloatingPose } from "./protocol";

/** From here an eye reads as half shut. */
const HALF = 0.35;
/** A move this short is a blink: an awake mascot still blinks. */
const BLINK_S = 0.25;
const CLIPS = [...Object.keys(CLIP_MS), "idle", "sleep", "drag", "working", "walk", "fly", "flyOut", "return"] as MascotActivity[];
const POSES: FloatingPose[] = ["idle", "think", "speak", "celebrate", "alert", "sleep"];

type Eye = { kind: string; lid?: number };
type Faces = Readonly<Record<string, { eyes: readonly Eye[] }>>;
const lidOf = (faces: Faces, face: string) => Math.max(...faces[face]!.eyes.map((eye) => (eye.kind === "open" ? eye.lid ?? 0 : 1)));
const over = (seconds: number) => Array.from({ length: 41 }, (_, step) => (seconds * step) / 40);

/** How far shut the eyes get while a character plays a clip under a pose, 0 open to 1 shut. */
const shutBy: Partial<Record<MascotCharacter, (activity: MascotActivity, pose: FloatingPose) => number>> = {
  shiba(activity, pose) {
    const rest = shapeExpressionForClip(activity) ?? shibaExpressionForMood(bunbuMoodFor(activity, pose));
    const moves = [shibaHeldFor(activity, pose), shibaMoveFor(activity)].filter((move) => move !== null);
    const hd = hdKeyForActivity(activity, pose);
    const painted = "still" in hd && ["sleepy", "love", "laughing"].includes(hd.still as string) || "loop" in hd && ["happy"].includes(hd.loop as string) ? 1 : 0;
    return Math.max(painted, lidOf(SHIBA_FACES, rest), ...moves.flatMap((move) => over(SHIBA_MOVE_TIMING[move].duration).map((at) => {
      const part = shibaMoveAt(move, at);
      return Math.max(lidOf(SHIBA_FACES, part.expression ?? rest), SHIBA_MOVE_TIMING[move].duration <= BLINK_S ? 0 : part.blink ?? 0);
    })));
  },
  grump(activity, pose) {
    const rest = shapeExpressionForClip(activity) ?? grumpExpressionForMood(bunbuMoodFor(activity, pose));
    const moves = [grumpHeldFor(activity, pose), grumpMoveFor(activity)].filter((move) => move !== null);
    return Math.max(lidOf(GRUMP_FACES, rest), ...moves.flatMap((move) => over(GRUMP_MOVE_TIMING[move].duration).map((at) => {
      const part = grumpMoveAt(move, at);
      return Math.max(lidOf(GRUMP_FACES, part.expression ?? rest), part.blink ?? 0);
    })));
  },
  frog(activity, pose) {
    const rest = shapeExpressionForClip(activity) ?? frogExpressionForMood(bunbuMoodFor(activity, pose));
    const state = { activity, pose, task: "waiting" as const };
    const moves = [frogHeldFor(state), frogMoveFor(activity), frogCueFor({ ...state, task: "idle" }, state), frogCueFor({ ...state, pose: "idle" }, state)].filter((move) => move !== null);
    return Math.max(lidOf(FROG_FACES, rest), ...moves.flatMap((move) => over(FROG_TRACKS[move].duration).map((at) => {
      const frame = frogMoveAt(move, at);
      return Math.max(lidOf(FROG_FACES, frame.expression ?? rest), frame.blinkL, frame.blinkR);
    })));
  },
  ogre(activity, pose) {
    const moves = [ogreDesktopAction(activity, pose), ogreDesktopShot(activity, { activity: "" })].filter((move) => move !== null);
    return Math.max(...moves.flatMap((move) => over(OGRE_MOVE_TIMING[move].duration).map((at) => {
      const frame = ogreMoveFrame(move, at);
      return move === "blink" ? 0 : Math.max(lidOf(OGRE_FACES, frame.expression), frame.blink);
    })));
  },
  crab(activity, pose) {
    const open = JSON.stringify(crabEyeDraw("neutral"));
    const shut = (face: string) => (JSON.stringify(crabEyeDraw(face)) === open ? 0 : 1);
    const rest = shapeExpressionForClip(activity) ?? crabExpressionForMood(bunbuMoodFor(activity, pose));
    const moves = [crabHeldFor(activity, pose), crabMoveFor(activity)].filter((move) => move !== null);
    return Math.max(shut(rest), ...moves.flatMap((move) => over(CRAB_TRACKS[move].duration).map((at) => shut(crabMoveAt(move, at).expression ?? rest))));
  },
  bunbu: (activity, pose) => (["sleeping", "happy"].includes(bunbuMoodFor(activity, pose)) ? 1 : 0),
  shape(activity, pose) {
    const face = EXPRESSIONS[expressionForMood(shapeMoodForClip(activity, pose))];
    return 1 - Math.min(face.left.open, face.right.open, face.left.h / face.left.w, face.right.h / face.right.w);
  },
  trombi: (activity, pose) => (trombiPoseFor(activity, pose) === "sleep" ? 1 : 0),
};

const characters = Object.keys(shutBy) as (keyof typeof shutBy)[];
const waitingOptions: MascotOptions = { reduced: false, flyAway: false, canMove: false, random: () => 0.5 };

describe("a waiting mascot's eyes (#11747)", () => {
  it.each(characters)("%s keeps them open through every clip and every pose", (character) => {
    const lowered = POSES.flatMap((pose) => CLIPS.filter((clip) => shutBy[character]!(awakeActivity(clip, character), awakePose(pose, character)) >= HALF).map((clip) => `${clip} under ${pose}`));
    expect(lowered).toEqual([]);
  });

  it.each(characters)("%s that does not wait still shuts them to sleep", (character) => {
    expect(shutBy[character]!("sleep", "sleep")).toBeGreaterThan(HALF);
  });

  it("the owl's frames lower no lid while it waits, and do again after", () => {
    const lid = (clip: MascotActivity, waiting: boolean) => Math.max(...over(2).map((at) => {
      // past the cross-fade, and with no blink under it (the alert pose does not blink)
      const state = { ...newMascotState(0), activity: clip };
      return mascotMotion(state, { now: at * 1000, pose: awakePose("sleep", "owl"), waiting, reduced: false, gaze: null }).lid;
    }));
    for (const clip of CLIPS) expect(lid(clip, true), clip).toBe(0);
    expect(lid("sleep", false)).toBe(1);
    expect(lid("petted", false)).toBeGreaterThan(0.5);
  });

  it("a yawn picked while the bot waits ends there; without a wait it goes on into sleep", () => {
    const after = (task: "waiting" | "idle") => {
      const yawning = stepMascot(newMascotState(0, task), { type: "move", now: 10, clip: "yawn" }, waitingOptions).state;
      expect(yawning.activity).toBe("yawn");
      return stepMascot(yawning, { type: "tick", now: yawning.until! }, waitingOptions).state.activity;
    };
    expect(after("waiting")).toBe("idle");
    expect(after("idle")).toBe("sleep");
  });

  it("any open request makes it wait, one hidden from the mascot in Customize too", () => {
    expect(waitsOnPerson({ task: "waiting", waiting: null })).toBe(true);
    expect(waitsOnPerson({ task: "error", waiting: { count: 1, latest: "", at: 1, hidden: true } })).toBe(true);
    expect(waitsOnPerson({ task: "idle", waiting: null })).toBe(false);
    expect(mascotAsleep("idle", "sleep")).toBe(true);
  });
});
