import CoreGraphics
import XCTest
@testable import CompanionCore

/// Duet's thread rests at one place [M-20261222-002]. The scroll view's own
/// update and a scroll to the newest row put the same thread a pixel or two
/// apart: a thread that follows its end and stands within a point of it is
/// put on it (`TranscriptScrollPin.settleOffset`).
final class TranscriptSettleTests: XCTestCase {
    /// A thread as tall as its room on a tall phone: 660 points under a
    /// header that takes 132 of the scroll view's 792.
    private func fitting(_ offset: CGFloat) -> TranscriptScrollGeometry {
        TranscriptScrollGeometry(offsetY: offset, contentHeight: 660, boundsHeight: 792, insetTop: 132, insetBottom: 0)
    }

    /// A long thread: 2000 points in the same scroll view, its end at 1208.
    private func long(_ offset: CGFloat) -> TranscriptScrollGeometry {
        TranscriptScrollGeometry(offsetY: offset, contentHeight: 2000, boundsHeight: 792, insetTop: 132, insetBottom: 0)
    }

    func testAThreadAsTallAsItsRoomSettlesOnItsOnlyPlace() {
        // read on a 6.9 inch phone: the scroll view's own update left it two pixels past its top edge
        XCTAssertEqual(TranscriptScrollPin.settleOffset(fitting(-132.0 - 2.0 / 3), userScrolling: false), -132)
        XCTAssertEqual(TranscriptScrollPin.settleOffset(fitting(-132.0 + 1.0 / 3), userScrolling: false), -132)
        XCTAssertNil(TranscriptScrollPin.settleOffset(fitting(-132), userScrolling: false), "on its place: nothing to do")
    }

    func testALongThreadSettlesOnItsEndFromEitherSide() {
        XCTAssertEqual(long(0).endOffset, 1208)
        XCTAssertEqual(TranscriptScrollPin.settleOffset(long(1208 - 1.0 / 3), userScrolling: false), 1208)
        XCTAssertEqual(TranscriptScrollPin.settleOffset(long(1208 + 2.0 / 3), userScrolling: false), 1208)
        XCTAssertNil(TranscriptScrollPin.settleOffset(long(1208), userScrolling: false))
    }

    func testFurtherAwayIsNotTheEnd() {
        // a reader's own place, or an anchoring still under way: never moved here
        XCTAssertNil(TranscriptScrollPin.settleOffset(long(1207), userScrolling: false))
        XCTAssertNil(TranscriptScrollPin.settleOffset(long(1150), userScrolling: false))
        XCTAssertNil(TranscriptScrollPin.settleOffset(long(1209.5), userScrolling: false))
        // the 58 points of the defect itself are not a pixel or two: its cause is removed elsewhere
        XCTAssertNil(TranscriptScrollPin.settleOffset(fitting(-190.3), userScrolling: false))
    }

    func testAFingerIsLeftAlone() {
        XCTAssertNil(TranscriptScrollPin.settleOffset(long(1208.5), userScrolling: true))
        XCTAssertNil(TranscriptScrollPin.settleOffset(fitting(-132.5), userScrolling: true))
    }
}
