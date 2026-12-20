/** The open copy_between_computers step, so a long copy names the file
 * on the working line and the person can stop the turn between files.
 * Composed into InternalEnvironmentsDeps. The handlers file stays at its
 * line pin, so the member lives here. */
declare module "./internal-environments-handlers.ts" {
  interface InternalEnvironmentsDeps {
    reportCopyProgress?(threadId: string, filePath: string): void;
  }
}

export {};
