/** The windows a key chord must not interrupt: Settings, a dialog, an alert. */
export const MODAL = "dialog[open], [role=dialog], [role=alertdialog], [aria-modal=true]";

/** The panels that stand beside the page (the bot, person and group panels, the
 * Dots layout's card) and the pages pushed inside them. They are marked up as
 * dialogs, but are no window over the page. */
export const SIDE_PANEL = [".app-docked-panel", "[data-dots-profile-card]"]
  .flatMap((panel) => [panel, `${panel} [data-panel-page]`, `${panel} [data-bot-task-detail]`])
  .join(", ");

/** A window over the conversation; the bot panel and the profile card stand beside it. */
export const windowOver = () => Array.from(document.querySelectorAll(MODAL)).some((element) => !element.matches(SIDE_PANEL));
