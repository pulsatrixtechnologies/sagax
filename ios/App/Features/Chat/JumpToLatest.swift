// Jump to latest (feature parity matrix WP4, MS14), the phone's bottom
// follow and "Jump to latest" pill of src/components/ChatView.tsx: the
// transcript follows new text while the reader is at the end; scrolling up
// (a drag, never new content pushing the end down) stops the follow, and
// reaching the end again re-arms it. While it is off, an arrow circle at the
// right of the transcript's end takes the reader back to the newest message in one
// tap, streaming or not. The model watches the transcript's UIScrollView
// and publishes only when the follow flips, so scrolling does not redraw
// the chat.
import CompanionCore
import SwiftUI
import UIKit

/// Trial only: what moves the transcript, in order, in the app's own output.
enum TrialTrace {
    nonisolated(unsafe) static var count = 0
    static func note(_ line: @autoclosure () -> String) {
        count += 1
        guard count <= 1500 || count % 500 == 0 else { return }
        NSLog("TRIAL %d %@", count, line())
    }
}

@MainActor
final class BottomFollow: ObservableObject {
    /// True while the transcript follows its end (`follow`).
    @Published private(set) var following = true

    /// `BOTTOM_FOLLOW_THRESHOLD`, in points (4 px on the desktop; a little
    /// more on a touch screen, where the end bounces).
    static let threshold: CGFloat = 8

    /// SwiftUI keeps the transcript on its end when its height changes
    /// (`scrollAnchorCompat(.bottom)`, iOS 17 and later). This model must not
    /// move it as well: the height is made of estimates for the rows not drawn
    /// yet, and it changes inside a layout pass. An offset set there draws
    /// other rows, whose heights change the estimates, which changes the height
    /// again; SwiftUI answers with its own offset and the pass never ends. The
    /// app froze on opening a conversation under a tall earlier topic (#10147).
    var endAnchored = false

    /// Duet [M-20261222-002]: a thread that follows its end rests on it, to
    /// the point. SwiftUI's own update of the scroll view and a scroll to the
    /// newest row place the same thread a pixel or two apart; with this on,
    /// an offset within a point of the end is put on the end where it is set
    /// (`TranscriptScrollPin.settleOffset`). Less than a point: no row is
    /// drawn by it, so it is not a second mover in the layout pass (#10147).
    var settlesAtEnd = false
    private var settledThisTurn = 0

    private weak var scrollView: UIScrollView?
    private var observations: [NSKeyValueObservation] = []

    /// The reader is well away from the end: Duet's bottom bar folds. A wider
    /// step than `following`, with room between the two, so the bar never
    /// flickers where a finger rests.
    /// Kept apart: only the bars draw again when it turns, never the conversation.
    let reading = DuetReading()

    /// Set by `hold()`: the end does not re-arm the follow on its own, and
    /// the transcript was moved by the app, not left by the reader, so no
    /// Jump to latest (the desktop's follow only breaks on the reader's
    /// wheel, drag or PageUp).
    @Published private(set) var held = false

    /// The reader asked for the end (the jump button, a send, a new thread).
    func resume() {
        if held { held = false }
        if !following { following = true }
    }

    /// A programmatic scroll to an earlier row (the parity launch): stop
    /// following, and do not take it back when the scroll still sits at the
    /// end for a moment, or the content-size pin pulls it back down before
    /// the scroll lands. A drag or `resume()` ends the hold.
    func hold() {
        held = true
        pause()
    }

    /// The programmatic scroll is done: the end counts as the reader's own again.
    func releaseHold() { if held { held = false } }

    /// Something else scrolled the transcript away (a search hit, a reply
    /// quote, the pinned banner): stop following until the end is reached.
    func pause() { if following { following = false } }

