/** How the computer code runs an engine's command line. It lives on its own so
 * that the files that only need the shape do not import the whole computer module. */
export type CommandRunner = (
  command: string,
  args: string[],
  timeout?: number,
) => Promise<{ stdout: string }>;
