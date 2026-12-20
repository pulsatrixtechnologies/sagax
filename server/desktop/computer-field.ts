export const COMPUTER_FIELD = {
  type: "string",
  description: "The person's computer, by the name they gave it. Omit this to use the computer this turn already works on.",
} as const;

export function withComputer(inputSchema: Record<string, unknown>) {
  return { ...inputSchema, properties: { ...inputSchema.properties as object, computer: COMPUTER_FIELD } };
}