    func attach(_ view: UIScrollView) {
        guard scrollView !== view else { return }
        // A pending correction belongs to the old scroll view. Let the new
        // transcript start its own wait immediately.
        landing?.cancel()
        landing = nil
        observations = []
        scrollView = view
        view.panGestureRecognizer.addTarget(self, action: #selector(dragged(_:)))
        observations.append(view.observe(\.contentOffset, options: [.new]) { [weak self] scroll, _ in
            MainActor.assumeIsolated {
                TrialTrace.note("offset \(Self.trial(scroll)) follow=\(self?.following ?? false)")
                self?.check(scroll)
                self?.rescueBlank(scroll)
                self?.settleAtEnd(scroll)
            }
        })
        // LazyVStack grows contentSize as rows appear. While following, pin
        // to the end so open/stream/settle still land on the newest message,
        // unless SwiftUI already keeps the end there (`endAnchored`).
        observations.append(view.observe(\.contentSize, options: [.new]) { [weak self] scroll, _ in
            MainActor.assumeIsolated {
                TrialTrace.note("height \(Self.trial(scroll)) follow=\(self?.following ?? false)")
                if self?.endAnchored == false { self?.pinToBottomIfFollowing(scroll) }
                self?.restoreAfterSizeChange(scroll)
                // drawn rows shorter than their estimates can leave the
                // offset past the content without the offset moving
                self?.rescueBlank(scroll)
                self?.lookAgainOnceStill(scroll)
                self?.landOnceStill(scroll)
            }
        })
        // The keyboard, a strip above the message bar or a rotation changes
        // the room the transcript has: the offset follows the new size, so the
        // newest message stays right above the message bar.
        viewport = view.bounds.size
        observations.append(view.layer.observe(\.bounds, options: [.new]) { [weak self, weak view] _, _ in
            MainActor.assumeIsolated {
                guard let self, let view else { return }
                self.viewportChanged(view)
            }
        })
        watchTextSize(view)
        pinToBottomIfFollowing(view)
        landOnceStill(view)
    }

    /// A rotation gave every row a new height since the end was last landed.
    private var reflowed = false
    /// Set by the transcript: scrolls to its newest row.
    var toNewest: (() -> Void)?

    private var viewport: CGSize = .zero

    /// A layer's bounds also change with every scrolled point: only a new
    /// size is looked at.
    private func viewportChanged(_ scroll: UIScrollView) {
        let old = viewport, size = scroll.bounds.size
        guard size != old else { return }
        if old.width > 0, old.width != size.width { reflowed = true }
        viewport = size
        TrialTrace.note("viewport \(old) -> \(size) \(Self.trial(scroll)) follow=\(following)")
        landOnceStill(scroll)
        guard old.height > 0, !FormCardStore.shared.isEditing else { return }
        if let y = TranscriptScrollPin.resizeOffset(
            Self.geometry(scroll), previousHeight: old.height, sameWidth: old.width == size.width,
            following: following, userScrolling: Self.userScrolling(scroll)
        ) {
            // The new size is being set inside the keyboard's animation, which
            // reads the bounds once this returns: the offset set here travels
            // with the size, in one move. Animated here as well, it counted
            // twice and the transcript jumped by the keyboard's height first.
            UIView.performWithoutAnimation {
                scroll.setContentOffset(CGPoint(x: scroll.contentOffset.x, y: y), animated: false)
            }
        }
    }

    /// Where the reader was (a share of the content) when the text size changed
    /// while not following the end, and until when to restore it.
    private var sizeChange: (fraction: CGFloat, until: Date)?
    private var sizeObserver: NSObjectProtocol?
    /// Set by the transcript: given the screen y of the top of what is visible,
    /// keeps the reader on the row there across the size change and says
    /// whether it did. When it did not, the share of the content is used.
    var textSizeAnchor: ((CGFloat) -> Bool)?

    /// A live text size change reflows every row; a reader away from the end
    /// keeps their place by the same share of the new content (#4490). A reader
    /// at the end is pinned to it as before.
    private func watchTextSize(_ scroll: UIScrollView) {
        if let sizeObserver { NotificationCenter.default.removeObserver(sizeObserver) }
        sizeObserver = NotificationCenter.default.addObserver(
            forName: UIContentSizeCategory.didChangeNotification, object: nil, queue: .main
        ) { [weak self, weak scroll] _ in
            MainActor.assumeIsolated {
                guard let self, let scroll, !self.following, scroll.contentSize.height > 0 else { return }
                // the transcript keeps the reader on the same row when it knows it
                let edge = (scroll.superview?.convert(scroll.frame.origin, to: nil).y ?? 0) + scroll.adjustedContentInset.top
                if self.textSizeAnchor?(edge) == true { self.sizeChange = nil; return }
                let top = scroll.contentOffset.y + scroll.adjustedContentInset.top
                self.sizeChange = (max(0, top) / scroll.contentSize.height, Date().addingTimeInterval(1.5))
            }
        }
    }

    private func restoreAfterSizeChange(_ scroll: UIScrollView) {
        guard let change = sizeChange else { return }
        guard Date() < change.until else { sizeChange = nil; return }
        let inset = scroll.adjustedContentInset
        let end = max(-inset.top, scroll.contentSize.height - scroll.bounds.height + inset.bottom)
        let y = min(max(change.fraction * scroll.contentSize.height - inset.top, -inset.top), end)
        if abs(scroll.contentOffset.y - y) > 1 { scroll.setContentOffset(CGPoint(x: scroll.contentOffset.x, y: y), animated: false) }
    }

    private func distance(_ scroll: UIScrollView) -> CGFloat {
        let visibleBottom = scroll.contentOffset.y + scroll.bounds.height - scroll.adjustedContentInset.bottom
        let remaining = scroll.contentSize.height - visibleBottom
        guard settlesAtEnd else { return remaining }
        // Pulling past the top is rubber-banding. On a fitting Duet thread
        // it used to break follow and fold the bars despite there being no
        // earlier content to read. Count only the scrollable distance.
        let frame = Self.geometry(scroll)
        return min(remaining, frame.endOffset - frame.topOffset)
    }

    /// The at-end check of `onScroll`: reaching the end re-arms the follow.
    private func check(_ scroll: UIScrollView) {
        let left = distance(scroll)
        if reading.away ? left < 24 : left > 60 && !following { reading.away.toggle() }
        let arrived = arrival.reachesEnd(Self.geometry(scroll), within: Self.threshold)
        guard !following, !held else { return }
        if arrived { following = true } else { lookAgainOnceStill(scroll) }
    }

    private var arrival = TranscriptEndArrival()
    private var stillCheck: Task<Void, Never>?

    /// The end came to the reader, who had scrolled up a little and touches
    /// nothing: an earlier message got shorter (a card folded, a picture that
    /// did not load). `check` cannot tell it from a falling estimate, which
    /// SwiftUI corrects within a frame or two; an end still under the reader
    /// once the transcript stands still is the end.
    private func lookAgainOnceStill(_ scroll: UIScrollView) {
        guard !following, !held, stillCheck == nil, distance(scroll) <= Self.threshold else { return }
        stillCheck = Task { [weak self, weak scroll] in
            var seen: TranscriptScrollGeometry?
            while let self, let scroll, !self.following, !self.held, self.distance(scroll) <= Self.threshold {
                let now = Self.geometry(scroll)
                if now == seen, !Self.userScrolling(scroll) { self.following = true; break }
                seen = now
                try? await Task.sleep(nanoseconds: 150_000_000)
            }
            self?.stillCheck = nil
        }
    }

    private var landing: Task<Void, Never>?

    /// SwiftUI's own anchor can stop short of the end: the rows it drew turn out
    /// taller than their estimates (an approval card, an earlier topic that
    /// loads above, a rotation) and the newest message stays under the message
    /// bar, with no jump button since the transcript still counts as followed.
    /// Nothing may move inside its layout pass (`endAnchored`), so the end is
    /// looked for once the transcript stands still, a few times at most.
    private func landOnceStill(_ scroll: UIScrollView) {
        guard endAnchored, following, !held, landing == nil else { return }
        landing = Task { [weak self, weak scroll] in
            var seen: TranscriptScrollGeometry?
            var moves = 0
            while !Task.isCancelled, let self, let scroll, self.endAnchored,
                  self.following, !self.held, moves < Self.landings {
                let now = Self.geometry(scroll)
                if now == seen {
                    TrialTrace.note("still \(Self.trial(scroll)) left=\(self.distance(scroll)) moves=\(moves)")
                    if self.reflowed, !FormCardStore.shared.isEditing, !Self.userScrolling(scroll), let toNewest = self.toNewest {
                        // every row has a new height: the stack's own way to
                        // its newest row, then the end is checked as usual
                        self.reflowed = false
                        TrialTrace.note("to newest")
                        toNewest()
                        seen = nil
                        try? await Task.sleep(nanoseconds: 150_000_000)
                        continue
                    }
                    guard !FormCardStore.shared.isEditing, abs(self.distance(scroll)) > Self.threshold,
                          let y = TranscriptScrollPin.followOffset(now, userScrolling: Self.userScrolling(scroll))
                    else { break }
                    scroll.setContentOffset(CGPoint(x: scroll.contentOffset.x, y: y), animated: false)
                    moves += 1
                }
                seen = now
                try? await Task.sleep(nanoseconds: 150_000_000)
            }
            if !Task.isCancelled { self?.landing = nil }
        }
    }

    /// How many times one wait may move the transcript: rows drawn by a move
    /// change the height again, and a height that never settles must not turn
    /// into a loop.
    private static let landings = 4

    /// With `settlesAtEnd`: a followed transcript a fraction of a point off
    /// its end is put on it, at most three times in one turn of the run loop
    /// (whoever keeps answering after that is left the last word).
    private func settleAtEnd(_ scroll: UIScrollView) {
        guard settlesAtEnd, following, !held, settledThisTurn < 3,
              let y = TranscriptScrollPin.settleOffset(Self.geometry(scroll), userScrolling: Self.userScrolling(scroll)) else { return }
        if settledThisTurn == 0 {
            DispatchQueue.main.async { [weak self] in
                MainActor.assumeIsolated { self?.settledThisTurn = 0 }
            }
        }
        settledThisTurn += 1
        scroll.setContentOffset(CGPoint(x: scroll.contentOffset.x, y: y), animated: false)
    }

    /// A short transcript is pinned too: SwiftUI bottom aligns it with a top
    /// inset, and its resting offset is `-inset.top` (#3992).
    private func pinToBottomIfFollowing(_ scroll: UIScrollView) {
        // a typed form field is not scrolled away by a new message, but a text
        // size change reflows the end and the transcript stays pinned to it
        guard following, !FormCardStore.shared.isEditing || FormCardStore.shared.sizeJustChanged else { return }
        if let y = TranscriptScrollPin.followOffset(Self.geometry(scroll), userScrolling: Self.userScrolling(scroll)) {
            scroll.setContentOffset(CGPoint(x: scroll.contentOffset.x, y: y), animated: false)
        }
    }

    /// A scroll to the bottom computed on a lazy stack's estimated row
    /// heights can leave the offset past the content: nothing of the
    /// transcript on screen (#3992). Bring it back to the nearest resting
    /// offset, following or not. Where SwiftUI anchors the end, only once its
    /// layout pass is over, and if it left the screen blank: moved inside the
    /// pass, the offset would be one more answer in it (`endAnchored`).
    private func rescueBlank(_ scroll: UIScrollView) {
        guard Self.blankRescue(scroll) != nil else { return }
        guard endAnchored else { Self.bringBack(scroll); return }
        guard !rescueWaits else { return }
        rescueWaits = true
        DispatchQueue.main.async { [weak self, weak scroll] in
            MainActor.assumeIsolated {
                self?.rescueWaits = false
                if let scroll { Self.bringBack(scroll) }
            }
        }
    }

    private var rescueWaits = false

    private static func blankRescue(_ scroll: UIScrollView) -> CGFloat? {
        TranscriptScrollPin.blankRescueOffset(geometry(scroll), userScrolling: userScrolling(scroll))
    }

    private static func bringBack(_ scroll: UIScrollView) {
        guard let y = blankRescue(scroll) else { return }
        scroll.setContentOffset(CGPoint(x: scroll.contentOffset.x, y: y), animated: false)
    }

    private static func trial(_ scroll: UIScrollView) -> String {
        let g = geometry(scroll)
        return "y=\(g.offsetY) content=\(g.contentHeight) bounds=\(scroll.bounds.width)x\(g.boundsHeight) top=\(g.insetTop) bottom=\(g.insetBottom) end=\(g.endOffset)"
    }

    private static func geometry(_ scroll: UIScrollView) -> TranscriptScrollGeometry {
        let inset = scroll.adjustedContentInset
        return TranscriptScrollGeometry(
            offsetY: scroll.contentOffset.y,
            contentHeight: scroll.contentSize.height,
            boundsHeight: scroll.bounds.height,
            insetTop: inset.top,
            insetBottom: inset.bottom
        )
    }

    private static func userScrolling(_ scroll: UIScrollView) -> Bool {
        scroll.isTracking || scroll.isDragging || scroll.isDecelerating
    }

    /// An upward drag away from the end breaks the follow, like an upward
    /// wheel or PageUp on the desktop.
    @objc private func dragged(_ pan: UIPanGestureRecognizer) {
        guard let scroll = pan.view as? UIScrollView, pan.state == .changed || pan.state == .ended else { return }
        if held { held = false }
        if pan.translation(in: scroll).y > 0, distance(scroll) > Self.threshold { following = false }
    }
}

/// Finds the scroll view the transcript sits in and hands it to the model.
struct BottomFollowProbe: UIViewRepresentable {
    let model: BottomFollow
    /// The scroll view is anchored to its bottom edge by SwiftUI.
    let endAnchored: Bool
    /// Duet: the followed thread rests on its end, to the point.
    var settlesAtEnd = false

