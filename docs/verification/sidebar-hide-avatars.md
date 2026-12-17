# Hide bot avatars in the sidebar

A personal switch, off by default, in Settings > General > Appearance > More
appearance > Sidebar, beside the other personalization switches
(`src/lib/personalize-preferences.ts`). Off, the sidebar draws exactly what it
drew. On, every bot row that draws text (the default density, Compact and
Minimal) is its name and role only: no mascot, no photo, no coloured square.
The live signals the avatar's corner carried stay visible as a small dot in a
fixed slot beside the name, so every name starts at the same place: green
while the bot works, amber while it waits on the person, the accent while it
waits on a teammate, grey while a message is queued, and the alert mark after
a failed step. The unread dot at the end of the row does not change. The
collapsed rail is the avatars alone, so it keeps them, and the pinned tiles
keep their pictures. The switch follows the person across devices (the synced
preference list) and bots can set it (`appearance.hideSidebarAvatars`).

Reproduce (headless, no window opens):

```sh
node scripts/capture/sidebar-hide-avatars.mjs
```

The shots are cut to the sidebar on the tight-list cast (bots at work,
waiting, waiting on a teammate, unread). `capture.json` says, for each shot,
how many rows draw an avatar, how many draw the dot slot, and which dots show.

Default density, before (off) and after (on):

- light: [French before](assets/sidebar-hide-avatars/before-comfortable-light-fr.png), [French after](assets/sidebar-hide-avatars/after-comfortable-light-fr.png), [English before](assets/sidebar-hide-avatars/before-comfortable-light-en.png), [English after](assets/sidebar-hide-avatars/after-comfortable-light-en.png)
- dark: [French before](assets/sidebar-hide-avatars/before-comfortable-dark-fr.png), [French after](assets/sidebar-hide-avatars/after-comfortable-dark-fr.png), [English before](assets/sidebar-hide-avatars/before-comfortable-dark-en.png), [English after](assets/sidebar-hide-avatars/after-comfortable-dark-en.png)

Minimal density, before (off) and after (on):

- light: [French before](assets/sidebar-hide-avatars/before-tight-light-fr.png), [French after](assets/sidebar-hide-avatars/after-tight-light-fr.png), [English before](assets/sidebar-hide-avatars/before-tight-light-en.png), [English after](assets/sidebar-hide-avatars/after-tight-light-en.png)
- dark: [French before](assets/sidebar-hide-avatars/before-tight-dark-fr.png), [French after](assets/sidebar-hide-avatars/after-tight-dark-fr.png), [English before](assets/sidebar-hide-avatars/before-tight-dark-en.png), [English after](assets/sidebar-hide-avatars/after-tight-dark-en.png)

The Settings row: [light, French](assets/sidebar-hide-avatars/settings-row-light-fr.png),
[light, English](assets/sidebar-hide-avatars/settings-row-light-en.png),
[dark, French](assets/sidebar-hide-avatars/settings-row-dark-fr.png),
[dark, English](assets/sidebar-hide-avatars/settings-row-dark-en.png).

Tests: `src/components/Sidebar.hide-avatars.dom.test.ts`, with the
personalization pattern's own `src/lib/personalize-preferences.test.ts`,
`shared/personalize-settings-actions.test.ts` and
`src/components/settings/AppearanceSettings.personalize.dom.test.ts`.
