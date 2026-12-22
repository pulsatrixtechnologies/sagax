# The earned banner over an open Settings window (#10013)

Headless captures (real Chrome, gallery `src/gallery/achievement-earned.html`
with `&back=settings`, English, at 1440 x 900 and 390 x 844, DPR 2), the
earned banner shown over an open Settings window in dark (`pulsatrix`) and
light (`daylight`).

`before-*` is what the banner did before the change: at three quarters of the
window it landed on the Settings page, on top of its rows and buttons.

`after-*` is the change: over an open Settings window the banner lifts into
the backdrop above the window, clear of every control; over a conversation it
keeps its three-quarters place, unchanged.

The capture script is `scripts/capture/achievement-settings.mjs`. It logs the
banner's box against the window's top edge for each shot, so the pair is
self-evident: before the banner's bottom is inside the window, after it is
above it.