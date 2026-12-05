// Small shims so the app runs on iOS 16.
//
// The oldest iPhones that people still carry — the X, the 8, the 7 — stop at
// iOS 16 and can never move past it. Three SwiftUI things we lean on landed in
// 17, and ActivityKit landed in 16.1/16.2, so each one is bridged here rather
// than sprinkling `#available` through every view.
import AVFoundation
import SwiftUI

extension View {
    /// `onChange(of:_:)` with the iOS 17 two-value closure, back-ported.
    ///
    /// Call sites only ever read the new value, so the shim hands that over
    /// and nothing else. On 16 this is the old single-value `onChange`, which
    /// fires on exactly the same edges.
    ///
    /// Goes through a `ViewModifier` so `Self` appears once in the result
    /// type. With the branches inlined here, every call nested `Self` three
    /// times, so a long chain grew the type as 3^n and crashed the Release
    /// compiler (Swift 6.4, "non-terminating conformance substitution").
    func onValueChange<V: Equatable>(
        of value: V,
        initial: Bool = false,
        perform action: @escaping (V) -> Void
    ) -> some View {
        modifier(OnValueChange(value: value, initial: initial, action: action))
    }
}

private struct OnValueChange<V: Equatable>: ViewModifier {
    let value: V
    let initial: Bool
    let action: (V) -> Void
    @State private var firedFirst = false

    /// One `onChange` on every OS, never a branch around `content`.
    ///
    /// A body that branches makes its result a dynamic list, so the next
    /// modifier in the chain wraps it again: ChatView calls this helper
    /// 33 times (36 observer calls in ChatView.swift, the other three
    /// `onValueChangePair`; ios/TESTING.md). Those calls sit on a clear
    /// sibling (`observeBeside`), not in the layout chain above a transcript
    /// row (#5169). While they were chained above the transcript, every
    /// branch was one more stack for the main thread to walk when the chat
    /// was pushed, on top of the layouts SwiftUI already nests down to a
    /// row. The iPhone's main thread has 1 MB
    /// and TestFlight 0.8.71, 0.8.153 and 0.8.167 overflowed it the instant a
    /// chat opened (#5159).
    ///
    /// `onChange(of:perform:)` is iOS 14 and fires on the same edges as the iOS
    /// 17 form, which adds only the `initial` flag: that one is read in
    /// `onAppear`, which is what the app did by hand before this helper.
    /// Deprecated on 17, kept there on purpose: the one path every OS runs.
    func body(content: Content) -> some View {
        content
            .onChange(of: value) { newValue in action(newValue) }
            .onAppear { fireFirst(value) }
    }

    /// The first read, for every call site that passes `initial` (ten today):
    /// once, and only when the screen appeared with a value to report. All of
    /// them are read here, in `onAppear`. A `guard`, because a branch anywhere
    /// in this struct is what grew the stack.
    private func fireFirst(_ value: V) {
        guard initial, !firedFirst else { return }
        firedFirst = true
        action(value)
    }
}

/// `ContentUnavailableView` for iOS 16.
///
/// The 17 version is used where it exists, so on current phones this is the
/// system layout, spacing and colour. On 16 it is a plain centred stack, which
/// is what the system view looks like anyway.
struct EmptyStateView<Actions: View>: View {
    @Environment(\.themePalette) var themePalette
    /// English source text (or an already localized string), looked up in
    /// the catalog when drawn.
    let title: String
    let systemImage: String
    var description: Text?
    @ViewBuilder var actions: () -> Actions

    var body: some View {
        if #available(iOS 17.0, *) {
            ContentUnavailableView {
                Label(LocalizedStringKey(title), systemImage: systemImage)
            } description: {
                description
            } actions: {
                actions()
            }
        } else {
            VStack(spacing: 10) {
                Image(systemName: systemImage)
                    .font(.system(size: 44, weight: .regular))
                    .foregroundStyle(Theme.textSecondary)
                Text(LocalizedStringKey(title))
                    .font(.title3.weight(.semibold))
                    .foregroundStyle(Theme.textPrimary)
                    .multilineTextAlignment(.center)
                description?
                    .font(.callout)
                    .foregroundStyle(Theme.textSecondary)
                    .multilineTextAlignment(.center)
                actions()
                    .padding(.top, 4)
            }
            .padding(24)
            .frame(maxWidth: .infinity)
        }
    }
}

extension EmptyStateView where Actions == EmptyView {
    init(_ title: String, systemImage: String, description: Text? = nil) {
        self.init(title: title, systemImage: systemImage, description: description) { EmptyView() }
    }

    /// The stand-in for `ContentUnavailableView.search(text:)`.
    static func search(text: String) -> EmptyStateView<EmptyView> {
        EmptyStateView<EmptyView>(
            String(localized: "No Results"),
            systemImage: "magnifyingglass",
            description: Text("No results for “\(text)”.")
        )
    }
}

/// Motion that honours Reduce Motion (Settings > Accessibility > Motion).
enum Motion {
    /// `animation`, or none under Reduce Motion: the change still happens,
    /// it just does not travel.
    static func animation(_ animation: Animation, reduce: Bool) -> Animation? {
        reduce ? nil : animation
    }
}

extension AnyTransition {
    /// A strip rising from the composer; a fade under Reduce Motion.
    static func slideUp(reduce: Bool) -> AnyTransition {
        reduce ? .opacity : .move(edge: .bottom).combined(with: .opacity)
    }
}

/// The three `sensoryFeedback` kinds the app uses, so call sites stay
/// declarative on iOS 16 too.
enum FeedbackKind {
    /// `impact` is a light tap: a reply landing, a refusal.
    case selection, warning, success, impact

