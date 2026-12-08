import CoreGraphics

/// Where the iPad mode menu opens (#6163). It used to sit at a fixed top
/// leading point, over the sidebar, whichever control opened it.
public enum ModelMenuPlacement {
    /// The menu's top-left in the shell. A control in the lower half opens
    /// the menu above it; one in the upper half opens it underneath. A
    /// missing anchor (a capture that did not tap) sits in the chat column,
    /// past the sidebar. The menu stays 8 pt inside the window.
    public static func origin(anchor: CGRect, menu: CGSize, bounds: CGSize, sidebar: CGFloat) -> CGPoint {
        let missing = anchor.isNull || anchor == .zero
        let opensUp = missing || anchor.midY > bounds.height * 0.45
        let point = CGPoint(
            x: missing ? sidebar + 16 : anchor.minX,
            y: missing ? bounds.height - 64 : (opensUp ? anchor.minY - 8 : anchor.maxY + 8)
        )
        let y = opensUp ? point.y - menu.height : point.y
        return CGPoint(
            x: max(8, min(point.x, bounds.width - menu.width - 8)),
            y: max(8, min(y, bounds.height - menu.height - 8))
        )
    }
}
