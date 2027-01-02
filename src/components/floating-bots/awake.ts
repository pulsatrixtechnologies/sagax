// A bot that waits for the person keeps its eyes open, whatever set the wait
// (#11747): while it waits, a clip or a pose that would shut or half-shut the
// eyes its character wears gives way to the attentive one. The body's own
// motion (a hop, a lean, a drag) goes on. waiting-eyes.test.ts reads every
// character's faces and lids against these lists.
import type { MascotCharacter } from "../../../shared/mascot-look";
import type { MascotActivity } from "./behavior";
import type { FloatingPose, FloatingSnapshot } from "./protocol";

/** The clips every character plays with open eyes (a blink aside). */
const OPEN_EYED: ReadonlySet<MascotActivity> = new Set<MascotActivity>([
  "idle", "look", "lookBack", "tilt", "turn", "bob", "think", "surprised", "startled", "land", "sniff", "earTwitch", "scuttle",
  "walk", "fly", "flyOut", "return", "working", "drag",
]);
/** ...but for these, whose own face for it has lowered lids. */
const LOWERED: Readonly<Partial<Record<MascotCharacter, readonly MascotActivity[]>>> = { grump: ["drag"], frog: ["tilt", "think"], ogre: ["bob"] };
/** The frog's long jump lands with lowered lids: called home by the wait, it hops. */
const FLIGHTS: ReadonlySet<MascotActivity> = new Set<MascotActivity>(["fly", "flyOut", "return"]);
/** What the brain's pose may still be while the bot waits: it talks and thinks, but not with a half-lidded face. */
const POSES: Readonly<Partial<Record<FloatingPose, readonly MascotCharacter[]>>> = { speak: ["grump", "frog"], think: ["frog"] };

/** Whether this bot waits for the person: its task says so, or a request of its conversations is still open. */
export const waitsOnPerson = (snapshot: Pick<FloatingSnapshot, "task" | "waiting">): boolean => snapshot.task === "waiting" || Boolean(snapshot.waiting?.count);

/** The clip a waiting character is drawn in. The owl's lids are its frames' (behavior.ts), so it plays every clip. */
export function awakeActivity(activity: MascotActivity, character: MascotCharacter): MascotActivity {
  if (character === "owl") return activity;
  if (character === "frog" && FLIGHTS.has(activity)) return "walk";
  return OPEN_EYED.has(activity) && !LOWERED[character]?.includes(activity) ? activity : "idle";
}

/** The pose a waiting character is drawn in: attentive, unless it talks or thinks with its eyes open. */
export function awakePose(pose: FloatingPose, character: MascotCharacter): FloatingPose {
  const lowered = POSES[pose];
  return lowered && !lowered.includes(character) ? pose : "alert";
}