    fileprivate func play() {
        switch self {
        case .selection:
            UISelectionFeedbackGenerator().selectionChanged()
        case .impact:
            UIImpactFeedbackGenerator(style: .light).impactOccurred()
        case .warning:
            UINotificationFeedbackGenerator().notificationOccurred(.warning)
        case .success:
            UINotificationFeedbackGenerator().notificationOccurred(.success)
        }
    }
}

extension View {
    /// `sensoryFeedback(_:trigger:)` back-ported.
    ///
    /// Same contract: the haptic fires when `trigger` changes. Below 17 the
    /// generators are driven by hand, which is what the modifier does anyway.
    @ViewBuilder
    func feedback<T: Equatable>(_ kind: FeedbackKind, trigger: T) -> some View {
        // Settings > App > Haptics off: no generator, declarative or not.
        if !Haptics.isEnabled {
            self
        } else if #available(iOS 17.0, *) {
            switch kind {
            case .selection: sensoryFeedback(.selection, trigger: trigger)
            case .warning: sensoryFeedback(.warning, trigger: trigger)
            case .success: sensoryFeedback(.success, trigger: trigger)
            case .impact: sensoryFeedback(.impact(weight: .light), trigger: trigger)
            }
        } else {
            onValueChange(of: trigger) { _ in kind.play() }
        }
    }
}

extension View {
    /// `selectionDisabled(_:)` back-ported.
    ///
    /// It marks a List row as not selectable, which iOS 16 has no equivalent
    /// for. There the row stays selectable and the screen's own guards decide
    /// what a tap does, which is the pre-17 behaviour the app already had.
    @ViewBuilder
    func rowSelectionDisabled(_ disabled: Bool = true) -> some View {
        if #available(iOS 17.0, *) {
            selectionDisabled(disabled)
        } else {
            self
        }
    }
}

extension View {
    /// The sheet's material background and rounded corners are iOS 16.4.
    /// Below that the sheet keeps the system's own chrome, which is the same
    /// shape, just opaque.
    /// A sheet that sets its own ground (a plugin's half sheet, #4103)
    /// passes it with its radius.
    @ViewBuilder
    func sheetChromeCompat(_ background: some ShapeStyle = .thinMaterial, cornerRadius: CGFloat = 28) -> some View {
        if #available(iOS 16.4, *) {
            presentationBackground(background)
                .presentationCornerRadius(cornerRadius)
        } else {
            self
        }
    }

    /// The repeating pulse on a symbol is iOS 17. Below that the symbol simply
    /// sits still; it marks activity that the surrounding view already states
    /// in words.
    @ViewBuilder
    func pulseCompat(isActive: Bool) -> some View {
        if #available(iOS 17.0, *) {
            symbolEffect(.pulse, options: .repeating, isActive: isActive)
        } else {
            self
        }
    }
}

extension View {
    /// `defaultScrollAnchor(_:)` is iOS 17. Below that the scroll view starts
    /// at the top and the screens that need the bottom scroll there
    /// themselves once content lands.
    @ViewBuilder
    func scrollAnchorCompat(_ anchor: UnitPoint) -> some View {
        if #available(iOS 17.0, *) {
            defaultScrollAnchor(anchor)
        } else {
            self
        }
    }
}

/// `onChange` when the call site needs the old value too.
///
/// iOS 16's `onChange` hands over only the new one, so the previous value is
/// kept here and replayed in the iOS 17 order.
private struct OnValueChangePair<V: Equatable>: ViewModifier {
    @Environment(\.themePalette) var themePalette
    let value: V
    let action: (V, V) -> Void
    @State private var previous: V?

    func body(content: Content) -> some View {
        content
            .onAppear { if previous == nil { previous = value } }
            .onValueChange(of: value) { newValue in
                let old = previous ?? newValue
                previous = newValue
                action(old, newValue)
            }
    }
}

extension View {
    func onValueChangePair<V: Equatable>(
        of value: V,
        perform action: @escaping (V, V) -> Void
    ) -> some View {
        modifier(OnValueChangePair(value: value, action: action))
    }

    /// `scrollClipDisabled()` is iOS 17. Below it the scroll view clips its
    /// content to its bounds, which costs a shadow spilling past the edge.
    @ViewBuilder
    func scrollClipDisabledCompat() -> some View {
        if #available(iOS 17.0, *) {
            scrollClipDisabled()
        } else {
            self
        }
    }

    /// `scrollEdgeEffectHidden` is iOS 26: the system dims what scrolls under
    /// the top of the screen. A page whose own bar takes a material once its
    /// title passes under it (the bot page, #6323) turns that dimming off, or
    /// it reads as a dark band over the banner; nothing to hide below iOS 26.
    @ViewBuilder
    func topScrollEdgeEffectHiddenCompat() -> some View {
        if #available(iOS 26.0, *) {
            scrollEdgeEffectHidden(true, for: .top)
        } else {
            self
        }
    }

    /// Hardware-keyboard Return handling, which is `onKeyPress` on iOS 17.
    /// There is no pre-17 equivalent for a SwiftUI text field, so on 16 a
    /// hardware Return just inserts a newline like the software one.
    @ViewBuilder
    func onHardwareReturn(_ action: @escaping () -> Void) -> some View {
        if #available(iOS 17.0, *) {
            onKeyPress(.return, phases: .down) { press in
                if press.modifiers.contains(.shift) { return .ignored }
                action()
                return .handled
            }
        } else {
            self
        }
    }
}
