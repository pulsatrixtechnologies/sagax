# Lid close and file return

Refs #8850, #6560. D-20261129-007, D-20261219-002, D-20261219-010 and D-20261219-011.

## What happens today

1. **Sleep.** On system suspend, Electron records a sleep sequence and sends it when the desktop bridge disconnects. If the acknowledgement is lost, the desktop reports the sequence again when it reconnects. Quitting the app is an ordinary disconnect.
2. **Capture.** The bridge holds the active writes before disconnecting. When `BridgePower` accepts the sequence, `LidHandoffs.capture` calls `captureSleepWork`. It passes the open writes for each conversation and bot to `writeLidHandoff`. The server already has the bytes and does not need to read the sleeping disk.
3. **Working folders.** Each file has its own destination (`to`) and working folder (`workingDirectory`) in the bundle. The folder comes from that write's path using the desktop's path conventions. For example, two reports with the same name in different folders keep both destinations. A command's working directory never redirects another write. Home-relative paths stay relative to the desktop's home. Older bundles still return by their full destination.
4. **Wake.** Reconnecting the same computer starts the return through the desktop bridge. Each file goes to its original or intended location. If the name is taken, both files are kept and the conversation reports both paths. Files that could not be returned stay on the server. A later attempt only needs the remaining files.

A live turn waiting on a desktop write stays on the same call when the server captures it. After wake, the verified destination (including a renamed sibling) goes back to that caller. Another disconnect during transfer leaves the call pending. A refused return reports a tool error. Closing the app normally, stopping the turn or deleting the conversation cannot start another turn. Other desktop calls still end at sleep.

The live call belongs to the server process. A restart preserves the files but cannot restore the waiting caller. A return never starts a new conversation or replays a command.

## Work still planned

Continuing a turn during sleep requires a checkpoint while the computer is awake. Keep the working files, partial result, runtime state and pending job IDs together. Track folder changes and each new file's intended destination. Identify missing inputs before running dependent work.

For #6560, restore the checkpoint once in the person's server environment. Reconcile work already in flight, keep the answer on the same thread and record created or changed files with their destinations. Handle both an early wake and a server restart without repeating work. Use the existing return path when the outputs and the computer are both ready.

## Product tests

- `server/desktop/lid-capture.test.ts` drives Electron suspend through the bridge routes and reads the saved bundle. It also covers replay, ordinary disconnects and Windows paths.
- `server/desktop/lid-return.test.ts` checks the folders saved for same-name files, their contents after reconnect and the files kept after a partial return.
- `server/desktop/lid-return.e2e.test.ts` exercises the return through an isolated server.

## Decisions

- D-20261219-017. Every system suspend triggers handoff, whether caused by closing the lid, manual sleep or idle sleep. Closing the lid while the computer stays awake does not. Quitting the app is an ordinary disconnect.
- D-20261219-018. Save a path for every file in the packet. Return each to its own original or intended location, even when the turn changed folders. If a binding is unavailable, retain that output and explain why. Never redirect it to the last active folder.
- D-20261219-019. Keep both files on every collision, even if the existing file appears unchanged. Create a distinct sibling exclusively and report both paths on the thread.
