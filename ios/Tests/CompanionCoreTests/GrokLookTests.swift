import XCTest
@testable import CompanionCore

/// The reference layout on the phone (#9671).
final class GrokLookTests: XCTestCase {
    func testTheComputersChoiceIsWornAsItIs() {
        XCTAssertEqual(ComputerAppearance(preferences: ["omb-skin": "reference-dark"]).skin, .grokDark)
        XCTAssertEqual(ComputerAppearance(preferences: ["omb-skin": "reference-light"]).skin, .grokLight)
        XCTAssertEqual(ComputerAppearance.preferences(skin: .grokDark, font: .skin, retroUnlocked: false)["omb-skin"], "reference-dark")
    }

    func testOneFamilyFollowsThePhone() {
        let families = SkinFamily.all.filter { $0.id == .grok }
        XCTAssertEqual(families.count, 1)
        XCTAssertTrue(families[0].variants[0].followsSystem)
        XCTAssertEqual(SkinPlace.of(.grokLight).family.id, .grok)
        XCTAssertEqual(SkinID.allCases.filter(\.isGrok), [.grokDark, .grokLight])
        XCTAssertTrue(SkinID.allCases.allSatisfy { !($0.isGrok && $0.isDuet) })
    }

    func testAOneToOneWearsTheBotsColour() {
        XCTAssertFalse(BubbleColors.keepsNeutralBubbles(.grokDark))
        XCTAssertNotNil(BubbleColors.user(botColor: "cyan"))
    }

    func testQuietTextReads() {
        for id in [SkinID.grokDark, .grokLight] {
            let p = id.palette
            XCTAssertGreaterThanOrEqual(p.composerPlaceholder.contrast(on: p.glassFill), 4.4, id.rawValue)
            XCTAssertGreaterThanOrEqual(p.chatTimestamp.contrast(on: p.bg), 4.5, id.rawValue)
            XCTAssertGreaterThanOrEqual(p.textTertiary.contrast(on: p.bg), 4.5, id.rawValue)
            XCTAssertGreaterThanOrEqual(p.composerMic.contrast(on: p.pill), 4.5, id.rawValue)
            XCTAssertGreaterThanOrEqual(p.accentText.contrast(on: p.card), 4.5, id.rawValue)
        }
    }

    func testNameAndRoleOnOneLine() {
        XCTAssertEqual(HomeNameLine.joined(name: "Scout", role: "Researcher"), "Scout · Researcher")
        XCTAssertEqual(HomeNameLine.joined(name: "Scout", role: " "), "Scout")
        XCTAssertEqual(HomeNameLine.joined(name: "Osprey Ops", role: "Ops"), "Osprey Ops")
    }

    func testTheMicrophoneHidesAndComesBack() {
        var layout = UILayout()
        XCTAssertEqual(layout.composerItems(beforeField: false, in: .grokBar), ["usage", "dictation", "voice"])
        layout.toggle(.grokBar, "dictation")
        XCTAssertEqual(UILayout(layout.encoded).composerItems(beforeField: false, in: .grokBar), ["usage", "voice"])
        XCTAssertTrue(UILayout(layout.encoded).shows("dictation"), "Duet keeps its own choice")
        layout.toggle(.grokBar, "dictation")
        XCTAssertTrue(layout.composerItems(beforeField: false, in: .grokBar).contains("dictation"))
    }

