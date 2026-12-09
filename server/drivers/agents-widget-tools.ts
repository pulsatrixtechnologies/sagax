// The chat-widget tools of the agents catalog (check_widget: the ```widget
// self-check of server/widgets/widget-check.ts; show_widget, update_widget)
// (docs/superpowers/specs/2026-10-13-chat-widgets-design.md), spread into
// TOOL_DEFINITIONS in agents-catalog.ts. Definitions only, like that file;
// agents-call-cards.ts carries a call out and server/widgets/chat-widgets.ts stores
// the result. Every word here is sent to the model on every turn and pinned
// by agents-catalog-wire.test.ts.
const SUGGESTIONS_DESCRIPTION =
  "For relevant follow-up choices in a reply, use {type:\"Card\",presentation:\"suggestions\",chips:[{label,icon}],cards:[{label,icon,description}]}. Give three chips and two cards, with distinct labels that read as requests. Icons use widget names like search, mail, chart and calendar.";

// A room refuses every widget but these two (chat-widgets.ts ROOM_REFUSAL);
// the shape is all the model must be told, the server builds the card. The
// room description carries it, and the direct text names the rule in short:
// the widest profile is a room, so it pays for the rule either way (#7008).
const ROOM_RULE =
  " In rooms: suggestions as text, or a saved routine {type:\"Card\",presentation:\"routine_schedule\",routineId}.";

export const ROOM_WIDGET_DESCRIPTIONS = new Map([
  ["show_widget", `Show follow-up choices as text in the room. ${SUGGESTIONS_DESCRIPTION} The person can reply with a choice.${ROOM_RULE}`],
  ["update_widget", "Revise the suggestions or routine schedule in place, using the widget_id from show_widget."],
]);

export const WIDGET_TOOL_DEFINITIONS = [
  {
    name: "check_widget",
    description:
      "Check a ```widget before you show it: pass the exact HTML of the fence. It is drawn as the chat draws it (desktop and phone width, light and dark) and you get its defects back with a small screenshot: JavaScript errors, overflow, overlapping or crushed text, hidden or too small controls, low contrast, horizontal scroll. Read the report, fix every defect and check again until it passes (3 checks per turn), then show the HTML that passed. Never show an unchecked ```widget.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        html: { type: "string", description: "The widget's HTML, CSS and JavaScript, exactly as it goes in the ```widget fence." },
      },
      required: ["html"],
    },
  },
  {
    name: "show_widget",
    description:
      `Show an interactive widget in this chat. Use it yourself, unasked, to collect a date, time, duration or choice. Use for forms, confirmations and live status. Put data in prose or a list, a table only as the output style rule allows. ${SUGGESTIONS_DESCRIPTION} On a suggestion, a tap sends the label immediately. Root: {type:"Card"|"ListView",title?,caption?,children,confirm?:{label,action},cancel?:{label,action}}. Nodes: Row, Col, Box, Spacer, Divider, Text, Title, Caption, Markdown, Badge{label,color}, Icon{name}, Image{src}, Progress{value,max?}, Chart{data,series:[{type,dataKey}],xAxis}, Button{label,onClickAction}, Form{onSubmitAction,children}. Fields with name and label: Select|RadioGroup{options:[{label,value}]}, DatePicker{min?,max?} (YYYY-MM-DD), TimePicker{min?,max?,step?} (HH:MM, 24-hour), DayPicker ("mon,wed,fri"), Checkbox, Input, Textarea. Carousel: 3-4 Product{title,src,price,currency,store,rating?,badges?,inStock?,url?,buyLabel?}. Buy now sends a message; open the page and call request_purchase. ListView: name and ListViewItem{value,children} so confirm sends the pick. Action: {type,payload?}. Device actions open directly: open_url {url}, open_page {page:"routines"|"approvals"|"team_map"|"achievements"|"code"|"remote_sessions"}, open_routine {routineId}, open_run {runId}. Plain labels, no emoji. End the turn after asking; ordinary presses send a message. Keep it small (one confirm, one cancel, at most 8 rows). No passwords. Code proposal in direct chat: {type:"Card",presentation:"code_change",path,before,after,caption?}. Use a project-relative path and a unique exact before passage with its after replacement. End the turn without editing; only Apply writes. In rooms: text only, or a saved routine.`,
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        widget: { type: "object", additionalProperties: true, description: "The widget tree." },
        fallback_text: { type: "string", description: "Optional plain-text version for clients that cannot draw widgets. Written for you when omitted." },
      },
      required: ["widget"],
    },
  },
  {
    name: "update_widget",
    description:
      "Replace a widget you showed earlier in this chat, in place: a progress bar moving, a status changing. `widget_id` is the id show_widget returned. A widget the person already answered cannot be updated; show a new one.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        widget_id: { type: "string" },
        widget: { type: "object", additionalProperties: true },
      },
      required: ["widget_id", "widget"],
    },
  },
];
