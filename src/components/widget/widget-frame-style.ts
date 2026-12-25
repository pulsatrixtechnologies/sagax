/** Up to 600px on desktop, by the root's `size`, and never wider than the chat column. */
export const WIDTH: Record<string, string> = { sm: "max-w-[360px]", md: "max-w-[440px]", lg: "max-w-[600px]", full: "max-w-[600px]" };
/** The surface of every ask in the chat (AskCard, the question and sign-in cards): the composer's tone,
 * its 1px line, the 24px corner. No shadow of its own: nothing else in the thread floats. The line is a border,
 * inside the box: a transcript row paints nothing outside itself, so a ring around the card lost three sides (issue 10171). */
export const SURFACE = "w-full overflow-hidden rounded-3xl bg-composer border border-composer-ring transition-opacity";
