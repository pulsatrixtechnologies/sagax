// #3992: a short chat on iPad went blank a few seconds after it opened.
// The numbers are the ones the DEBUG store preview showed on an iPad Pro
// 11 simulator: a 294 pt transcript in a 1148 pt scroll view, bottom
// aligned by an 854 pt top inset, its offset left at -1652 by a scroll to
// the bottom computed on estimated row heights.
import CoreGraphics
import XCTest
@testable import CompanionCore

final class TranscriptScrollPinTests: XCTestCase {
    private func short(offset: CGFloat) -> TranscriptScrollGeometry {
        TranscriptScrollGeometry(offsetY: offset, contentHeight: 294, boundsHeight: 1148, insetTop: 854, insetBottom: 0)
    }

    private func long(offset: CGFloat) -> TranscriptScrollGeometry {
        TranscriptScrollGeometry(offsetY: offset, contentHeight: 5000, boundsHeight: 1148, insetTop: 56, insetBottom: 0)
    }

    func testShortTranscriptRestsWhereSwiftUIBottomAlignsIt() {
        let geometry = short(offset: -854)
        XCTAssertEqual(geometry.endOffset, -854)
        XCTAssertFalse(geometry.showsNoContent)
        XCTAssertNil(TranscriptScrollPin.followOffset(geometry, userScrolling: false))
        XCTAssertNil(TranscriptScrollPin.blankRescueOffset(geometry, userScrolling: false))
    }

    func testShortTranscriptPushedBelowTheScreenComesBack() {
        let blank = short(offset: -1652)
        XCTAssertTrue(blank.showsNoContent)
        XCTAssertEqual(TranscriptScrollPin.blankRescueOffset(blank, userScrolling: false), -854)
        // the follow pin no longer skips a transcript shorter than the screen
        XCTAssertEqual(TranscriptScrollPin.followOffset(blank, userScrolling: false), -854)
    }

    func testReaderPullingIsLeftAlone() {
        XCTAssertNil(TranscriptScrollPin.blankRescueOffset(short(offset: -1652), userScrolling: true))
        XCTAssertNil(TranscriptScrollPin.followOffset(short(offset: -1652), userScrolling: true))
    }

    func testLongTranscriptFollowsItsNewestRow() {
        let geometry = long(offset: 1200)
        XCTAssertEqual(geometry.endOffset, 5000 - 1148)
        XCTAssertEqual(TranscriptScrollPin.followOffset(geometry, userScrolling: false), 3852)
        XCTAssertNil(TranscriptScrollPin.followOffset(long(offset: 3852), userScrolling: false))
    }

    func testLongTranscriptReadMidThreadIsNotMoved() {
        XCTAssertNil(TranscriptScrollPin.blankRescueOffset(long(offset: 1200), userScrolling: false))
    }

    func testLongTranscriptPastEitherEndComesToTheNearestEdge() {
        XCTAssertEqual(TranscriptScrollPin.blankRescueOffset(long(offset: 6000), userScrolling: false), 3852)
        XCTAssertEqual(TranscriptScrollPin.blankRescueOffset(long(offset: -1300), userScrolling: false), -56)
    }

    func testContentShrinkingUnderAnOffsetComesBackToTheEnd() {
        // estimated rows made the stack 4000 pt; the drawn rows are 600 pt
        let shrunk = TranscriptScrollGeometry(offsetY: 2852, contentHeight: 600, boundsHeight: 1148, insetTop: 548, insetBottom: 0)
        XCTAssertTrue(shrunk.showsNoContent)
        XCTAssertEqual(TranscriptScrollPin.blankRescueOffset(shrunk, userScrolling: false), -548)
    }

    // MARK: - The keyboard (#10147)

    /// 1148 pt of transcript, then `height` once the keyboard is up.
    private func resized(offset: CGFloat, to height: CGFloat) -> TranscriptScrollGeometry {
        TranscriptScrollGeometry(offsetY: offset, contentHeight: 5000, boundsHeight: height, insetTop: 56, insetBottom: 0)
    }

    func testTheNewestRowStaysAboveTheKeyboard() {
        let opened = resized(offset: 3852, to: 812)
        XCTAssertEqual(TranscriptScrollPin.resizeOffset(opened, previousHeight: 1148, sameWidth: true, following: true, userScrolling: false), 4188)
        let closed = resized(offset: 4188, to: 1148)
        XCTAssertEqual(TranscriptScrollPin.resizeOffset(closed, previousHeight: 812, sameWidth: true, following: true, userScrolling: false), 3852)
    }

