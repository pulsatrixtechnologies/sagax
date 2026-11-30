# Customize opens from a right click (M-20261129-029)

Proof for the pull request that moves "Customize interface" out of the account
menu and onto a right click (or a long press) on the interface itself. Every
picture comes from a gallery page in headless Chrome (`channel: chrome`), on
the synthetic store only: no real names, no real numbers. Light is the
`daylight` skin, dark is `pulsatrix`. "before" is `origin/main`, "after" is
the branch.

## The account menu, the row that leaves

- `account-menu-light-fr-before.png` - Aide, Réglages, Personnaliser l'interface, Outils.
- `account-menu-light-fr-after.png` - Aide, Réglages, Outils.
- `account-menu-light-en-before.png` - Help, Settings, Customize interface, Tools.
- `account-menu-light-en-after.png` - Help, Settings, Tools.
- `account-menu-dark-fr-before.png` - the same French menu in the dark skin.
- `account-menu-dark-fr-after.png` - the row gone in the dark skin.
- `account-menu-dark-en-before.png` - the same English menu in the dark skin.
- `account-menu-dark-en-after.png` - the row gone in the dark skin.

## The message bar, the menu that answers

`bar-menu-*-before.png` is the bar's own little menu, which only the message
bar had. `bar-menu-*-after.png` is the app's one shared menu, over the same
bar: the two look alike on purpose, the change is that the same menu now
follows the click anywhere, and the account menu no longer repeats it.

- `bar-menu-light-fr-before.png` - the old bar menu, light, French.
- `bar-menu-light-fr-after.png` - the shared menu, light, French: "Personnaliser".
- `bar-menu-light-en-before.png` - the old bar menu, light, English.
- `bar-menu-light-en-after.png` - the shared menu, light, English: "Customize".
- `bar-menu-dark-fr-before.png` - the old bar menu, dark, French.
- `bar-menu-dark-fr-after.png` - the shared menu, dark, French.
- `bar-menu-dark-en-before.png` - the old bar menu, dark, English.
- `bar-menu-dark-en-after.png` - the shared menu, dark, English.

## The mode entered, the thing clicked held

`bar-mode-*-after.png`: the press landed on the bar's "+" control, the mode
opened with that control ringed in the accent colour, not the whole bar.

- `bar-mode-light-fr-after.png` - light, French.
- `bar-mode-light-en-after.png` - light, English.
- `bar-mode-dark-fr-after.png` - dark, French.
- `bar-mode-dark-en-after.png` - dark, English.

## Menus on a zone that had nothing before

The gallery's own bar and the sidebar head, where the old build answered
nothing at all.

- `bar-gallery-menu-light-fr-after.png` - "Personnaliser" over the gallery bar, light, French.
- `bar-gallery-menu-light-en-after.png` - "Customize", light, English.
- `bar-gallery-menu-dark-fr-after.png` - dark, French.
- `bar-gallery-menu-dark-en-after.png` - dark, English.
- `sidebar-menu-light-fr-after.png` - "Personnaliser" over the sidebar head, light, French.
- `sidebar-menu-light-en-after.png` - "Customize", light, English.
- `sidebar-menu-dark-fr-after.png` - dark, French.
- `sidebar-menu-dark-en-after.png` - dark, English.

## After review (the `review-*` files)

Headless Chrome (`channel: chrome`), the gallery Vite on its own port, the
synthetic store only. Light is `daylight`, dark is `pulsatrix`. `before` is
`origin/main` (`2694d098f1`), `pr-head` is the PR before the review fixes
(`9585882b54`), `after` is the fixed branch (`8a48c5b902`).

### No spacing drift

The real conversation header (`app-shell-sidebar.html`) and the real bot page
(`bot-profile.html`). `review-notes-*.json` hold every rect: the header's
controls row and its four slots, the title, the bot page panel, its cards and
its tabs. `before` and `after` are identical in all four skin and language
pairs; on `pr-head` the controls row was 80 px wide instead of 96 px, the two
empty controls (live call, tasks) having lost their 8 px gaps.

- `review-header-light-fr-before.png`, `review-header-light-fr-pr-head.png`, `review-header-light-fr-after.png` - the header, light, French.
- `review-header-dark-en-before.png`, `review-header-dark-en-pr-head.png`, `review-header-dark-en-after.png` - the header, dark, English.
- `review-botpage-light-fr-before.png`, `review-botpage-light-fr-after.png` - the bot page, light, French.
- `review-botpage-dark-en-before.png`, `review-botpage-dark-en-after.png` - the bot page, dark, English.

### A long press

- `review-press-bar-light-fr-after.png`, `review-press-bar-dark-en-after.png` - a finger held on the message bar's "+" (CDP touch): "Personnaliser" / "Customize", and the menu stays once the finger lifts.
- `review-press-row-light-fr-pr-head.png`, `review-press-row-dark-en-pr-head.png` - a long tap on a sidebar bot row through Chrome's own gesture pipeline (`Input.synthesizeTapGesture`, which fires contextmenu as Android and Windows do), PR before the fixes: Customize and the row's own Actions menu open together.
- `review-press-row-light-fr-after.png`, `review-press-row-dark-en-after.png` - the same long tap after the fixes: the row's own menu only. `review-gesture-notes-*.json` sample the menus at 550 ms, 900 ms and after the lift.

### The element clicked, and selected text

- `review-title-picked-light-fr-after.png`, `review-title-picked-dark-en-after.png` - a right click on the conversation title, then Customize: the title alone is outlined, not the header.
- `review-select-title-light-fr-after.png`, `review-select-title-dark-en-after.png` - a right click on the title's selected text: no Customize menu, the browser's own menu (Copy) is left to answer (`browserMenuKept: true` in the notes; headless Chrome draws no native menu).
