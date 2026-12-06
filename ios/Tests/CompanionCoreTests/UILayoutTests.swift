import Foundation
import XCTest
@testable import CompanionCore

final class UILayoutTests: XCTestCase {
    func testDefaultAndLegacyComposerKeepStopFirstAfterField() {
        XCTAssertEqual(UILayout().composerItems(beforeField: true), ["plus"])
        XCTAssertEqual(UILayout().composerItems(beforeField: false), ["stop", "model", "usage", "voice"])
        let legacy = UILayout(legacyComposer: #"{"order":["voice","plus","model","usage"],"left":2}"#)
        XCTAssertEqual(legacy.composerItems(beforeField: true), ["voice", "plus"])
        XCTAssertEqual(legacy.composerItems(beforeField: false), ["stop", "model", "usage"])
        let stored = UILayout(#"{"version":1,"zones":{"composerBar":{"order":["model","plus","voice","usage"],"left":0}}}"#)
        XCTAssertEqual(stored.composerItems(beforeField: false), ["stop", "model", "plus", "voice", "usage"])
        XCTAssertEqual(UILayout("broken").visible(.botPanelButtons), ["gear", "share", "close"])
    }

    func testNativeWriteRetainsDesktopZonesAndUnknownIDs() throws {
        let raw = """
        {"version":1,"zones":{
          "sidebar":{"order":["section:nimbus","search"],"hidden":["new"]},
          "botPage":{"order":["card:more","panel:library","panel:activity"],"hidden":["tab:general"]},
          "botPanelSections":{"order":["computer","newSection","voiceChat","computer"],"hidden":["voiceChat"]},
          "composerBar":{"order":["plus","stop","model","usage","voice"],"hidden":[],"left":1,"usagePlacement":"above"}
        }}
        """
        var preferences = SidebarPrefs().receiving([UILayout.key: raw], pending: [])
        var layout = preferences.uiLayout
        XCTAssertEqual(layout.visible(.botPanelSections).filter { ["computer", "voiceChat", "newSection"].contains($0) }, ["computer"])
        layout.toggle(.botPanelSections, "computer")
        layout.move(.botPanelButtons, "close", beside: "gear")
        layout.toggle(.botPanelSections, "suggestions")
        layout.reset(.botPage)
        preferences.setUILayout(layout)

        let saved = try XCTUnwrap(preferences.values[UILayout.key])
        let result = UILayout(saved)
        XCTAssertEqual(result.visible(.botPanelButtons), ["close", "gear", "share"])
        XCTAssertEqual(result.hidden(.botPanelSections), ["voiceChat", "computer"])
        XCTAssertEqual(result.visible(.botPage), ["panel:activity", "panel:library", "panel:coding"])
        XCTAssertTrue(saved.contains("newSection"))
        XCTAssertTrue(saved.contains("section:nimbus"))
        XCTAssertTrue(saved.contains("tab:general"))
        XCTAssertEqual(preferences.values[UILayout.legacyUsageKey], "above")
    }

    func testStopStepsAroundFieldAndStaysHiddenUntilRestored() {
        var layout = UILayout()
        layout.move(.composerBar, "stop", beside: "field")
        XCTAssertEqual(layout.composerItems(beforeField: true), ["plus", "stop"])
        layout.move(.composerBar, "stop", beside: "plus")
        XCTAssertEqual(layout.composerItems(beforeField: true), ["stop", "plus"])
        layout.toggle(.composerBar, "stop")
        let roundTrip = UILayout(layout.encoded)
        XCTAssertEqual(roundTrip.composerItems(beforeField: true), ["plus"])
        XCTAssertEqual(roundTrip.hidden(.composerBar), ["stop"])
        layout.toggle(.composerBar, "stop")
        XCTAssertEqual(layout.composerItems(beforeField: false).last, "stop")
    }

    func testCompactPanelMapsRowsWithoutMovingChannels() {
        let plan = PhoneBotPanelPlan.make(slack: true, email: true)
        XCTAssertEqual(plan.applying(UILayout()), plan)

        var layout = UILayout()
        layout.reset(.botPage)
        XCTAssertEqual(Array(plan.applying(layout).top.prefix(1)), [.activity])
        layout.move(.botPanelSections, "computer", beside: "routines")
        layout.toggle(.botPanelSections, "voiceChat")
        layout.toggle(.botPage, "panel:library")
        let custom = plan.applying(layout)
        XCTAssertEqual(custom.top, [.activity, .computer])
        XCTAssertEqual(custom.configure, [.slack, .email, .routines])
        layout.move(.botPanelSections, "routines", beside: "computer")
        XCTAssertEqual(plan.applying(layout).top, [.activity, .routines])
    }
}
