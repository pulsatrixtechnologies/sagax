# Remote session: the bar in the take-over window (mockup A)

The take-over window of a remote session (mockup A, D-20261216-024) carries a
bar in the black band above the screen: the screen picker with Précédent and
Suivant, the Fit / Actual size toggle, the clipboard chip and the sound
button. Each piece appears only once the computer announces its cap after
the v4 handshake (`screens`, `clip`, `audio`), so a computer that offers
none of them keeps only the toggle, and the bot's computer and browser
windows keep the band as it was (the slot is optional). The three pieces are
empty slots for now: their actions land with the multi-screen, clipboard and
sound lots.

`src/components/remote-session/RemoteTakeoverToolbar.tsx` draws the bar and
its three pieces (`RemoteScreenPicker.tsx`, `RemoteClipboardChip.tsx`,
`RemoteSoundButton.tsx`); `RemoteTakeover` in `RemoteScreenCard.tsx` feeds it
the caps from the control socket; `SandboxDesktopModal.tsx` got the optional
`toolbar` slot.

## The captures

Headless gallery scenes (`scripts/capture/remote-takeover-bar.mjs`,
`src/gallery/computer-screens.tsx` with `modal=remote`), dark skin, beside
the chosen mockup A.

| Reference, mockup A | Bar with every cap |
| --- | --- |
| ![Reference mockup A, two screens](../assets/remote-takeover-bar/reference-mockup-a-deux-ecrans.png) | ![Bar with every cap, French](../assets/remote-takeover-bar/remote-bar-all-caps-fr.png) |
| | ![Bar with every cap, English](../assets/remote-takeover-bar/remote-bar-all-caps-en.png) |

| Reference, mockup A | Bar with no cap |
| --- | --- |
| ![Reference mockup A, no extras](../assets/remote-takeover-bar/reference-mockup-a-sans-extras.png) | ![Bar with no cap, French](../assets/remote-takeover-bar/remote-bar-no-caps-fr.png) |
| | ![Bar with no cap, English](../assets/remote-takeover-bar/remote-bar-no-caps-en.png) |

## Checks

```sh
pnpm exec vitest run src/components/remote-session/RemoteTakeoverToolbar.dom.test.ts src/components/remote-session/RemoteScreenCard.test.ts src/components/computer/SandboxDesktopModal.dom.test.ts
pnpm typecheck
```