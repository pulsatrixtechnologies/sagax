# The light model menu (M-20261216-012, lot L4b)

The composer's model chip, with its personal switch on
(`sagax.lightModelMenu.v1`, off by default: while off the day's menu, with
its cascades, is unchanged). One level, one column: the four modes, the
favorites and the model in use, "All models" opening the existing cascade,
and the effort as segmented buttons (the one effort rule of
`src/lib/effort-pick.ts`). Every choice closes the menu: two clicks from the
closed chip to a mode, a favorite or a level sent.

Captured through the gallery `src/gallery/mode-menu.tsx` (`?light=1`, real
Chrome headless, DPR 2), each beside the chosen mockup (E5 A,
D-20261216-038):

| Theme | French | English | Mockup |
|---|---|---|---|
| light | [fr](assets/light-model-menu/light-model-menu-light-fr.png) | [en](assets/light-model-menu/light-model-menu-light-en.png) | [fr](assets/light-model-menu/mockup-e5-A-light-fr.png) · [en](assets/light-model-menu/mockup-e5-A-light-en.png) |
| dark | [fr](assets/light-model-menu/light-model-menu-dark-fr.png) | [en](assets/light-model-menu/light-model-menu-dark-en.png) | [fr](assets/light-model-menu/mockup-e5-A-dark-fr.png) · [en](assets/light-model-menu/mockup-e5-A-dark-en.png) |

Reads on the captures: the mode in use checked, favorites with their
provider, no Custom or Effort cascade row, the effort bar under the last
hairline. A model with no levels draws no bar; a mode that imposes its
level draws a line of text (`docs/model-modes.md`). Tests:
`src/components/LightModelMenu.dom.test.ts`.