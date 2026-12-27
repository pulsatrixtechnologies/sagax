/** `group` heads a run of options in the open list (a native <optgroup>):
 * a grey line the arrows skip. `disabled` keeps a choice listed but not
 * choosable (an engine that is not ready, a saved value that is gone).
 * `hint`: one grey line under the option, in the open list only ("Runs
 * with" names the tool there, #4329). */
export type PillOption<T extends string> = {
  value: T; label: string; group?: string; disabled?: boolean; hint?: string;
  /** A colour dot before the label (a memory team) and a count after it. */
  color?: string; count?: number;
  /** Listed only while a search is typed (an empty team stays findable). */
  quiet?: boolean;
  /** What the closed control reads while this option is chosen (a short name for a long list entry). */
  triggerLabel?: string;
  /** Said after the value on the closed control, never cut with it (a voice's language). */
  triggerSuffix?: string;
};
