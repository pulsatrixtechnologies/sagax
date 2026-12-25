# Search preview: leading ellipsis (#10060)

The Grok Bot layout cuts a message preview before the matched word, on a
right-to-left line so the cut falls at the start. Chromium put the browser
ellipsis flush with the first visible letter. WebKit left a gap: it carried the
preview's last space, held in the start side's bidi isolate, out to the cut
edge. The isolated side also made a painted-mark workaround show a sliver of a
cut letter in both engines.

The start side is no longer isolated for plain latin text; a left-to-right mark
pins its last space beside the last letter. Text with RTL letters keeps the
isolate. Headless captures of the preview row, light and dark, at 390 and 1440.

- `before-*`: the browser ellipsis with the isolate. Chrome clean, WebKit gapped.
- `after-*`: Chrome unchanged, WebKit flush.
- `zoom-*`: the same rows cropped to 520 x 120 around the start of the line,
  at 2x, to judge the ellipsis and the first letter.

Files, by engine, theme and width:

- Chrome light 390: before-chrome-light-390.png, after-chrome-light-390.png, zoom-before-chrome-light-390.png, zoom-after-chrome-light-390.png
- Chrome dark 390: before-chrome-dark-390.png, after-chrome-dark-390.png, zoom-before-chrome-dark-390.png, zoom-after-chrome-dark-390.png
- Chrome light 1440: before-chrome-light-1440.png, after-chrome-light-1440.png, zoom-before-chrome-light-1440.png, zoom-after-chrome-light-1440.png
- Chrome dark 1440: before-chrome-dark-1440.png, after-chrome-dark-1440.png, zoom-before-chrome-dark-1440.png, zoom-after-chrome-dark-1440.png
- WebKit light 390: before-webkit-light-390.png, after-webkit-light-390.png, zoom-before-webkit-light-390.png, zoom-after-webkit-light-390.png
- WebKit dark 390: before-webkit-dark-390.png, after-webkit-dark-390.png, zoom-before-webkit-dark-390.png, zoom-after-webkit-dark-390.png
- WebKit light 1440: before-webkit-light-1440.png, after-webkit-light-1440.png, zoom-before-webkit-light-1440.png, zoom-after-webkit-light-1440.png
- WebKit dark 1440: before-webkit-dark-1440.png, after-webkit-dark-1440.png, zoom-before-webkit-dark-1440.png, zoom-after-webkit-dark-1440.png
