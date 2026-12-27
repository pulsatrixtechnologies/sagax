// The ground over the conversation at the top of Duet (#9616): the thread is
// gone behind the clock and the header's controls, and comes back under them
// [D-20261222-032]. The measures live here so a test holds them.
import CoreGraphics

public enum DuetHeaderGround {
    /// The thread comes back within these points under the header's room.
    public static let tail: CGFloat = 22

    /// How much of the ground is left along the tail, from the header's lower
    /// edge (0) to the tail's end (1). Most of it goes in the first points:
    /// a row at rest under the header, 12 points lower, keeps a light wash.
    public static let wash: [(place: CGFloat, ground: Double)] = [(0, 1), (0.23, 0.7), (0.5, 0.3), (0.77, 0.08), (1, 0)]

    /// The gradient's stops over `top + header + tail` points, from the
    /// screen's top edge: whole down to the header's lower edge, then the wash.
    public static func stops(top: CGFloat, header: CGFloat) -> [(location: CGFloat, ground: Double)] {
        let height = top + header + tail
        guard height > 0 else { return [(location: 0, ground: 1), (location: 1, ground: 0)] }
        let solid = (top + header) / height
        var stops: [(location: CGFloat, ground: Double)] = [(location: 0, ground: 1)]
        for step in wash {
            stops.append((location: solid + (1 - solid) * step.place, ground: step.ground))
        }
        return stops
    }

    /// How much of the ground stands `y` points under the safe area's top,
    /// 1 (nothing of the thread shows) to 0, read from the same stops.
    public static func ground(at y: CGFloat, header: CGFloat) -> Double {
        let place = (y - header) / tail
        guard place > 0 else { return 1 }
        guard place < 1 else { return 0 }
        for (lower, upper) in zip(wash, wash.dropFirst()) where place <= upper.place {
            let share = Double((place - lower.place) / (upper.place - lower.place))
            return lower.ground + (upper.ground - lower.ground) * share
        }
        return 0
    }
}
