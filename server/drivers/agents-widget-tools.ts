// The chat-widget tools of the agents catalog (check_widget: the ```widget
// self-check of server/widgets/widget-check.ts; show_widget, update_widget)
// (docs/superpowers/specs/2026-10-13-chat-widgets-design.md), spread into
// TOOL_DEFINITIONS in agents-catalog.ts. Definitions only, like that file;
// agents-call-cards.ts carries a call out and server/widgets/chat-widgets.ts stores
// the result. Every word here is sent to the model on every turn and pinned
// by agents-catalog-wire.test.ts.
import { otherPresentationNames, WIDGET_PRESENTATION_HELP_ID } from "../../shared/widget-presentations.ts";

const SUGGESTIONS_DESCRIPTION =
  "When requested, offer choices: {type:\"Card\",presentation:\"suggestions\",chips:[{label,icon}],cards:[{label,icon,description}]}, 3 chips and 2 cards, labels phrased as requests, icons like search, mail, chart, calendar.";

// A room refuses every widget but these two (chat-widgets.ts ROOM_REFUSAL);
// the shape is all the model must be told, the server builds the card. The
// room description carries it, and the direct text names the rule in short:
// the widest profile is a room, so it pays for the rule either way (#7008).
const ROOM_RULE =
  " In rooms: suggestions as text, or a saved routine {type:\"Card\",presentation:\"routine_schedule\",routineId}.";

export const ROOM_WIDGET_DESCRIPTIONS = new Map([
  ["show_widget", `Show requested choices as text in the room. ${SUGGESTIONS_DESCRIPTION} The person can reply with a choice.${ROOM_RULE}`],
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
      `Show an interactive widget in this chat. Use it yourself, unasked, for forms, confirmations, live status and date, time, duration or choice inputs. Data in prose or lists, a table only as the output style rule allows. ${SUGGESTIONS_DESCRIPTION} On suggestions, a tap sends the label immediately. For a comparison the person wants to pin on their home screen, propose a ListView with up to two ListViewItem rows, each with two Text children (label then value). Use a caption for an empty list. Root: {type:"Card"|"ListView",title?,caption?,children,confirm?:{label,action},cancel?:{label,action}}. Nodes: Row, Col, Box, Spacer, Divider, Text, Title, Caption, Markdown, Badge{label,color}, Icon{name}, Image{src}, Progress{value,max?}, Chart{data,series:[{type,dataKey}],xAxis}, Button{label,onClickAction}, Form{onSubmitAction,children}. Fields (name, label): Select|RadioGroup{options:[{label,value}]}, DatePicker{min?,max?} (YYYY-MM-DD), TimePicker{min?,max?,step?} (HH:MM, 24-hour), DayPicker ("mon,wed,fri"), Checkbox, Input, Textarea. Carousel: 3-4 Product{title,src,price,currency,store,rating?,badges?,inStock?,url?,buyLabel?}. On a Buy now message, open the page and call request_purchase. ListView: name + ListViewItem{value,children} to send the pick on confirm. Action: {type,payload?}. Direct device actions: open_url {url}, open_page {page:"routines"|"approvals"|"team_map"|"achievements"|"code"|"remote_sessions"}, open_routine {routineId}, open_run {runId}. Plain labels, no emoji. End after asking. Ordinary presses send messages. Limit to one confirm, one cancel and 8 rows. No passwords. Other Card presentations: ${otherPresentationNames()}. Read one's shape with sagax_help "prompt:${WIDGET_PRESENTATION_HELP_ID}" before its first use. In rooms: text only, or a saved routine.`,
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
