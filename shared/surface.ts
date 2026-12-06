/** A place a bot can act. cloud covers both cloud backends — from the
 * person's seat they are the same "cloud computer" panel. Kept out of
 * shared/wire.ts so the shared sign-in vocabulary can name it without
 * closing a cycle with the wire model (#6304). */
export type Surface = "cloud" | "vm" | "local" | "browser";
