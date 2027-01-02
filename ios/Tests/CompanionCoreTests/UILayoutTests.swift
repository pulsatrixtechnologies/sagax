import Foundation
import XCTest
@testable import CompanionCore

final class UILayoutTests: XCTestCase {
    func testContextMarkerSurvivesTheNativeBridge() throws {
        func bar(_ layout: UILayout) throws -> [String: Any] {
            let data = Data(try XCTUnwrap(layout.encoded).utf8)
            let root = try JSONSerialization.jsonObject(with: data) as? [String: Any]
            let zones = root?["zones"] as? [String: Any]
            return try XCTUnwrap(zones?["composerBar"] as? [String: Any])
        }
        var layout = UILayout()
        layout.move(.composerBar, "context", beside: "field")
        XCTAssertEqual(try bar(layout)["contextKept"] as? Bool, true)
        layout.toggle(.composerBar, "context")
        XCTAssertEqual(try bar(layout)["contextKept"] as? Bool, true)

        var desktop = UILayout(#"""
        {"version":1,"zones":{"composerBar":{"hidden":[],"left":1,"order":["plus","model","context","voice","usage"],
        "ringPins":{"contextByModel":true},"contextKept":true}}}
        """#)
        desktop.move(.composerBar, "usage", beside: "voice")
        XCTAssertTrue(try bar(desktop)["contextKept"] is NSNull)
    }

    func testContextHasItsOwnSeatAndCanMoveAcrossTheField() throws {
        var layout = UILayout()
        XCTAssertTrue(UILayout.Zone.composerBar.items.contains("context"))
        layout.move(.composerBar, "context", beside: "field")
        let moved = UILayout(try XCTUnwrap(layout.encoded))
        XCTAssertEqual(moved.composerItems(beforeField: true).last, "context")
        layout.toggle(.composerBar, "context")
        XCTAssertEqual(UILayout(layout.encoded).hidden(.composerBar), ["context"])
        XCTAssertTrue(layout.visible(.composerBar).contains("usage"))
    }

    func testTheTwoMeterLayoutsSharePinsButKeepTheirOwnDefaults() throws {
        var layout = UILayout()
        XCTAssertEqual(layout.seatedItems(beforeField: false, in: .composerBar, two: false, editing: true), ["model", "context", "usage", "voice"])
        XCTAssertEqual(layout.seatedItems(beforeField: true, in: .composerBar, two: true), ["plus", "usage"])
        XCTAssertTrue(layout.pairedMeters(two: false))
        layout.move(.composerBar, "usage", beside: "field", two: true)
        let saved = try XCTUnwrap(layout.encoded)
        XCTAssertEqual(UILayout(saved).seatedItems(beforeField: false, in: .composerBar, two: true), ["usage", "model", "context", "voice"])
        layout.reset(.composerBar)
        XCTAssertEqual(layout.seatedItems(beforeField: true, in: .composerBar, two: true), ["plus", "usage"])
    }

    func testLayoutEditsKeepPageBarAndUnknownFields() throws {
        let raw = #"{"version":1,"pageBar":{"person":"ada","shown":["pin"],"order":["pin"]},"future":[null,{"flag":true}],"zones":{"composerBar":{"extra":42},"botPanelButtons":{"left":4},"other":{"data":"keep"}}}"#
        var preferences = SidebarPrefs().receiving([UILayout.key: raw], pending: [])
        var layout = preferences.uiLayout
        layout.toggle(.composerBar, "usage")
        layout.move(.botPanelButtons, "gear", beside: "close")
        layout.reset(.botPanelButtons)
        preferences.setUILayout(layout)
        let saved = try XCTUnwrap(preferences.values[UILayout.key])
        let before = try XCTUnwrap(JSONSerialization.jsonObject(with: Data(raw.utf8)) as? NSDictionary)
        let after = try XCTUnwrap(JSONSerialization.jsonObject(with: Data(saved.utf8)) as? NSDictionary)
        for key in ["pageBar", "future", "zones.other", "zones.composerBar.extra", "zones.botPanelButtons.left"] {
            XCTAssertEqual(after.value(forKeyPath: key) as? NSObject, before.value(forKeyPath: key) as? NSObject)
        }
        XCTAssertEqual(UILayout(saved).hidden(.composerBar), ["usage"])
    }

    func testDuetBarsFollowThePersonAndKeepTheOthers() throws {
        var layout = UILayout(#"{"version":1,"zones":{"composerBar":{"order":["voice"],"hidden":["plus"]},"later":{"order":["x"]}}}"#)
        XCTAssertEqual(layout.duetSides.left, ["menu", "threads", "pods"])
        XCTAssertEqual(layout.duetSides.right, ["apps", "account"])
        layout.move(.duetHeader, "account", beside: "bot")
        XCTAssertEqual(layout.duetSides.left, ["menu", "threads", "pods", "account"])
        layout.toggle(.duetHeader, "bot")
        XCTAssertFalse(layout.duetSides.bot)
        layout.toggle(.duetPlaces, "pages")
        XCTAssertEqual(layout.visible(.duetPlaces), ["conversation", "tasks", "computer"])
        let kept = UILayout(try XCTUnwrap(layout.encoded))
        XCTAssertEqual(kept.hidden(.composerBar), ["plus"])
        XCTAssertTrue(try XCTUnwrap(layout.encoded).contains("later"))
    }

    /// Every button of Duet's top is drawn at its own place in the person's
    /// order: the menu between the apps and the account splits their capsule.
    func testDuetTopDrawsEachButtonAtItsPlace() {
        XCTAssertEqual(UILayout.duetRuns(["menu", "threads", "pods"]), [["menu"], ["threads"], ["pods"]])
        XCTAssertEqual(UILayout.duetRuns(["apps", "account"]), [["apps", "account"]])
        XCTAssertEqual(UILayout.duetRuns(["apps", "menu", "account"]), [["apps"], ["menu"], ["account"]])
        XCTAssertEqual(UILayout.duetRuns(["account", "apps", "menu"]), [["account", "apps"], ["menu"]])
        XCTAssertEqual(UILayout.duetRuns([]), [])

        // a layout saved before the conversation's buttons were listed keeps its order
        var layout = UILayout(#"{"version":1,"zones":{"duetHeader":{"order":["apps","menu","bot","account"],"hidden":[]}}}"#)
        XCTAssertEqual(layout.duetSides.left, ["apps", "menu", "threads", "pods"])
        XCTAssertEqual(layout.duetSides.right, ["account"])
        layout.toggle(.duetHeader, "threads")
        layout.toggle(.duetHeader, "pods")
        XCTAssertEqual(layout.duetSides.left, ["apps", "menu"])
        // the bot hidden: what comes before the capsule stays on the left
        var bare = UILayout()
        bare.toggle(.duetHeader, "bot")
        XCTAssertEqual(bare.duetSides.left, ["menu", "threads", "pods"])
        XCTAssertEqual(bare.duetSides.right, ["apps", "account"])
        bare.move(.duetHeader, "apps", beside: "menu")
        XCTAssertEqual(bare.duetSides.left, ["apps"])
        XCTAssertEqual(bare.duetSides.right, ["menu", "threads", "pods", "account"])
    }

    /// Every part of Duet is in a zone: the parts that stand alone are shown
    /// or hidden, the call's rounds and the drawer's sections also move.
    func testEveryPartOfDuetHidesAndComesBack() throws {
        var layout = UILayout()
        XCTAssertFalse(UILayout.Zone.duetParts.ordered)
        XCTAssertTrue(UILayout.Zone.duetCall.ordered)
        for part in UILayout.Zone.duetParts.items {
            XCTAssertTrue(layout.shows(part), part)
            layout.toggle(.duetParts, part)
            XCTAssertFalse(layout.shows(part), part)
        }
        XCTAssertEqual(layout.visible(.duetParts), [])
        layout.toggle(.duetParts, "dictation")
        XCTAssertTrue(layout.shows("dictation"))
        XCTAssertFalse(UILayout(try XCTUnwrap(layout.encoded)).shows("working"), "the choice is stored")

        layout.move(.duetDrawer, "bots", beside: "topics")
        XCTAssertEqual(layout.visible(.duetDrawer), ["bots", "topics"])
        layout.toggle(.duetDrawer, "topics")
        XCTAssertEqual(layout.visible(.duetDrawer), ["bots"])
        layout.reset(.duetDrawer)
        XCTAssertEqual(layout.visible(.duetDrawer), ["topics", "bots"])
    }

    /// Every round of the call's page hides and moves as the person says.
    func testDuetCallButtonsFollowThePerson() {
        var layout = UILayout()
        XCTAssertEqual(layout.duetCallButtons, ["callMute", "callEnd"])
        layout.move(.duetCall, "callEnd", beside: "callMute")
        XCTAssertEqual(layout.duetCallButtons, ["callEnd", "callMute"])
        layout.toggle(.duetCall, "callEnd")
        XCTAssertEqual(layout.duetCallButtons, ["callMute"], "the call's menu still ends it")
        layout.toggle(.duetParts, "callMenu")
        XCTAssertEqual(layout.duetCallButtons, ["callMute"], "hidden is hidden: no element comes back by itself")
        layout.toggle(.duetCall, "callMute")
        XCTAssertEqual(layout.duetCallButtons, [])
    }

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
        // offers it back, and toggling a listed button never re-adds it.
        var hidden = UILayout(#"{"version":1,"zones":{"composerBar":{"order":["plus","model","voice"],"hidden":["stop","usage"],"left":1}}}"#)
        XCTAssertEqual(hidden.hidden(.composerBar), ["usage"])
        hidden.toggle(.composerBar, "stop")
        XCTAssertEqual(hidden.hidden(.composerBar), ["usage"], "the Stop is not listed: nothing hides or shows it")
        // The bar's other buttons hide and come back, like the web
        // (D-20261127-004): a usage pill hidden in the shared document shows again.
        hidden.toggle(.composerBar, "model")
        XCTAssertEqual(hidden.hidden(.composerBar), ["usage", "model"])
        XCTAssertEqual(hidden.composerItems(beforeField: true), ["plus"])
        XCTAssertEqual(hidden.composerItems(beforeField: false), ["voice"])
        hidden.toggle(.composerBar, "usage")
        // Showing only the plan does not also show the previously hidden context.
        XCTAssertEqual(hidden.hidden(.composerBar), ["model", "context"])
        XCTAssertEqual(hidden.composerItems(beforeField: false), ["voice", "usage"])
        XCTAssertFalse(hidden.encoded!.contains("\"stop\""), "and the Stop does not come back")
    }

    /// The split stays on the last button still known left of the field
    /// (`leftWithoutDropped`, then `composerLeftAfterFill` on the web): with
    /// a leading Stop and a saved left of 3, plus and model stay on the left.
    func testTheSplitAnchorsOnTheLastKnownButtonLeftOfTheField() {
        let stored = UILayout(#"{"version":1,"zones":{"composerBar":{"order":["stop","plus","model","usage","voice"],"hidden":[],"left":3}}}"#)
        XCTAssertEqual(stored.composerItems(beforeField: true), ["plus", "model"])
        XCTAssertEqual(stored.composerItems(beforeField: false), ["usage", "voice"])
        // a hidden button left of the field does not shift the anchor either
        let hidden = UILayout(#"{"version":1,"zones":{"composerBar":{"order":["plus","stop","model","voice"],"hidden":["usage"],"left":3}}}"#)
        XCTAssertEqual(hidden.composerItems(beforeField: true), ["plus", "model"])
        XCTAssertEqual(hidden.composerItems(beforeField: false), ["voice"])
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

    /// The Stop left the message bar (D-20261204-015): the zone never lists
    /// it, so no editor row and no hide option can offer it.
    func testTheComposerZoneNeverListsTheStop() {
        XCTAssertFalse(UILayout.Zone.composerBar.items.contains("stop"), "the zone never lists the Stop")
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
