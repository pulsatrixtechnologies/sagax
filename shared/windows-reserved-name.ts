// The device names Windows keeps for itself. A file called NUL, CON.txt or
// com1.log does not hold what is written to it: Windows reads the name up to
// its first dot or colon, whatever the case, as the device. One list for the app
// (a download's name, src/lib/message-file.ts) and for the server (a file
// returned to a Windows computer, server/desktop/lid-return.ts).
// The console's own two names, and the ports numbered with a superscript
// digit (¹ ² ³), are devices too.
const RESERVED = /^(?:CON|PRN|AUX|NUL|CONIN\$|CONOUT\$|COM[0-9¹²³]|LPT[0-9¹²³])$/;

/** Whether Windows would read this file name as one of its devices. */
export function isWindowsReservedName(name: string): boolean {
  return RESERVED.test(name.split(/[.:]/, 1)[0]!.trimEnd().toUpperCase());
}
