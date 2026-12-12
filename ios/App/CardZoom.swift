import SwiftUI

/// A card grows into its window (D-20261210-041). The shared record window
/// is 200 ms open and 120 ms close. Reduce Motion keeps a fade and skips the
/// zoom. iOS 18 presentations can follow a matched source. In-place
/// changes use the transition below.
enum CardZoom {
    static let openDuration = 0.20
    static let closeDuration = 0.12

    static func animation(reduce: Bool, closing: Bool) -> Animation {
        if reduce { return .linear(duration: closeDuration) }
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

/// Both modifiers return one concrete view type even on older systems.
/// Explicit returns avoid a ViewBuilder conditional around the content,
/// which adds implicit layout stacks in long modifier chains (#5159).
struct CardZoomSource: ViewModifier {
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    var sourceID: String?
    var namespace: Namespace.ID?

    func body(content: Content) -> AnyView {
        if !reduceMotion, let sourceID, let namespace, #available(iOS 18, *) {
            return AnyView(content.matchedTransitionSource(id: sourceID, in: namespace))
        }
        return AnyView(content)
    }
}

struct CardZoomNavigation: ViewModifier {
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    var sourceID: String?
    var namespace: Namespace.ID

    func body(content: Content) -> AnyView {
        if !reduceMotion, let sourceID, #available(iOS 18, *) {
            return AnyView(content.navigationTransition(.zoom(sourceID: sourceID, in: namespace)))
        }
        return AnyView(content)
    }
}

private struct RecordZoomNamespaceKey: EnvironmentKey {
    static let defaultValue: Namespace.ID? = nil
}

extension EnvironmentValues {
    var recordZoomNamespace: Namespace.ID? {
        get { self[RecordZoomNamespaceKey.self] }
        set { self[RecordZoomNamespaceKey.self] = newValue }
    }
}
