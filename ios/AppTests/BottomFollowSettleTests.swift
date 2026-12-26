import UIKit
import XCTest

@testable import Sagax

/// Duet's thread rests at one place [M-20261222-002]: the followed transcript
/// a pixel or two off its end is put on it where the offset is set, and only
/// in the layout that asks for it.
@MainActor
final class BottomFollowSettleTests: XCTestCase {
    private func transcript() -> UIScrollView {
        let scroll = UIScrollView(frame: CGRect(x: 0, y: 0, width: 400, height: 800))
        scroll.contentInsetAdjustmentBehavior = .never
        scroll.contentSize = CGSize(width: 400, height: 2000)
        return scroll
    }

    func testAFollowedThreadAPixelOffItsEndIsPutOnIt() {
        let follow = BottomFollow()
        follow.endAnchored = true
        follow.settlesAtEnd = true
        let scroll = transcript()
        follow.attach(scroll)
        XCTAssertEqual(scroll.contentOffset.y, 1200, "opened on the newest message")
        scroll.contentOffset.y = 1200 - 2.0 / 3
        XCTAssertEqual(scroll.contentOffset.y, 1200, accuracy: 0.001, "two pixels short of the end")
        scroll.contentOffset.y = 1200 + 1.0 / 3
        XCTAssertEqual(scroll.contentOffset.y, 1200, accuracy: 0.001, "one pixel past the end")
        XCTAssertTrue(follow.following)
    }

    func testAReadersPlaceIsNotTheEnd() {
        let follow = BottomFollow()
        follow.endAnchored = true
        follow.settlesAtEnd = true
        let scroll = transcript()
        follow.attach(scroll)
        scroll.contentOffset.y = 1150
        XCTAssertEqual(scroll.contentOffset.y, 1150, "further than a point: left where it is")
        // the app scrolled the transcript to an earlier row and holds it there: never settled
        follow.hold()
        scroll.contentOffset.y = 1199.5
        XCTAssertLessThan(scroll.contentOffset.y, 1199.9, "held by a scroll of the app's own")
        XCTAssertFalse(follow.following)
    }

    func testTheOtherLayoutsAreLeftAsTheyWere() {
        let follow = BottomFollow()
        follow.endAnchored = true
        let scroll = transcript()
        follow.attach(scroll)
        scroll.contentOffset.y = 1200 - 2.0 / 3
        XCTAssertLessThan(scroll.contentOffset.y, 1199.9, "no layout but Duet asks for it")
    }
}
