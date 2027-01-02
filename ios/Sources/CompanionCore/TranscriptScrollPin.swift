// Where the chat transcript's scroll offset may rest, for the bottom follow
// of the phone's chat (JumpToLatest.swift). The transcript is a lazy stack
// whose row heights are estimates until the rows are drawn; a scroll to the
// bottom computed on those estimates can leave the offset past the content,
// so the screen shows the header, an empty column and the composer. The
// rules here put the offset back where the newest row is on screen.
//
// A short transcript is bottom aligned by SwiftUI through a top inset as
// tall as the free space, so its only resting offset is `-insetTop`: the
// same formula as a long one (`contentHeight - boundsHeight + insetBottom`)
// once the result is held at or above `-insetTop`.
import CoreGraphics

public struct TranscriptScrollGeometry: Equatable, Sendable {
    public var offsetY: CGFloat
    public var contentHeight: CGFloat
    public var boundsHeight: CGFloat
    /// The scroll view's adjusted insets (safe area and SwiftUI's own).
    public var insetTop: CGFloat
    public var insetBottom: CGFloat

    public init(offsetY: CGFloat, contentHeight: CGFloat, boundsHeight: CGFloat, insetTop: CGFloat, insetBottom: CGFloat) {
        self.offsetY = offsetY
        self.contentHeight = contentHeight
        self.boundsHeight = boundsHeight
        self.insetTop = insetTop
        self.insetBottom = insetBottom
    }

    /// The offset with the first row at the top of the visible area.
    public var topOffset: CGFloat { -insetTop }

    /// The offset with the newest row at the bottom of the visible area.
    /// A transcript shorter than the visible area rests at `topOffset`.
    public var endOffset: CGFloat { max(topOffset, contentHeight - boundsHeight + insetBottom) }

    /// True when not one point of the content is in the visible area: the
    /// content starts below its bottom edge or ends above its top edge.
    public var showsNoContent: Bool {
        let visibleTop = offsetY + insetTop
        let visibleBottom = offsetY + boundsHeight - insetBottom
        return visibleBottom <= 0 || visibleTop >= contentHeight
    }
}

/// Whether the transcript came to its end, told from its successive offsets.
/// The height of a lazy stack is partly estimates: while the reader scrolls
/// up, it can drop by a screen or two in one step, which puts the end above
/// them for an instant. The reader did not go there: read as an arrival, it
/// hid the jump button and the transcript took itself for followed. Nobody
/// arrives while moving up; an end that is still there once everything stands
/// still is looked at again by `BottomFollow`.
public struct TranscriptEndArrival: Sendable {
    private var last: (offsetY: CGFloat, contentHeight: CGFloat)?
    private var movingUp = false

    public init() {}

    /// To call with every offset, in order.
    public mutating func reachesEnd(_ geometry: TranscriptScrollGeometry, within threshold: CGFloat) -> Bool {
        let sameHeight = last?.contentHeight == geometry.contentHeight
        if sameHeight, let last, last.offsetY != geometry.offsetY { movingUp = geometry.offsetY < last.offsetY }
        last = (geometry.offsetY, geometry.contentHeight)
        let visibleBottom = geometry.offsetY + geometry.boundsHeight - geometry.insetBottom
        return !movingUp && geometry.contentHeight - visibleBottom <= threshold
    }
}

public enum TranscriptScrollPin {
    /// Moves smaller than this are rounding, not a scroll.
    static let tolerance: CGFloat = 0.5

    /// The content grew or shrank while the transcript follows its end: the
    /// offset that keeps the newest row in view, short transcript or long,
    /// or nil when it is there already or the reader's finger is on it.
    public static func followOffset(_ geometry: TranscriptScrollGeometry, userScrolling: Bool) -> CGFloat? {
        guard !userScrolling else { return nil }
        let target = geometry.endOffset
        return abs(geometry.offsetY - target) > tolerance ? target : nil
    }

    /// The visible area changed height (the keyboard, a strip above the
    /// message bar): the offset that keeps what was at its bottom edge there.
    /// Following, that is the newest row; reading earlier messages, it is the
    /// line the reader had above the message bar. Nil when nothing has to
    /// move, when the reader's finger decides, or when the width changed with
    /// it. A rotation reflows every row, so a share of the old points means
    /// nothing, and an offset taken from the estimates inside the layout pass
    /// leaves the newest rows under the bar. The end is landed once the
    /// layout stands still (#10615).
    public static func resizeOffset(
        _ geometry: TranscriptScrollGeometry, previousHeight: CGFloat, sameWidth: Bool,
        following: Bool, userScrolling: Bool
    ) -> CGFloat? {
        guard sameWidth else { return nil }
        if following { return followOffset(geometry, userScrolling: userScrolling) }
        guard !userScrolling else { return nil }
        let moved = geometry.offsetY + previousHeight - geometry.boundsHeight
        let target = min(max(moved, geometry.topOffset), geometry.endOffset)
        return abs(geometry.offsetY - target) > tolerance ? target : nil
    }

    /// A followed transcript that stands still more than `reach` from its end,
    /// on either side of it: the end. A turn back to portrait left the offset
    /// of landscape on a taller screen, past the end, with an empty column
    /// between the newest row and the message bar (#10615). Nil within
    /// `reach`, and under a finger.
    public static func landingOffset(_ geometry: TranscriptScrollGeometry, reach: CGFloat, userScrolling: Bool) -> CGFloat? {
        guard abs(geometry.offsetY - geometry.endOffset) > reach else { return nil }
        return followOffset(geometry, userScrolling: userScrolling)
    }

    /// How near its end a transcript must stand to be settled on it.
    public static let settleReach: CGFloat = 1

    /// A transcript that follows its end and stands within a point of it,
    /// but not on it: the end itself. A scroll to the newest row and the
    /// scroll view's own update do not agree on the end by a pixel or two (a
    /// lazy stack's rows do not always end where its height says), so the
    /// same thread rested at two places a fraction of a point apart. Nil on
    /// the end, further away (a reader's place, or an anchoring still under
    /// way), and under a finger.
    public static func settleOffset(_ geometry: TranscriptScrollGeometry, userScrolling: Bool) -> CGFloat? {
        guard !userScrolling else { return nil }
        let gap = abs(geometry.offsetY - geometry.endOffset)
        return gap > 0.01 && gap < settleReach ? geometry.endOffset : nil
    }

    /// The offset moved: when it left the content entirely (a scroll to the
    /// bottom computed on estimated row heights), the nearest resting offset,
    /// whether or not the transcript follows its end. Nil while the content
    /// is in view or the reader is scrolling (a pull past the end bounces).
    public static func blankRescueOffset(_ geometry: TranscriptScrollGeometry, userScrolling: Bool) -> CGFloat? {
        guard !userScrolling, geometry.showsNoContent else { return nil }
        let target = min(max(geometry.offsetY, geometry.topOffset), geometry.endOffset)
        return abs(geometry.offsetY - target) > tolerance ? target : nil
    }
}
