import CoreGraphics

/// The message field's inset inside its capsule.
public enum ComposerFieldInset {
    /// The gap a bare field keeps from the capsule's rounded edge.
    public static let bareLeading: CGFloat = 16

    /// A button before the field already keeps the words off the edge, so
    /// the field keeps only its own base inset. With no button, the field
    /// keeps at least `bareLeading`, or the words sit on the rounded edge.
    public static func leading(base: CGFloat, buttonsBeforeField: Int) -> CGFloat {
        guard buttonsBeforeField > 0 else { return max(base, bareLeading) }
        return base
    }
}
