import Foundation

/// Only sound edges wake a resting screen. Keep the display floor at the
/// wave's existing colour threshold after its ninefold gain.
public enum CallMotion: Equatable, Sendable {
    case rest, drain, live

    public func drawsWave(hasHistory: Bool) -> Bool {
        self == .live || (self == .drain && hasHistory)
    }

    /// A face and its ring follow the turn, not each gap between two words.
    public func movesFace(_ phase: CallPhase) -> Bool {
        self == .live || (self == .drain && [.hearing, .thinking, .speaking, .interrupted].contains(phase))
    }

    public static func audible(mic: Float, bot: Float) -> Bool {
        max(mic, bot) * 9 > 0.05
    }

    public static func mode(_ state: CallState, sound: Bool, visible: Bool = true,
                            running: Bool = true) -> Self {
        guard visible, running,
              state.phase != .connecting, state.phase != .held, state.phase != .ended else { return .rest }
        return sound ? .live : .drain
    }
}

/// The levels of the last columns, newest on the right.
public final class WaveHistory {
    public init() {}

    public func reset() {
        clock = nil
        mic = []
        bot = []
    }

    public private(set) var mic: [Float] = []
    public private(set) var bot: [Float] = []

    /// One column per 1/30 s of clock time, whatever the frame rate.
    public static let step: TimeInterval = 1.0 / 30
    private var clock: TimeInterval?

    /// Add the columns that `time` has moved past since the last call, all
    /// at the current levels; none when it has not moved a whole column.
    public func advance(to time: TimeInterval, mic level: Float, bot output: Float, columns: Int) {
        guard let last = clock else {
            clock = time
            push(mic: level, bot: output, columns: columns)
            return
        }
        let steps = Int((time - last) / Self.step)
        if steps <= 0 {
            // a new width still resets the columns at once
            if mic.count != columns { push(mic: level, bot: output, columns: columns) }
            return
        }
        // after a pause, at most one screen of new columns
        for _ in 0..<min(steps, columns) { push(mic: level, bot: output, columns: columns) }
        clock = last + Double(steps) * Self.step
    }

    private func push(mic level: Float, bot output: Float, columns: Int) {
        if mic.count != columns {
            mic = Array(repeating: 0, count: columns)
            bot = Array(repeating: 0, count: columns)
        }
        mic.removeFirst()
        bot.removeFirst()
        mic.append(min(1, level * 9))
        bot.append(min(1, output * 9))
    }
}
