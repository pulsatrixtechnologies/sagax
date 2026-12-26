import XCTest
@testable import CompanionCore

/// The Grok Bot layout on the phone (#9671).
final class GrokBotLayoutTests: XCTestCase {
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
        XCTAssertTrue(layout.shows("dictation", in: .grokParts))
        layout.toggle(.grokParts, "dictation")
        XCTAssertFalse(UILayout(layout.encoded).shows("dictation", in: .grokParts))
        XCTAssertTrue(UILayout(layout.encoded).shows("dictation"), "Duet keeps its own choice")
        layout.toggle(.grokParts, "dictation")
        XCTAssertTrue(layout.shows("dictation", in: .grokParts))
    }
}
