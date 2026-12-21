// The adapter returns a synchronous snapshot with a stable field ID, or null.
// It must insert into that ID only. Forward focus loss to cancel even if the
// original field regains focus before speech recognition finishes.
export function startDictation({ focusedField, insert }) {
  const field = focusedField();
  const target = field?.protected === false ? field.id : null;
  let active = target != null;

  return {
    cancel() {
      active = false;
    },
    receive({ partial, text }) {
      if (!active || partial !== false || typeof text !== "string") return;
      active = false;
      if (!text.trim()) return;
      const current = focusedField();
      if (current?.id === target && current.protected === false) {
        return insert(target, text);
      }
    },
  };
}
