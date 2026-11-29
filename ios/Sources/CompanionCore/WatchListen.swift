// Watch Listen mode (#5650, D-20261128-032): UI copy and the start/stop
// haptic names shared by the hub, chat entry and Listen screen. The
// listening session purpose stays MeetingRecording.purpose ("meeting");
// notes after stop use that same pipeline (#5130). History is #5651.
import Foundation

public enum WatchListen {
    /// English source strings for titles and buttons (Localizable.xcstrings).
    public enum Copy {
        /// Navigation title and the hub / chat entry when idle.
        public static let title = "Listen"
        /// Start button on the Listen screen.
        public static let start = "Listen"
        /// Stop button while recording.
        public static let stop = "Stop"
        /// Red pill while the watch is recording.
        public static let listening = "Listening"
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
