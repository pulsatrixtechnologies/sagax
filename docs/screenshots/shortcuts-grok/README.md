# The keyboard shortcuts sheet per layout (#8697)

Headless captures (real Chrome, gallery `src/gallery/interface-layouts.html`,
`screen=chat&sheet=shortcuts`, French, 1440 x 900, DPR 2) of the keyboard
shortcuts sheet, before and after the change.

- `grok-light-*`, `grok-dark-*`: the layout inspired by Grok Bot, in its own
  light and dark themes (`reference-light`, `reference-dark`), macOS keys.
- `grok-light-windows-*`: the same layout with the Windows and Linux keys.
- `default-light-*`, `default-dark-*`: the default Sagax layout (`daylight`,
  `pulsatrix`).

Before (Grok Bot layout): Sagax's own list. Previous or next bot is
Cmd/Ctrl+Shift+[ and ], Alt+Up/Down moves a section, Cmd/Ctrl+Shift+M mutes a
call, Settings has no row on Windows and Linux.

After (Grok Bot layout): previous or next bot is Alt+Up/Down, with new rows for
cycling bots (Control+Tab, Control+Shift+Tab), back and forward
(Cmd/Ctrl+[ and ]), the bot panel (Cmd+Shift+I or Cmd+Option+B, Ctrl+Alt+B on
Windows and Linux) and Connections (Cmd/Ctrl+Shift+M or W). Send shows its
second chord (Cmd/Ctrl+Enter), Settings shows Ctrl+Comma on Windows and Linux,
and the Mute and Move section rows are gone.

Default layout: the same rows and keys before and after (read from the open
sheet in the same browser session).
