// sudo resets PATH, hiding a CLI installed only for the user running serve.
export const BROWSER_LIBRARIES_COMMAND = 'sudo env "PATH=$PATH" sagax browser install --with-deps';

export function reportChromeInstallError(report: (line: string) => void, reason: string, withDeps?: boolean) {
  report(`Chrome is not ready: ${reason}`);
  if (process.platform === "linux" && !withDeps) {
    report(`As the user running serve, run ${BROWSER_LIBRARIES_COMMAND}, then retry sagax browser install.`);
  }
}
