/** The windows a key chord must not interrupt: Settings, a dialog, an alert. */
export const MODAL = "dialog[open], [role=dialog], [role=alertdialog], [aria-modal=true]";

/** The panels that stand beside the page (the bot, person and group panels, the
 * Dots layout's card) and the pages pushed inside them. They are marked up as
 * dialogs, but are no window over the page. */
export const SIDE_PANEL = [".app-docked-panel", "[data-dots-profile-card]"]
  .flatMap((panel) => [panel, `${panel} [data-panel-page]`, `${panel} [data-bot-task-detail]`])
  .join(", ");

/** What opens over the page without being a window: a menu, a list of choices,
 * a popover, the "To:" picker of a new chat. A tooltip or a mark that lets the
 * pointer through holds no keyboard. */
const OPEN_LAYER = "[role=menu], [role=listbox]:not([hidden]), [data-compose-to], :is([data-anchored-menu], [data-anchored-popover], .popover-surface):not([role=tooltip], .app-tip, .pointer-events-none)";

const TEXT_FIELD = "input, textarea, select, [role=textbox], [contenteditable]:not([contenteditable=false])";

/** Alt+Left and Alt+Right move a caret by a word: they are the person's while
 * the key goes to a field, empty or not, and while anything is open over the page. */
export const sidewaysChordHeld = (target: EventTarget | null): boolean =>
  (target instanceof Element && target.closest(TEXT_FIELD) !== null) || layerOver();

/** A window over the conversation; the bot panel and the profile card stand beside it. */
export const windowOver = () => Array.from(document.querySelectorAll(MODAL)).some((element) => !element.matches(SIDE_PANEL));

/** A window, a menu, a list of choices or a popover is open over the page. */
export const layerOver = () => windowOver() || document.querySelector(OPEN_LAYER) !== null;
