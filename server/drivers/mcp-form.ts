import {
  LEFT_EMPTY, pickedOptionLabels, questionAnswersById, repeatsQuestionText, type AskQuestion, type ProtocolAskQuestion,
} from "../../shared/ask-question.ts";

type Field = {
  title?: string;
  description?: string;
  type?: string;
  enum?: string[];
  enumNames?: string[];
  oneOf?: { const: string; title?: string }[];
  anyOf?: { const: string; title?: string }[];
  items?: Field;
};

function control(field: Field): Pick<AskQuestion, "kind" | "options" | "multiSelect"> {
  if (field.type === "boolean") {
    return { kind: "yes_no", options: [{ id: "yes", label: "Yes" }, { id: "no", label: "No" }] };
  }
  if (field.type === "number" || field.type === "integer") return { kind: "number", options: [] };
  const multi = field.type === "array";
  const choices = multi ? field.items : field;
  const variants = choices?.oneOf ?? choices?.anyOf;
  const options = Array.isArray(variants)
    ? variants.map(({ const: id, title }) => ({ id, label: title || id }))
    : Array.isArray(choices?.enum)
      ? choices.enum.map((id, index) => ({ id, label: choices.enumNames?.[index] || id }))
      : [];
  if (multi) return { kind: "multi", multiSelect: true, options };
  return { kind: options.length ? "choice" : "text", options };
}

/** Keep wire names separate from the question text used to match the card's answers. */
export function mcpForm(schema?: { properties?: Record<string, Field>; required?: string[] }): ProtocolAskQuestion[] | null {
  const properties = schema?.properties ?? {};
  const fields = Object.entries(properties);
  const required = new Set(Array.isArray(schema?.required) ? schema.required : []);
  if (!fields.length || [...required].some(id => !Object.hasOwn(properties, id))) return null;
  if (fields.some(([, field]) => !field || typeof field !== "object")) return null;
  const rows = fields.map(([id, field]): ProtocolAskQuestion => ({
    id,
    question: {
      question: (typeof field.title === "string" && field.title.trim()) || (typeof field.description === "string" && field.description.trim()) || id,
      ...control(field),
      ...(!required.has(id) ? { optional: true } : {}),
    },
  }));
  if (repeatsQuestionText(rows)) {
    for (const row of rows) row.question.question = row.id;
  }
  return rows;
}

/**
 * What goes back to the server that asked. `message` is the person's own reply to the card and nothing else:
 * callers pass undefined for a refusal, a mode's pick, a timeout or a note of Sagax's (`personFormAnswer`).
 * An accepted form holds only fields the person filled in; anything else is a decline, never an accept.
 */
export function mcpFormReply(rows: ProtocolAskQuestion[], message?: string) {
  const decline = { action: "decline" };
  if (!message?.trim()) return decline;
  const answers = questionAnswersById(message, rows);
  // A reply that names no field of this form is not a filled-in form, even when every field is optional.
  if (!Object.keys(answers).length) return decline;
  const content: Record<string, unknown> = Object.create(null);
  for (const { id, question } of rows) {
    const value = answers[id];
    if (!value || value === LEFT_EMPTY) {
      if (question.optional) continue;
      return decline;
    }
    if (question.kind === "number") {
      if (!Number.isFinite(Number(value))) return decline;
      content[id] = Number(value);
    } else if (question.kind === "yes_no") {
      if (!/^(yes|no|true|false)$/i.test(value)) return decline;
      content[id] = /^(yes|true)$/i.test(value);
    } else if (question.kind === "multi") {
      // Form rows submit option ids, joined with the same delimiter as labels.
      const options = question.options.map(option => ({ label: option.id ?? option.label }));
      const { labels, other } = pickedOptionLabels(value, { ...question, options });
      content[id] = other ? [...labels, other] : labels;
    } else {
      // Flat clients submit the displayed choice instead of its id.
      const option = question.options.find(item => item.id === value) ?? question.options.find(item => item.label === value);
      content[id] = option?.id ?? value;
    }
  }
  return { action: "accept", content };
}

/** The reply a form may read: the person's own answer, given on the card. Never a refusal, a rule, a timeout or a note. */
export function personFormAnswer(behavior: "allow" | "deny" | "answer", source: string, byPerson: boolean | undefined, message?: string): string | undefined {
  return behavior === "answer" && source === "user" && byPerson === true ? message : undefined;
}
