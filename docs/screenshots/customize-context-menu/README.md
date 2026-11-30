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
