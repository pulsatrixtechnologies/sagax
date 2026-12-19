// One entry of screenPollers and its frame. Pure move from server/index.ts.

export type Frame = { png: string; mime: string };

export type ScreenPoller = {
  botId: string;
  timer: ReturnType<typeof setInterval> | null;
  capture: (fresh?: boolean) => Promise<void>;
  /** Which surface the last screen-touching tool acted on. A bot with both
   * a computer and a browser must be pictured on the one it just used. */
  surface: "browser" | "computer";
  last: Frame | null;
  /** Did this turn actually reach for the screen? A bot that merely HAS
   * a computer would otherwise end every reply — a one-word "yes"
   * included — with the same picture of an idle desktop. The flag lives
   * on the poller entry, which is created and dropped per turn, so it
   * cannot leak into a later one. */
  touched: boolean;
};