    func testTheMicrophoneMovesAndCrossesTheField() {
        var layout = UILayout()
        layout.move(.grokBar, "voice", beside: "dictation")
        XCTAssertEqual(UILayout(layout.encoded).composerItems(beforeField: false, in: .grokBar), ["usage", "voice", "dictation"])
        layout.move(.grokBar, "dictation", beside: "voice")
        layout.move(.grokBar, "dictation", beside: "usage")
        layout.move(.grokBar, "dictation", beside: "field")
        layout = UILayout(layout.encoded)
        XCTAssertEqual(layout.composerItems(beforeField: true, in: .grokBar), ["plus", "dictation"])
        XCTAssertEqual(layout.composerItems(beforeField: false, in: .grokBar), ["usage", "voice"])
        XCTAssertEqual(layout.composerItems(beforeField: false), ["model", "usage", "voice"], "the shared bar is as it was")
        layout.reset(.grokBar)
        XCTAssertEqual(layout.composerItems(beforeField: true, in: .grokBar), ["plus"])
        XCTAssertEqual(layout.composerItems(beforeField: false, in: .grokBar), ["usage", "dictation", "voice"])
    }

    /// The phone's editor does not list the usage pill, which stands between
    /// the field and the microphone: one step up still crosses the field.
    func testTheMicrophoneCrossesTheFieldPastTheUsagePill() {
        var layout = UILayout()
        layout.move(.grokBar, "dictation", beside: "field")
        XCTAssertEqual(layout.composerItems(beforeField: true, in: .grokBar), ["plus", "dictation"])
        XCTAssertEqual(layout.composerItems(beforeField: false, in: .grokBar), ["usage", "voice"])
        layout.move(.grokBar, "dictation", beside: "field")
        XCTAssertEqual(layout.composerItems(beforeField: true, in: .grokBar), ["plus"])
        XCTAssertEqual(layout.composerItems(beforeField: false, in: .grokBar), ["dictation", "usage", "voice"])
    }

    /// The + card, the search filters and the round buttons are the person's
    /// too [M-20261220-058].
    func testTheOtherPartsHideAndMove() {
        var layout = UILayout()
        XCTAssertEqual(layout.visible(.grokCard), ["photos", "camera", "scan", "files"])
        layout.move(.grokCard, "files", beside: "photos")
        layout.toggle(.grokCard, "camera")
        XCTAssertEqual(UILayout(layout.encoded).visible(.grokCard), ["files", "photos", "scan"])
        layout.toggle(.grokSearch, "people")
        XCTAssertEqual(UILayout(layout.encoded).visible(.grokSearch), ["bots", "groups", "threads", "messages", "files", "routines"])
        XCTAssertFalse(UILayout.Zone.grokParts.ordered)
        for part in UILayout.Zone.grokParts.items {
            XCTAssertTrue(layout.shows(part, in: .grokParts), part)
            layout.toggle(.grokParts, part)
            XCTAssertFalse(UILayout(layout.encoded).shows(part, in: .grokParts), part)
        }
        layout.reset(.grokCard)
        XCTAssertEqual(layout.visible(.grokCard), ["photos", "camera", "scan", "files"])
    }

    /// Until it is edited, the bar follows the one of the other looks.
    func testTheBarStartsFromTheSharedOne() {
        var layout = UILayout()
        layout.move(.composerBar, "voice", beside: "plus")
        layout.toggle(.composerBar, "usage")
        XCTAssertEqual(layout.composerItems(beforeField: true), ["voice", "plus"])
        XCTAssertEqual(layout.composerItems(beforeField: true, in: .grokBar), ["voice", "plus"])
        XCTAssertEqual(layout.composerItems(beforeField: false, in: .grokBar), ["dictation"])
    }

    /// A reply with a table: a bubble before it, one after it, none where
    /// there are no words (#9894).
    func testTheBubbleOpensAroundATable() {
        func table(_ y: CGFloat, _ height: CGFloat) -> CGRect { CGRect(x: 0, y: y, width: 300, height: height) }
        XCTAssertEqual(GrokBubblePieces.around([], height: 90), [0...90])
        XCTAssertEqual(GrokBubblePieces.around([table(70, 100)], height: 240), [0...62, 178...240])
        XCTAssertEqual(GrokBubblePieces.around([table(0, 100)], height: 100), [])
        XCTAssertEqual(GrokBubblePieces.around([table(170, 100), table(50, 100)], height: 270), [0...42])
    }
}