    func makeUIView(context: Context) -> ProbeView {
        let view = ProbeView()
        view.model = model
        model.endAnchored = endAnchored
        model.settlesAtEnd = settlesAtEnd
        view.isUserInteractionEnabled = false
        return view
    }

    func updateUIView(_ view: ProbeView, context: Context) {
        view.model = model
        model.endAnchored = endAnchored
        model.settlesAtEnd = settlesAtEnd
        view.attachIfPossible()
    }

    final class ProbeView: UIView {
        weak var model: BottomFollow?

        override func didMoveToWindow() {
            super.didMoveToWindow()
            attachIfPossible()
        }

        func attachIfPossible() {
            var view = superview
            while let current = view, !(current is UIScrollView) { view = current.superview }
            guard let scroll = view as? UIScrollView else { return }
            let model = model
            MainActor.assumeIsolated { model?.attach(scroll) }
        }
    }
}

/// The glass circle that takes the reader back to the newest message: the
/// other floating controls' material, never the fill of the reader's own
/// bubbles, which it used to disappear into.
struct JumpToLatestButton: View {
    @Environment(\.themePalette) var themePalette
    let action: () -> Void
    @State private var taps = 0

    var body: some View {
        Button {
            taps += 1
            action()
        } label: {
            Image(systemName: "arrow.down")
                .font(.system(size: 15, weight: .semibold))
                .foregroundStyle(Theme.textPrimary)
                .frame(width: 36, height: 36)
                .themeGlass(Circle())
                .chatGlassRim(Circle())
                // a finger's target around the smaller disc
                .frame(width: Theme.Metric.glassLarge, height: Theme.Metric.glassLarge)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .hoverEffect(.highlight)
        .accessibilityLabel(Text("Jump to latest messages"))
        .accessibilityIdentifier("jump-to-latest")
        .feedback(.selection, trigger: taps)
        .transition(.scale(scale: 0.6).combined(with: .opacity))
    }
}
