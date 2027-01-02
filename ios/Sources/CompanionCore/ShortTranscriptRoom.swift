import CoreGraphics

/// A phone conversation shorter than the screen.
///
/// A lazy stack shorter than its room is held at the bottom by the scroll
/// view, which counts the free room above it twice the next time the screen
/// is drawn. The rows then sit under the message bar. Laying the thread out
/// at least as tall as that room, with its rows at the foot, stops the jump.
public enum PhoneLayout: String, Sendable, CaseIterable {
    /// Sagax, Claude and Dots, and any look that is not named below.
    case ordinary
    /// The reference layout.
    case reference
    case duet
}

public enum ShortTranscriptRoom {
    /// Every phone layout. The jump was first held in the reference layout
    /// and in Duet, then seen the same way in the ordinary layout (#10908).
    public static let layoutsThatPin: Set<PhoneLayout> = Set(PhoneLayout.allCases)

    /// True when this conversation should be at least as tall as its room.
    /// A desktop column keeps the scroll view's own alignment.
    public static func pinsToFoot(layout: PhoneLayout, onPhone: Bool, viewportHeight: CGFloat) -> Bool {
        onPhone && viewportHeight > 0 && layoutsThatPin.contains(layout)
    }

    /// The room under the header: the scroll view's height, less the header,
    /// a confidential band and whatever else the top keeps.
    public static func height(viewport: CGFloat, header: CGFloat, confidentialBand: CGFloat, underHeader: CGFloat) -> CGFloat {
        max(0, viewport - header - confidentialBand - underHeader)
    }
}
