/** The sign-in choice is offered on macOS and Windows. Linux has no startup entry. */
export function openAtLoginSupported(platform: string): boolean {
  return platform === "darwin" || platform === "win32";
}