    func testAReaderHigherUpKeepsTheLineAboveTheMessageBar() {
        let opened = resized(offset: 1200, to: 812)
        XCTAssertEqual(TranscriptScrollPin.resizeOffset(opened, previousHeight: 1148, sameWidth: true, following: false, userScrolling: false), 1536)
        let closed = resized(offset: 1536, to: 1148)
        XCTAssertEqual(TranscriptScrollPin.resizeOffset(closed, previousHeight: 812, sameWidth: true, following: false, userScrolling: false), 1200)
    }

    func testARotationOrAFingerIsLeftAlone() {
        let opened = resized(offset: 1200, to: 812)
        XCTAssertNil(TranscriptScrollPin.resizeOffset(opened, previousHeight: 1148, sameWidth: false, following: false, userScrolling: false))
        XCTAssertNil(TranscriptScrollPin.resizeOffset(opened, previousHeight: 1148, sameWidth: true, following: false, userScrolling: true))
        XCTAssertNil(TranscriptScrollPin.resizeOffset(opened, previousHeight: 1148, sameWidth: true, following: true, userScrolling: true))
    }

    /// A rotation while the reader follows the end. The rows are still
    /// estimates inside the layout pass, so the offset must not move yet.
    /// The end is landed once the layout stands still (#10615).
    func testARotationWhileFollowingWaitsUntilTheRowsAreMeasured() {
        let rotated = TranscriptScrollGeometry(
            offsetY: 3852, contentHeight: 5000, boundsHeight: 390, insetTop: 56, insetBottom: 0
        )
        XCTAssertNil(
            TranscriptScrollPin.resizeOffset(
                rotated, previousHeight: 800, sameWidth: false, following: true, userScrolling: false
            )
        )
    }

    /// The numbers an iPad Pro 13 showed, still, in a conversation with cards:
    /// back in portrait, the offset of landscape stood 344 pt past the end,
    /// then 220.5 pt after the second turn (#10615).
    func testATurnBackToPortraitLandsOnTheEndFromPastIt() {
        func portrait(_ y: CGFloat, _ content: CGFloat) -> TranscriptScrollGeometry {
            TranscriptScrollGeometry(offsetY: y, contentHeight: content, boundsHeight: 1283.5, insetTop: 88, insetBottom: 0)
        }
        XCTAssertEqual(TranscriptScrollPin.landingOffset(portrait(2102.5, 3042), reach: 8, userScrolling: false), 1758.5)
        XCTAssertEqual(TranscriptScrollPin.landingOffset(portrait(1950, 3013), reach: 8, userScrolling: false), 1729.5)
        // short of the end, as before
        XCTAssertEqual(TranscriptScrollPin.landingOffset(portrait(1352.5, 3042), reach: 8, userScrolling: false), 1758.5)
        // on the end, and a pull past it that is still under the finger
        XCTAssertNil(TranscriptScrollPin.landingOffset(portrait(1758, 3042), reach: 8, userScrolling: false))
        XCTAssertNil(TranscriptScrollPin.landingOffset(portrait(1850, 3042), reach: 8, userScrolling: true))
    }

    func testAShortTranscriptAtRestIsNotLandedAgain() {
        XCTAssertNil(TranscriptScrollPin.landingOffset(short(offset: -854), reach: 8, userScrolling: false))
        let atTop = TranscriptScrollGeometry(offsetY: -118, contentHeight: 675, boundsHeight: 793, insetTop: 118, insetBottom: 0)
        XCTAssertNil(TranscriptScrollPin.landingOffset(atTop, reach: 8, userScrolling: false))
    }

    /// The steps read on a phone while a reader scrolled up: the estimated
    /// height fell from 4823 to 3364 and SwiftUI moved the offset right after.
    func testAFallingHeightEstimateIsNotAnArrivalAtTheEnd() {
        var arrival = TranscriptEndArrival()
        func at(_ y: CGFloat, _ height: CGFloat) -> Bool {
            arrival.reachesEnd(TranscriptScrollGeometry(offsetY: y, contentHeight: height, boundsHeight: 793, insetTop: 0, insetBottom: 0), within: 8)
        }
        XCTAssertFalse(at(2644.3, 4823))
        XCTAssertFalse(at(2640.7, 4823))
        XCTAssertFalse(at(2640.7, 3364), "the end came up, the reader did not go down")
        XCTAssertFalse(at(2632.2, 3364), "one more step up before SwiftUI moves the offset")
        XCTAssertFalse(at(1152.3, 3364))
        XCTAssertFalse(at(1120.7, 3364))
        // scrolling down to the end is one, also when its last rows take their real height
        XCTAssertFalse(at(2400, 3364))
        XCTAssertTrue(at(2566, 3360))
        XCTAssertTrue(at(2567, 3360))
    }
}
