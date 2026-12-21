# Browser-ready desktop packages

Desktop installers include the pinned `agent-browser` engine and Chromium
Headless Shell. A fresh installation needs no separate browser download.
This is an automation browser, not a headed Google Chrome application.
Browser access is off in a fresh home until the desktop's first-run welcome
turns it on, for the workspace (Settings) and for
each bot (its computer panel); switching either off withholds the browser,
and bundling executables never overrides that switch.

## Package layout and lookup

`pnpm package:prepare` runs `pnpm build:browser`. It downloads verified vendor
archives and stages `dist-native/browser/PLATFORM-ARCH`, copied as
`Resources/browser-engine` on macOS or `resources/browser-engine` elsewhere.
Each package includes only its target architecture: macOS ARM64/x64,
Windows x64, or Linux x64.

The server receives `SAGAX_RESOURCES_PATH` from Electron. It resolves an explicit
`SAGAX_AGENT_BROWSER_PATH` override first, then the complete bundled engine and
browser, then a separately installed engine or PATH. An incomplete bundle
fails closed with a reinstall/update message. An explicit
`AGENT_BROWSER_EXECUTABLE_PATH` still overrides the browser executable.
Profiles, cookies and downloads are user data, never packaged resources.

The npm/self-hosted distribution stays small and retains its explicit browser
installation flow. Desktop packaging does not silently enlarge the npm tarball.

## Signed-in sites

Each built-in browser lists its signed-in sites (Settings → Browser profiles,
or a bot's Browser panel) with Sign out per site and Sign out of all. It works
the same on desktop, a server and Cloud, for an open or a closed browser.

## Process hygiene

Each built-in browser is an agent-browser daemon and the Chrome it starts.
agent-browser starts the daemon in a session of its own and Chrome in a
process group of its own, so neither stops with Sagax, and a daemon
nothing closes keeps its Chrome for the engine's one-hour idle timeout. The
same rules hold on the desktop, a server and Cloud:

- **Closing waits for the processes.** `close` answers before the daemon
  has exited (about 150 ms later on a Mac). A browser counts as closed once
  the engine no longer lists it and nothing of the process tree read before
  the close still runs. Past the deadline the daemon gets TERM first, alone,
  so it can still save the sign-ins from its Chrome; whatever is left after
  a short grace is killed by process group, and a process outside those
  groups by its pid (Windows: `taskkill /T`), and Chrome's temporary profile
  folder is removed as the daemon would have. Only a pid file that still names
  this session's daemon is acted on: the same agent-browser binary, with
  `AGENT_BROWSER_DAEMON=1` and the session's name in its environment (on
  Windows, which shows neither, the same image, checked again before
  `taskkill` and while waiting). Each process is matched by its start time,
  so a pid the system gave to another program, another bot's daemon or an
  engine command included, is never signalled. A browser that is not running
  is never sent `close` at all: the CLI would start a daemon only to stop it
  again (and leave its `.config` file behind). On Linux the process table is
  read from `/proc`, so an image without `ps` works the same.
- **Unused browsers close.** A browser nothing has used for
  `browserEngine.idleTimeoutMinutes` in `config.json` (1 to 60; 10 when
  unset) is closed: no bot call (a tool listing counts), no turn that has
  used it and is still running, no person holding it, no open Browser panel.
  Saved sign-ins stay, and the bot's next browser call opens it again and is
  told its pages are gone. A temporary browser saves nothing, so it starts
  fresh, and the bot is told its sign-ins went too. A browser attached to
  the person's own Chrome (`browserEngine.attachCdpUrl`) is never closed.
- **Leftovers are swept.** A crash or a kill closes nothing, so the server
  sweeps when it starts, every minute, and at shutdown. It closes only this
  data dir's browsers: each bot's own, each built-in profile's, the ones this run
  used, and its temporary browsers, whose names carry a tag of the data dir. A Chrome whose
  daemon was killed under it (by the OOM killer, by hand) can never be used
  again: it is found by the session its environment names and stopped, and
  its profile folder removed. Anything else under the same HOME, such as a
  person's own agent-browser sessions, is left alone. Browsers are told
  apart by session name, and agent-browser keeps one daemon per name under a
  HOME: a person's own agent-browser session named like one of this data
  dir's profiles (a profile from before profile ids were random, such as
  `work`), or a copy of this data dir run under the same HOME, shares this
  data dir's browsers, and the sweep closes them as its own. Windows lists no
  environments, so there a Chrome whose daemon was killed is not found.

**Containers.** Chrome's helper processes need something to collect them
once their parent exits, and Chrome needs shared memory. Both Docker compose
files and the Podman one set `init: true` and `shm_size: 512m`, as
the desktop containers do (`--shm-size 512m`); a plain
`docker run` wants `--init --shm-size=512m`. The browser engine can
switch from shared memory to disk when available shared memory is small.
The managed Chrome launcher strips any automatic `--no-sandbox` flag the
engine adds.

