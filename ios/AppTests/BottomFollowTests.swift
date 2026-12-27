import UIKit
import XCTest

@testable import Sagax

/// Who moves the transcript when its height changes. A lazy stack's height is
/// partly estimates and changes inside a layout pass: two movers answering each
/// other there never let the pass end, and the app froze on opening a
/// conversation whose earlier topic holds attached files.
@MainActor
final class BottomFollowTests: XCTestCase {
    private func transcript() -> UIScrollView {
        let scroll = UIScrollView(frame: CGRect(x: 0, y: 0, width: 400, height: 800))
        scroll.contentInsetAdjustmentBehavior = .never
        scroll.contentSize = CGSize(width: 400, height: 2000)
        return scroll
    }

    func testAnAnchoredTranscriptIsNotMovedWhileItsHeightChanges() {
        let follow = BottomFollow()
        follow.endAnchored = true
        let scroll = transcript()
        follow.attach(scroll)
        XCTAssertEqual(scroll.contentOffset.y, 1200, "opened on the newest message")
        for height in [2738, 1788, 2530, 1788] as [CGFloat] {
            scroll.contentSize.height = height
            // UIKit itself keeps the offset inside the content; the model adds nothing
            XCTAssertLessThanOrEqual(scroll.contentOffset.y, 1200, "SwiftUI alone moves it, at height \(height)")
        }
        XCTAssertTrue(follow.following)
    }

    func testAnAnchoredTranscriptLeftShortOfItsEndLandsOnItOnceStill() async throws {
        let follow = BottomFollow()
        follow.endAnchored = true
        let scroll = transcript()
        follow.attach(scroll)
        // rows taller than their estimates, and no answer from SwiftUI
        scroll.contentSize.height = 2074
        XCTAssertEqual(scroll.contentOffset.y, 1200, "not from inside the pass that changed the height")
        try await Task.sleep(nanoseconds: 900_000_000)
        XCTAssertEqual(scroll.contentOffset.y, 1274, "the newest message is above the message bar")
        XCTAssertTrue(follow.following)
    }

    func testAReaderAwayFromTheEndIsNotTakenBackToIt() async throws {
        let follow = BottomFollow()
        follow.endAnchored = true
        let scroll = transcript()
        follow.attach(scroll)
        follow.pause()
        scroll.contentOffset.y = 300
        scroll.contentSize.height = 2074
        try await Task.sleep(nanoseconds: 900_000_000)
        XCTAssertEqual(scroll.contentOffset.y, 300)
    }

    func testAHeightThatNeverSettlesDoesNotMoveTheTranscriptForever() async throws {
        let follow = BottomFollow()
        follow.endAnchored = true
        let scroll = transcript()
        follow.attach(scroll)
        // each move makes the content grow again, as an estimate can
        var moves = 0
        let watch = scroll.observe(\.contentOffset, options: [.new, .old]) { view, change in
            guard change.newValue != change.oldValue else { return }
            MainActor.assumeIsolated { moves += 1; view.contentSize.height += 60 }
        }
        scroll.contentSize.height = 2074
        try await Task.sleep(nanoseconds: 4_000_000_000)
        watch.invalidate()
        XCTAssertLessThanOrEqual(moves, 8)
    }

    func testOnlyTheCurrentTranscriptLandsAfterReattaching() async throws {
        let follow = BottomFollow()
        follow.endAnchored = true
        let previous = transcript()
        follow.attach(previous)
        previous.contentSize.height = 2074
        let current = transcript()
        follow.attach(current)
        current.contentSize.height = 2150

        try await Task.sleep(nanoseconds: 900_000_000)
        XCTAssertEqual(previous.contentOffset.y, 1200, "leave the detached transcript alone")
        XCTAssertEqual(current.contentOffset.y, 1350, "follow the new transcript")
    }

    func testATranscriptWithoutAnAnchorFollowsItsEnd() {
        let follow = BottomFollow()
        let scroll = transcript()
        follow.attach(scroll)
        scroll.contentSize.height = 2738
        XCTAssertEqual(scroll.contentOffset.y, 1938, "iOS 16 and a group on iPad: the model keeps the end")
    }

    func testAnAnchoredTranscriptLeftBlankIsBroughtBackOnceTheLayoutPassIsOver() async throws {
        let follow = BottomFollow()
        follow.endAnchored = true
        let scroll = transcript()
        follow.attach(scroll)
        scroll.contentOffset.y = 4000
        XCTAssertEqual(scroll.contentOffset.y, 4000, "not from inside the pass that set it")
        try await Task.sleep(nanoseconds: 50_000_000)
        XCTAssertEqual(scroll.contentOffset.y, 1200, "never past the content (#3992)")
    }
}
