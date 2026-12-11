import SwiftUI

/// A card grows into its window (D-20261210-041). The shared record window
/// is 200 ms open and 120 ms close. Reduce Motion keeps a fade and skips the
/// zoom. On iOS 18 the system zoom is used. A missing source zooms from the
/// center. The bot page's own 98 % pop-in stays as it is.
enum CardZoom {
    static let openDuration = 0.20
    static let closeDuration = 0.12

    /// Nil under Reduce Motion, so the change appears without travelling.
    static func animation(reduce: Bool, closing: Bool) -> Animation? {
        guard !reduce else { return nil }
        return .easeOut(duration: closing ? closeDuration : openDuration)
    }

    static func transition(reduce: Bool) -> AnyTransition {
        if reduce { return .opacity }
        return .asymmetric(
            insertion: .scale(scale: 0.86).combined(with: .opacity),
            removal: .scale(scale: 0.92).combined(with: .opacity)
        )
    }
}

/// The in-place zoom for a cover that is not a navigation push.
struct CardZoomAppear: ViewModifier {
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    func body(content: Content) -> some View {
        content.transition(CardZoom.transition(reduce: reduceMotion))
    }
}

/// The system zoom on iOS 18. Reduce Motion and earlier systems leave the
/// presentation as the platform draws it.
struct CardZoomNavigation: ViewModifier {
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    func body(content: Content) -> some View {
        zoom(content)
    }

    @ViewBuilder
    private func zoom(_ content: Content) -> some View {
        if reduceMotion {
            content
        } else if #available(iOS 18, *) {
            content.navigationTransition(.zoom)
        } else {
            content
        }
    }
}
