// The watch's chosen bot (#5648, M-20261128-254): one kept selection so Talk,
// Listen and History all speak to the same bot. Pure resolve rules; the
// watch view stores the id under `storageKey` (AppStorage / UserDefaults).
import Foundation

public enum WatchChosenBot {
    /// UserDefaults / AppStorage key for the chosen bot id on the watch.
    public static let storageKey = "watch.chosenBotId"

    /// The row for the kept id among the current roster, or nil when nothing
    /// is stored or the bot left the person's list.
    public static func resolve(storedId: String?, rows: [WatchBotRow]) -> WatchBotRow? {
        guard let storedId, !storedId.isEmpty else { return nil }
        return rows.first { $0.id == storedId }
    }

    /// The id to keep after a roster refresh. Nil clears the picker so the
    /// person chooses again when the stored bot is gone.
    public static func retainedId(storedId: String?, rows: [WatchBotRow]) -> String? {
        resolve(storedId: storedId, rows: rows)?.id
    }
}
