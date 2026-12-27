import Foundation

/// What the remote viewer does as its scene comes and goes.
///
/// A system alert (the paste question), Control Center or a banner makes the
/// scene inactive for a moment: control and queued text stay. Only the
/// background gives control back.
///
/// A phone locked for longer than the reconnection window comes back to a
/// stream that gave up, or is about to: the return opens a new one, which
/// watches only. A session the other side ended is not asked for again.
public struct RemoteViewerLifecycle: Equatable, Sendable {
    public enum Scene: Sendable { case active, inactive, background }
    public enum Step: Equatable, Sendable {
        case none
        /// Lift a held mouse button, after what is already queued.
        case liftInputs
        /// Give control back; the server lifts every key and button.
        case releaseControl
        /// Open the stream again, watching only.
        case reconnect
    }

    private enum Stream { case none, connecting, live, lost }
    private var stream = Stream.none
    private var away = false
    /// Back from the background while a reconnection was still under way.
    private var returned = false

    public init() {}

    /// The viewer opened its stream.
    public mutating func started() {
        stream = .connecting
        returned = false
    }

    /// A picture arrived.
    public mutating func pictured() {
        stream = .live
        returned = false
    }

    /// The connection dropped; the viewer is trying to get it back.
    public mutating func dropped() { stream = .connecting }

    /// The viewer closed, or the other side ended the session.
    public mutating func stopped() {
        stream = .none
        returned = false
    }

    /// The reconnection gave up. True when the person came back during it:
    /// its window was spent asleep, so a new one starts at once.
    public mutating func gaveUp() -> Bool {
        stream = .lost
        return returned && !away
    }

    public mutating func scene(_ next: Scene) -> Step {
        switch next {
        case .active:
            guard away else { return .none }
            away = false
            if stream == .lost { return .reconnect }
            returned = stream == .connecting
            return .none
        case .inactive:
            return .liftInputs
        case .background:
            away = true
            return .releaseControl
        }
    }
}
