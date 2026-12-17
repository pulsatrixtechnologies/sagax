# The composer's footer row (#8107)

The message box's controls sit in a footer row: the field keeps the full
width of the box on its own line, the `+` sits bottom-left and the action
bar (model chip, usage pill when placed in the bar, mic and send) bottom-
right. A long message wraps over the whole width instead of a narrow
column beside the controls, and the box grows upward as the text grows.

Captured through the gallery `src/gallery/composer-footer.tsx` (real
`<Composer/>`, synthetic bot, real Chrome headless, DPR 2) by
`scripts/capture/composer-footer.mjs`, which types a long message into the
field and asserts the geometry before shooting: the field spans at least
85% of the row, the action bar and the `+` sit below the field's bottom,
the `+` at the row's left. Each theme is captured at a wide box (760 px)
and a narrow one (342 px).

| Theme | Wide box | Narrow box |
|---|---|---|
| light | [long-light.png](assets/composer-footer/long-light.png) | [narrow-light.png](assets/composer-footer/narrow-light.png) |
| dark | [long-dark.png](assets/composer-footer/long-dark.png) | [narrow-dark.png](assets/composer-footer/narrow-dark.png) |

Reads on the captures: three wrapped lines at the box's full width, `+`
bottom-left, model chip, mic and send bottom-right. Test:
`src/components/Composer.tsx-parts/ComposerFooterRow.test.ts`.