If Chrome reports a sandbox failure inside an isolated Linux container,
the operator can set `SAGAX_BROWSER_SANDBOX=0` on the server and restart it.
This uses the container as the isolation boundary. Only the server process
environment can enable the override. It is off by default, including in the
desktop app and on Linux hosts. On Linux, Sagax checks for `/.dockerenv`,
`/run/.containerenv`, or a nonempty `KUBERNETES_SERVICE_HOST`. These markers
can be present outside a container. With the override set, a false positive
would launch Chrome without its sandbox, so the operator must confirm the
isolation before using it. Attached browsers keep their own launch settings.

## Video recording

The macOS and Linux engine is pinned to agent-browser 0.45.0. Its
[`record start` and `record restart`](https://agent-browser.dev/recording)
commands record the active page at 30 fps by default; `--fps 60` selects 60 fps
(valid range: 1–60). This saves a video file; it does not enable a live view.
Recording requires `ffmpeg` on the server's PATH, with `libvpx` for WebM or
`libx264` for MP4. `agent-browser doctor` reports these optional dependencies.
They are not bundled or required for normal browsing. Higher frame rates use
more CPU and disk space; the actual distinct frames depend on page repaints.
There is no recording control in OMB's browser panel.

## Linux sandbox

Use the `.deb` on Ubuntu 24.04. Its package hooks install a narrowly scoped
AppArmor policy for the root-owned browser executable under `/opt/Sagax`.
They do not disable the browser sandbox or change the global user-namespace
restriction. See [Linux desktop](linux-desktop.md).

The AppImage contains the same binaries, but cannot install a privileged
sandbox policy. Restricted hosts may need the `.deb` rather than the AppImage.

## Release verification and updates

Versions, URLs, sizes and SHA-256 digests live in
`server/browser/browser-bundle-release.ts`; engine pins are shared with
`server/browser/browser-engine-release.ts`. Every cached download is rechecked.
Preparation inventories the entire vendor tree, including licenses. The
`afterPack` gate rejects missing resources, changed bytes or wrong executable
architectures before signing. macOS signing changes native bytes, so signed
packages are subsequently checked using code signatures and runtime tests,
not the original upstream executable hashes.

Run the real browser check against an unpacked app:

```sh
node scripts/smoke-browser-bundle.mjs --resources /absolute/app/resources
```

On macOS, use `/absolute/Sagax.app/Contents/Resources`. On Linux, run as
an unprivileged user against the installed `.deb` at
`/opt/Sagax/resources`. This check creates its own empty home and local
web page, checks automatic discovery, navigation, typing/clicking, screenshot
delivery and two-bot cookie/storage isolation, then removes only its fixture.
No model account or user browser profile is used. Cross-target `--check-only`
checks layout only and is not evidence of successful browser execution.

The release workflows run this check on native macOS, Windows and Linux
runners before publishing. macOS also verifies the browser binaries are signed
with the app's team identity. The browser is updated through a reviewed app
release: review the new vendor target/license contents, update all platform
pins, run preparation/tests and the native package gates, and ship promptly
when browser security updates are needed. There is no independent automatic
browser updater in the desktop bundle.

### Temporary Windows engine backport

Windows uses an explicitly identified Sagax build of agent-browser
0.36.0, with the handle-inheritance fix from
[upstream PR #1781](https://github.com/vercel-labs/agent-browser/pull/1781).
No official release through 0.45.0 notes this fix (the pull request was closed
unmerged), so Windows stays on the native-verified `0.36.0-patched.1` revision
and does not yet get the new recording options. Do not replace it with the
official Windows binary.
The original binary can hang when a newly started background browser holds
the tool call's output connection open. The backport changes that Windows
startup behavior; it does not include the PR's broader output-reader rewrite
or unrelated changes from upstream main.

The artifact-only **Windows browser vendor build** workflow builds the pinned
source and checked-in patch, retains the licenses and build provenance, and
tests cold start plus close/reopen through the same MCP connection on Windows.
Its candidate must be reviewed and its exact size and SHA-256 pinned before
the normal application packaging workflow consumes it. Candidate testing does
not replace the packaged-app tests. Published vendor bytes must not be
overwritten; a changed build needs a new revision and reviewed pins.

The pinned Windows bytes are fetched by asset ID from the [Sagax release](https://api.github.com/repos/pulsatrixtechnologies/sagax/releases/402578910),
which also includes `SHA256SUMS`, the license and the patch. The runtime and
packager verify the same size and digest. To rebuild them without GitHub Actions, run
`scripts/build-windows-browser-vendor.mjs` in a Linux x64 container (for
example `docker run --platform linux/amd64` with Node 24, Rust 1.97.1,
pnpm 11.1.3 and `mingw-w64`), then pin and host the new revision.

The Windows revision has a separate managed installation directory so an old
0.36.0 download is not mistaken for the patched engine. Existing copies of
the verified backport are reused under the new directory name. Desktop packages use
their bundled engine. Explicit executable overrides remain user-managed.
Remove the backport when an official release includes the fix and passes the
same native cold-start and restart tests.

Complete upstream notices and provenance are in
[`third_party/browser`](../third_party/browser/README.md). The full Google
Chrome distribution and its proprietary Widevine component are not bundled.

## What a bot's browser can reach

Port of upstream (2026-10-19). Every Chrome Sagax launches for a bot
sends all of its connections through an egress gate: a SOCKS5 server on
`127.0.0.1`, one per browser session, run by the Sagax server
(`server/browser/egress/`, adapted from T3 Code, MIT). The gate resolves names
itself and checks every address a name resolves to before it connects, so
redirects and DNS rebinding reach nothing it would refuse. It carries bytes
only, so TLS, HTTP/2 and WebSockets are unchanged. Chrome sends loopback
traffic through it too (`<-loopback>` bypass rule), and WebRTC sends no UDP
around it, except in a meeting browser, whose audio and video need UDP (its
pages still go through the gate). If the gate is not running, the browser
connects nowhere.

| Destination | Desktop | Server (self-hosted, organization, AKS sandbox) |
|---|---|---|
| Public internet | yes | yes |
| Sagax's own ports (loopback and this machine's addresses) | no | no |
| Other ports on this computer | yes, by `localhost` or an address, not by a public name | only servers a bot's own processes opened (Linux), or allowed below |
| Local network: 10/8, 172.16/12, 192.168/16, 100.64/10, fc00::/7 | yes, unless `browserEngine.egress.localNetwork` is `false` | only what `browserEngine.egress.allow` lists |
| Link-local and cloud metadata (169.254/16 with Azure IMDS, fe80::/10, `fd00:ec2::254`, 100.100.100.200) | no | no |
| 0/8, 198.18/15, multicast | no | no |

Sagax's own ports are the server's and its webhook receiver's, the desktop
client relay, the Mobile app sidecar and its control page and gateway, the Vite dev
server, the Local VM viewer, every port the server process has listened on,
the ports the desktop app reports, each gate, and agent-browser's stream
servers and Chrome DevTools ports. Servers add their HTTPS edge (8080),
Caddy's admin API (2019) and the ports of fleet workspaces. On an AKS sandbox
the pod and service networks are private addresses, so a bot's browser never
reaches the cluster.

Azure's WireServer (`168.63.129.16`) counts as metadata on every host. On a
shared server (organization, hosted workspace, service trust) no port a bot
started is open to the bots' browsers, since one bot's page must never reach
another bot's server; list it in `browserEngine.egress.allow` if needed.

"A bot's own processes" means a process in the session of an engine running a
bot's turns, so a dev server the bot started keeps counting after the shell
that started it exits. Platforms other than Linux cannot tell, so there only
allowed destinations are reachable.

A server opens more with `config.json`:

```json
{ "browserEngine": { "egress": { "allow": ["192.168.1.0/24", "10.0.0.5:8080", "127.0.0.1:9000"] } } }
```

Each entry is an address or CIDR range with an optional `:port` (IPv6 in
brackets for a port: `[fd12::1]:443`). `localhost` resolves to both loopback
addresses, so `127.0.0.1:9000` also allows `[::1]:9000` and the other way
round, on that port only. Metadata and link-local addresses stay closed
whatever it lists, and so do Sagax's own ports on loopback and on this
machine's addresses. A range without a port (`192.168.1.0/24`) opens every
port of the private addresses it covers except the numbers Sagax's own
listeners use, because this machine can answer under an address it does not
hold (a container's host gateway). A service on another machine that uses one
of those numbers opens when the entry names that machine (`10.0.0.5`) or that
port (`10.0.0.0/24:8080`). The desktop app ignores
it. Every refused connection shows up in the bot's next browser result:
`The page tried to reach "127.0.0.1:8799" (blocked: Sagax's own service)`.

`agent_browser_read` reads the page open in the browser. Given an address,
agent-browser would fetch it with its own HTTP client, around the browser and
the gate, so Sagax does not offer that parameter and refuses a call that
passes one; the bot opens the address first. Every launched Chrome stays off
the system keychain (`--use-mock-keychain`) or keyring
(`--password-store=basic`).

A Chrome attached over CDP (`browserEngine.attachCdpUrl`) is the person's own
and does not go through the gate (an operator's explicit choice, for every
bot of that server); the server never treats a browser as its
owner anyway ([A browser signs in](self-hosting.md#a-browser-signs-in)), and
the sidecar's control page needs its per-launch token. The widget check
(`server/widgets/widget-check.ts`) keeps its own Chrome with no network at all.
