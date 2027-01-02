import { useEffect, useRef, useState } from "react";

import {
  MAX_ROOM_TURN_TIMEOUT_MINUTES,
  MIN_ROOM_TURN_TIMEOUT_MINUTES,
  parseRoomTurnTimeoutMinutes,
} from "@/lib/room-turn-timeout";
import { DEFAULT_ROOM_AUTOMATIC_REPLIES } from "../../shared/room-reply-limit";
import { api, type ConfigStatus } from "@/state/store";
import { useStoreFields, useStoreDispatch } from "@/state/store-selector";
import { t } from "@/lib/i18n";
import { DescribedRow, UnitField } from "./SettingsPrimitives";

export function RoomTurnTimeoutSettings({ replies = false }: { replies?: boolean }) {
  const key = replies ? "automaticReplies" : "turnTimeoutMinutes";
  const row = replies ? "organization.roomReplies" : "organization.roomTurns";
  const id = replies ? "room-automatic-replies" : "room-turn-timeout";
  const label = t(replies ? "settings.roomReplies.title" : "settings.roomTurns.title");
  const state = useStoreFields("config");
  const dispatch = useStoreDispatch();
  const confirmed = state.config?.rooms?.[key] ?? (replies ? DEFAULT_ROOM_AUTOMATIC_REPLIES : 5);
  const [value, setValue] = useState(String(confirmed));
  const [dirty, setDirty] = useState(false);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const saveInFlight = useRef(false);

  useEffect(() => {
    if (!dirty) setValue(String(confirmed));
  }, [confirmed, dirty]);

  const save = async () => {
    if (!dirty || saveInFlight.current) return;
    const parsed = parseRoomTurnTimeoutMinutes(value);
    const amount = replies ? Number(value) : parsed.ok ? parsed.minutes : NaN;
    if (!Number.isSafeInteger(amount) || amount < 1) {
      setError(t(replies ? "settings.roomReplies.range" : "settings.roomTurns.range"));
      return;
    }
    saveInFlight.current = true;
    setSaving(true);
    try {
      const config: ConfigStatus = await api("/api/config", {
        method: "PUT",
        body: JSON.stringify({ rooms: { [key]: amount } }),
      });
      if (config.rooms?.[key] !== amount) throw new Error(t(replies ? "settings.roomReplies.error" : "settings.roomTurns.error"));
      dispatch({ type: "configStatus", config });
      setValue(String(amount));
      setDirty(false);
      setError("");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t(replies ? "settings.roomReplies.error" : "settings.roomTurns.error"));
    } finally {
      saveInFlight.current = false;
      setSaving(false);
    }
  };

  // 0.5.6: one Grok-style row, label and a short grey line at the
  // left, the minutes at the right; the range shows only when refused.
  return (
    <div data-settings-card={row}>
      <DescribedRow
        label={label}
        rowId={row}
        description={error
          ? <span id={id + "-error"} role="alert" className="text-danger">{error}</span>
          : t(replies ? "settings.roomReplies.subtitle" : "settings.roomTurns.subtitle")}
      >
        <UnitField
          id={id}
          value={value}
          unit={t(replies ? "settings.roomReplies.unit" : "settings.roomTurns.minutes")}
          label={label}
          min={MIN_ROOM_TURN_TIMEOUT_MINUTES}
          max={replies ? Number.MAX_SAFE_INTEGER : MAX_ROOM_TURN_TIMEOUT_MINUTES}
          disabled={saving}
          invalid={Boolean(error)}
          describedBy={error ? id + "-error" : undefined}
          onChange={(next) => {
            setValue(next);
            setDirty(true);
            setError("");
          }}
          onCommit={() => void save()}
        />
      </DescribedRow>
    </div>
  );
}
