// Opt-in, local-only measurement. Sample the first display refresh where the
// laid-out view intersects its window and the clipping ancestors of the transcript.
import CompanionCore
import SwiftUI
import UIKit

private struct ChatLatencyKey: EnvironmentKey {
    static let defaultValue: ChatLatency? = nil
}

extension EnvironmentValues {
    var chatLatency: ChatLatency? {
        get { self[ChatLatencyKey.self] }
        set { self[ChatLatencyKey.self] = newValue }
    }
}

struct ChatLatencyProbe: UIViewRepresentable {
    let trace: ChatLatency
    let render: ChatLatency.Render
    let thread: String

    func makeUIView(context: Context) -> ProbeView {
        let view = ProbeView()
        view.isUserInteractionEnabled = false
        view.isAccessibilityElement = false
        return view
    }

    func updateUIView(_ view: ProbeView, context: Context) {
        view.check = { [weak trace] view in
            guard let trace, trace.matches(render, thread: thread) else { return true }
            guard view.visibleInWindow else { return false }
            trace.presented(render, thread: thread)
            return true
        }
        view.arm()
    }

    static func dismantleUIView(_ view: ProbeView, coordinator: ()) { view.stop() }

    final class ProbeView: UIView {
        var check: ((ProbeView) -> Bool)?
        private var link: CADisplayLink?

        override func didMoveToWindow() {
            super.didMoveToWindow()
            if window == nil { stop() } else { arm() }
        }

        func arm() {
            guard window != nil, link == nil, check != nil else { return }
            let link = CADisplayLink(target: self, selector: #selector(tick))
            link.add(to: .main, forMode: .common)
            self.link = link
        }

        func stop() { link?.invalidate(); link = nil }

        @objc private func tick() {
            if check?(self) != false { stop() }
        }

        var visibleInWindow: Bool {
            guard let window, window.windowScene?.activationState == .foregroundActive else { return false }
            var box = convert(bounds, to: window).intersection(window.bounds)
            var ancestor: UIView? = self
            while let view = ancestor {
                if view.isHidden || view.alpha < 0.01 { return false }
                if view.clipsToBounds { box = box.intersection(view.convert(view.bounds, to: window)) }
                ancestor = view.superview
            }
            return !box.isEmpty
        }
    }
}
