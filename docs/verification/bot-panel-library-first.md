# The bot panel opening on the Library tab

M-20261216-012, lot L1a: the side-panel switch (Settings > Appearance >
Sidebar, off by default) makes a plain opening of the bot panel land on the
Library tab. A link that names a section or the computer still lands on
Activity, and the header pill reopens the panel on the tab it closed. Off,
the opening is on Activity, as before. This is the first lot of the chosen
mockup (round of 2026-12-16, option A: pages live inside the panel); it
delivers only the opening, not the pages in the panel.

Reproduce (headless, no window opens):

```sh
node scripts/capture/bot-panel-library-first.mjs
```

The captures, light and dark beside the mockup:

[light, English](assets/bot-panel-library-first/after-light-en.png),
[light, French](assets/bot-panel-library-first/after-light-fr.png),
[dark, English](assets/bot-panel-library-first/after-dark-en.png),
[dark, French](assets/bot-panel-library-first/after-dark-fr.png).

Tests: `src/components/BotSettingsDialog.library-first.dom.test.ts` and
`src/state/store/reduce-ui.panel-opening.test.ts`.