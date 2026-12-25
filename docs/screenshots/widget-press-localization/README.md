# Chat widget numbers in the app language

The two visible halves of #10170, before (origin/main) and after, on the
widget gallery in French, light, at 1440 and 390 px:

- Shopping card: the rating and the review count were written with an English
  decimal point beside the localized price ("4.6" vs "4,6").
- Build status: the progress percentage was written "62%" beside localized
  numbers, now "62 %".

The other half of the fix has no pixels: the message a press sends in the
person's name ("Buy now: ..." / "Book Mon, Nov 9, 3:30 PM" / ": yes" /
"Weekends") now follows the person's language, covered by the tests in
`shared/widget.test.ts` and `server/widgets/chat-widgets.test.ts`.

Images: `shopping-fr-light-1440-before.png`, `shopping-fr-light-1440-after.png`,
`shopping-fr-light-390-before.png`, `shopping-fr-light-390-after.png`,
`buildStatus-fr-light-1440-before.png`, `buildStatus-fr-light-1440-after.png`,
`buildStatus-fr-light-390-before.png`, `buildStatus-fr-light-390-after.png`.