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
