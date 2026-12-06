import Foundation
import XCTest
@testable import CompanionCore

final class UILayoutTests: XCTestCase {
    func testDefaultAndLegacyComposerNeverInsertStop() {
        XCTAssertEqual(UILayout().composerItems(beforeField: true), ["plus"])
        XCTAssertEqual(UILayout().composerItems(beforeField: false), ["model", "usage", "voice"])
        // The legacy split counts on the saved order, Stop included: a saved
        // left of 2 with a leading Stop is a split of 1 (`leftWithoutDropped`).
        let legacy = UILayout(legacyComposer: #"{"order":["stop","voice","plus","model","usage"],"left":2}"#)
        XCTAssertEqual(legacy.composerItems(beforeField: true), ["voice"])
        XCTAssertEqual(legacy.composerItems(beforeField: false), ["plus", "model", "usage"])
        let stored = UILayout(#"{"version":1,"zones":{"composerBar":{"order":["model","plus","voice","usage"],"left":0}}}"#)
        XCTAssertEqual(stored.composerItems(beforeField: false), ["model", "plus", "voice", "usage"])
        XCTAssertEqual(UILayout("broken").visible(.botPanelButtons), ["gear", "share", "close"])
    }

    /// A saved order that still holds the bar's Stop (a document written
    /// before D-20261204-015 took it out of the composer) must lose it on
    /// read and on write: nothing inserts it again, the saved split keeps
    /// the other buttons on their saved side, and the layout-save path
    /// writes the order back without the Stop.
    func testSavedStopLeavesOnReadAndTheSavePathWritesItBackOut() throws {
        let stored = UILayout(#"{"version":1,"zones":{"composerBar":{"order":["stop","plus","model","usage","voice"],"hidden":[],"left":2}}}"#)
        XCTAssertEqual(stored.composerItems(beforeField: true), ["plus"])
        XCTAssertEqual(stored.composerItems(beforeField: false), ["model", "usage", "voice"])

        var preferences = SidebarPrefs().receiving([UILayout.key: stored.encoded!], pending: [])
        var layout = preferences.uiLayout
        layout.move(.composerBar, "voice", beside: "model")
        preferences.setUILayout(layout)
        let saved = try XCTUnwrap(preferences.values[UILayout.key])
        XCTAssertFalse(saved.contains("\"stop\""), "the saved order writes back without the Stop")
        let reloaded = UILayout(saved)
        XCTAssertEqual(reloaded.composerItems(beforeField: true), ["plus"])
        XCTAssertEqual(reloaded.composerItems(beforeField: false), ["voice", "model", "usage"])
        let legacy = try XCTUnwrap(preferences.values[UILayout.legacyComposerKey])
        XCTAssertFalse(legacy.contains("\"stop\""), "the legacy mirror drops it too")

        // A hidden Stop in a saved document stays dropped: no hide option
        // offers it back, and toggling any listed id never re-adds it.
        var hidden = UILayout(#"{"version":1,"zones":{"composerBar":{"order":["plus","model","usage","voice"],"hidden":["stop"],"left":1}}}"#)
        XCTAssertTrue(hidden.hidden(.composerBar).isEmpty)
        hidden.toggle(.composerBar, "model")
        XCTAssertEqual(hidden.composerItems(beforeField: false), ["model", "usage", "voice"],
                       "the bar offers no hide toggle, so the order is untouched")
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

    /// Moving a listed button across the field still steps `left` around the
    /// stationary field; the Stop, no longer listed, is simply ignored.
    func testMovingAcrossTheFieldStepsLeftAndIgnoresTheStop() {
        var layout = UILayout()
        layout.move(.composerBar, "plus", beside: "model")
        XCTAssertEqual(layout.composerItems(beforeField: true), [])
        XCTAssertEqual(layout.composerItems(beforeField: false), ["model", "plus", "usage", "voice"],
                       "the plus crossed the field to the right and the split stepped with it")
        layout.move(.composerBar, "model", beside: "field")
        XCTAssertEqual(layout.composerItems(beforeField: true), ["model"])
        layout.move(.composerBar, "stop", beside: "plus")
        let visible = layout.composerItems(beforeField: true) + layout.composerItems(beforeField: false)
        XCTAssertEqual(visible, ["model", "plus", "usage", "voice"], "the Stop move is ignored, the order is kept")
    }

    /// The editors never offer a Stop row (D-20261204-015 took the Stop out
    /// of the message bar; the small Stop stays on the working line): the
    /// Stop is dropped from the listed buttons, its labels are gone, and
    /// no Stop control remains in the app.
    func testNoStopRowOrStopControlRemainsInTheEditors() throws {
        let ios = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
        let editor = try String(contentsOf: ios.appendingPathComponent("App/UILayoutEditor.swift"), encoding: .utf8)
        let phoneComposer = try String(contentsOf: ios.appendingPathComponent("App/Features/Chat/ChatComposer.swift"), encoding: .utf8)
        let desktopComposer = try String(contentsOf: ios.appendingPathComponent("App/Desktop/DesktopComposer.swift"), encoding: .utf8)
        XCTAssertFalse(UILayout.Zone.composerBar.items.contains("stop"), "the zone never lists the Stop")
        XCTAssertFalse(editor.contains("ComposerStopControl"), "the round Stop control is gone")
        XCTAssertFalse(editor.contains("\"stop\""), "no Stop label or note remains in the editor")
        XCTAssertFalse(phoneComposer.contains("\"stop\""), "the phone composer draws no Stop")
        XCTAssertFalse(desktopComposer.contains("\"stop\""), "the desktop composer draws no Stop")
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
