# Composer: the + menu, clamped inside the window (#8289)

The composer's + menu (Attach file, GIF, Teach a..., Listen to...) used to open
partly outside the window in a narrow one: the labels were cut off on the right.
The menu is now placed beside the + and clamped to the viewport, with the + on
the left or on the right of the field, and with a side panel open.

`src/gallery/composer-plus-place.html` is the headless scene; the capture page
shoots the four states before and after the fix.

## The captures

Headless Chrome (`scripts/capture/composer-plus-place.mjs`, folder
`docs/screenshots/composer-plus-place`), pulsatrix skin.

| Before (#8289) | After |
| --- | --- |
| ![Before, + on the left, 390px](../screenshots/composer-plus-place/before-left-390.png) | ![After, + on the left, 390px](../screenshots/composer-plus-place/after-left-390.png) |
| ![Before, + on the right, 480px](../screenshots/composer-plus-place/before-right-480.png) | ![After, + on the right, 480px](../screenshots/composer-plus-place/after-right-480.png) |
| ![Before, + on the right, French 560px](../screenshots/composer-plus-place/before-right-fr-560.png) | ![After, + on the right, French 560px](../screenshots/composer-plus-place/after-right-fr-560.png) |
| ![Before, side panel open, 1280px](../screenshots/composer-plus-place/before-right-panel-1280.png) | ![After, side panel open, 1280px](../screenshots/composer-plus-place/after-right-panel-1280.png) |

The script prints how far the menu's box runs past the window's and the shell's
right edge: 0 after the fix.

## Checks

```sh
node scripts/capture/composer-plus-place.mjs --prefix after
```