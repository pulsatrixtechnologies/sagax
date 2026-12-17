# Remote screen refused states (mockup B)

The remote session's screen card when the computer refuses control
(D-20261216-019, mockup B): it says only what blocks, with the one action
that unblocks it.

- macOS without Screen Recording: the short refused line, a button to the
  Mac's Screen Recording settings pane (the app's permission bridge), and a
  calm line naming Accessibility as the second permission.
- A Wayland-only computer (a desktop with no X11 socket, the state the
  assistant's own Wayland notice reports): a Read only chip, the honest
  line, Retry, and a calm line about the X11 session.

## Captures

Headless Chrome (Playwright `channel: "chrome"`, no window), the real
`RemoteScreenCard` from the `src/gallery/remote-screen-refused.tsx` gallery
page, dark (pulsatrix) and light (daylight):

```sh
node scripts/capture/remote-screen-refused.mjs
```

Checked in beside the mockup:
[denied, dark](assets/remote-screen-refused/screen-denied-dark.png),
[denied, light](assets/remote-screen-refused/screen-denied-light.png),
[read only, dark](assets/remote-screen-refused/screen-read-only-dark.png),
[read only, light](assets/remote-screen-refused/screen-read-only-light.png).