# What changed in Settings?

Open General > More appearance. The dot beside General leads to the new controls. The screenshot set uses the same French page in both appearances. [Compare the captures](../../screenshots/new-badge/README.md).

| Option | What people see | Tradeoff |
| --- | --- | --- |
| A (implemented) | A solid blue **New** badge beside the label | Visible on touch screens and readable without distinguishing colors. |
| B | A blue dot reveals **New** on hover or keyboard focus | Saves space, but the meaning is less obvious on touch screens. |
| C | A plus a **Mark all as seen** link in the header | Lets people clear everything in one step, including controls they have yet to visit. |

The owner chooses before merge, followed by UX review. B and C are gallery previews only.

## Behavior in A

An edit or one continuous second in view counts. Leaving the page clears the badges that qualified. A folded or offscreen control stays new. A skin-specific control contributes to navigation only while available. The installed release and the preceding release in the bundled notes qualify.

Like routine grouping, the seen list uses local storage keyed by the viewer's principal ID (local owner on a solo installation). It survives a restart without marking anything read on another device or for another account.

## Reproduce

Run `node scripts/capture/new-badge.mjs` with Chrome installed. The script starts its own gallery and closes it after capture. To explore interactively, use `src/gallery/new-badge.html?variant=A&skin=reference-dark&lang=fr` in the gallery. Replace A with B or C.
