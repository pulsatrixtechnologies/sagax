import Foundation

/// What the remote viewer does as its scene comes and goes.
///
/// A system alert (the paste question), Control Center or a banner makes the
/// scene inactive for a moment: control and queued text stay. Only the
/// background gives control back.
public struct RemoteViewerLifecycle: Equatable, Sendable {
    public enum Scene: Sendable { case active, inactive, background }
    public enum Step: Equatable, Sendable {
        case none
        /// Lift a held mouse button, after what is already queued.
        case liftInputs
        /// Give control back; the server lifts every key and button.
        case releaseControl
    }

    public init() {}

    public mutating func scene(_ next: Scene) -> Step {
        switch next {
        case .active: .none
        case .inactive: .liftInputs
        case .background: .releaseControl
        }
    }
}
