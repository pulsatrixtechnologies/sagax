# Customize: Deny on desktop notifications (#10573)

Drawn by `scripts/capture/banner-deny-customize.mjs` with the real Customize panel and synthetic data. The row
"Deny from the notification" shows or hides the Deny button of an approval's desktop notification.

`shown-*` is the default, `hidden-*` the row set to Hidden: light and dark, English and French, 390 and 1440 wide.
The message bar behind the panel is the gallery's fixed-width sample; at 390 it runs past the edge.

`web-*` is the same panel in a browser, which has no notification button to act on: the row is not listed (#11263).
