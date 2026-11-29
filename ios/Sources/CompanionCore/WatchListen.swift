// Watch Listen mode (#5650, D-20261128-032): UI copy and the start/stop
// haptic names shared by the hub, chat entry and Listen screen. The
// listening session purpose stays MeetingRecording.purpose ("meeting");
// notes after stop use that same pipeline (#5130). History is #5651.
import Foundation
import SwiftUI

public enum WatchListen {
    /// Catalog keys for the titles and buttons of the mode
    /// (`WatchApp/Localizable.xcstrings`). They are `LocalizedStringKey`, not
    /// plain `String`: SwiftUI only looks a word up in the catalog when it
    /// arrives as a key, so a `String` draws English words in French
    /// (review of #5670). Every key here carries its French words.
    public enum Copy {
        /// Navigation title and the hub / chat entry when idle. French: Écoute.
        public static let title: LocalizedStringKey = "Listen"
        /// Start button on the Listen screen. French: Écoute.
        public static let start: LocalizedStringKey = "Listen"
        /// Stop button while recording. French: Arrêter.
        public static let stop: LocalizedStringKey = "Stop"
        /// Red pill while the watch is recording. French: Écoute.
        public static let listening: LocalizedStringKey = "Listening"
    }

    /// WKInterfaceDevice haptic name at start (`.start`).
    public static let startHaptic = "start"
    /// WKInterfaceDevice haptic name at stop (`.stop`).
    public static let stopHaptic = "stop"

    /// Elapsed seconds for the pill clock; never negative when startedAt is set.
    public static func elapsedSeconds(startedAt: Date?, now: Date) -> Double {
        guard let startedAt else { return 0 }
        return max(0, now.timeIntervalSince(startedAt))
    }
}
