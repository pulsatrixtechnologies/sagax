/** The last turn of a conversation, in whole ms from the server's own marks
 * (server/turns/turn-trace.ts). Each field is there once its moment
 * happened. #4215: send to first word, where it went, and the total. */
export interface WireTurnTiming {
  /** Last meaningful output. A live connection sending only heartbeats
   * after that point sets stalledAt until the next useful update. */
  progressAt?: number;
  stalledAt?: number;
  /** Live startup milestones (epoch ms). Omitted once the engine is ready. */
  wakeAt?: number;
  toolsAt?: number;
  launchingAt?: number;
  /** the send arrived (or, when it did not wait for a warm-up, the person's
   * message was stored) -> the turn was handed to the engine */
  queueMs?: number;
  /** handed to the engine -> the first answer text */
  firstResponseMs?: number;
  /** from the same start as queueMs -> the first answer text */
  firstWordMs?: number;
  /** handed to the engine -> the prompt reached it (an engine that says so) */
  engineStartMs?: number;
  /** whether that engine was already running (warm) or started (cold) */
  engineStart?: "warm" | "cold";
  /** from the same start as queueMs -> the turn ended */
  totalMs?: number;
}
