---
name: windows-release
description: Build and verify the signed Sagax Windows installer, portable archives and update feed.
---

# Windows release

Follow the [release checklist](../../../docs/releasing.md#sagax-local-release-no-github-actions)
for the release commit, notes, gates and publication. The package version
comes from `forkVersion` in `package.json`. Leave the base version unchanged.

Use Node 24 or newer and pnpm 10.34.6. Complete the
[signing setup](../../../docs/releasing.md#windows-signing) first.
From the repository root run `pnpm package:fork:win` on Windows or
`pnpm package:fork:win:cross` on the release Mac. Packaging checks the
signatures and `latest.yml`. Stop if either check fails.

Check the installer, blockmap, update feed and both portable zip files
in `release/`. For each unpacked application run the native check with
its directory and architecture, for example

```powershell
node scripts/verify/release/verify-win-natives.mjs release/win-unpacked x64
```

Repeat for arm64 with the matching directory. Complete the
[Windows launch checks](../../../docs/releasing.md#windows) before release.
Publish all Windows and macOS assets together as described in the checklist.
