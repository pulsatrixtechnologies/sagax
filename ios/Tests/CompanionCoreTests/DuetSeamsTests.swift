import Foundation
@testable import CompanionCore
import XCTest

/// Where Duet's own screens meet the conversation (#10680): what the call
/// page covers stays reachable, and what steps aside comes back. The rules
/// are in the package; the views live in the app target, so the rest reads
/// its sources, as PhoneBotPanelLayoutTests does.
final class DuetSeamsTests: XCTestCase {
    private func source(_ path: String) throws -> String {
        let ios = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
        return try String(contentsOf: ios.appendingPathComponent(path), encoding: .utf8)
    }

    /// The source between two marks, the first one included.
    private func part(_ text: String, from start: String, to end: String) throws -> String {
        let begin = try XCTUnwrap(text.range(of: start), "\(start) is gone")
        let stop = try XCTUnwrap(text.range(of: end, range: begin.upperBound..<text.endIndex), "\(end) is gone")
        return String(text[begin.lowerBound..<stop.lowerBound])
    }

    // MARK: - An approval during a call

    private func entry(_ id: String, folded: [PinnedWaitingEntry] = []) throws -> PinnedWaitingEntry {
        let json = #"{"id":"m-\#(id)","role":"bot","kind":"options","at":1,"card":{"title":"Approve?","subtitle":"ls","options":["Allow","Deny"],"requestId":"\#(id)","tool":"Bash"}}"#
        let message = try JSONDecoder().decode(Message.self, from: Data(json.utf8))
        let item = WaitingItem(id: id, kind: "approval", botId: "b", botName: "Ada", threadId: "t", messageId: message.id, at: 1, title: "ls", options: ["Allow", "Deny"], threadTitle: nil)
        var entry = PinnedWaitingEntry(item: item, message: message)
        entry.folded = folded
        return entry
    }

    /// A card the call page covers is out of view though the thread still
    /// reports it visible: it is offered, the folded ones too.
    func testACardUnderTheCallPageIsOutOfView() throws {
        let entries = [try entry("new", folded: [try entry("old")]), try entry("elsewhere")]
        let thread: Set<String> = ["t:new", "t:old"]
        XCTAssertEqual(PinnedWaiting.outOfView(entries, inThread: thread, visible: ["t:new"]).map(\.id), ["t:old"])
        XCTAssertEqual(PinnedWaiting.outOfView(entries, inThread: thread, visible: []).map(\.id), ["t:new", "t:old"], "during a call nothing in the thread is in view")
    }

    func testTheCallPageOpensTheApprovalItCovers() throws {
        let dock = try source("App/Features/Chat/ChatApprovalDock.swift")
        XCTAssertTrue(dock.contains("private var approvalsInView: Set<String> { showsDuetCall ? [] : visibleApprovalIds }"))
        XCTAssertEqual(dock.components(separatedBy: "visibleApprovalIds").count - 1, 1, "every reader goes through approvalsInView")
        let voice = try source("App/Duet/DuetVoice.swift")
        let notes = try part(voice, from: "struct DuetCallNotes: View {", to: "extension CallBarPanel")
        XCTAssertTrue(notes.contains("duet-call-approval"))
        XCTAssertTrue(notes.contains("ApprovalDock(chat: chat, approvals: approvals, inline: true)"), "the whole card, with its answers")
        XCTAssertTrue(voice.contains("approvals: duetCallApprovals"))
    }

    // MARK: - The turn's Stop

    func testTheStopIsInTheBarOnlyWhileItsRoundIsDrawn() {
        XCTAssertTrue(DuetRules.stopsInBar(typed: false, onCall: false, recording: false, tucked: false))
        XCTAssertFalse(DuetRules.stopsInBar(typed: true, onCall: false, recording: false, tucked: false), "the round sends")
        XCTAssertFalse(DuetRules.stopsInBar(typed: false, onCall: true, recording: false, tucked: false), "the round hangs up")
        XCTAssertFalse(DuetRules.stopsInBar(typed: false, onCall: false, recording: true, tucked: false), "a voice note takes the bar")
        XCTAssertFalse(DuetRules.stopsInBar(typed: false, onCall: false, recording: false, tucked: true), "an answer is written in a card")
    }

    func testAStopStandsThroughoutATurn() throws {
        let composer = try source("App/Features/Chat/ChatComposer.swift")
        XCTAssertTrue(composer.contains("trailingVoice || stopWithoutVoice) && !showsDuetCall"), "the voice button hidden, the round comes for the turn")
        let screen = try source("App/ChatView.swift")
        XCTAssertTrue(screen.contains("_ = duetTyped\n        guard duetStop == nil else { return nil }"), "words typed: the thread takes the Stop at once")
        let chrome = try source("App/ChatChrome.swift")
        XCTAssertTrue(chrome.contains("blocked && (canSend || !(onCall || stop != nil))"), "a blocked bot can still be stopped")
    }

    // MARK: - The keyboard

    /// The bars leave a moment after the keyboard shows. A keyboard gone
    /// before that moment cancels it, or the bars would stay away.
    func testAKeyboardThatLeavesAtOnceBringsTheBarsBack() throws {
        let typing = try part(try source("App/ChatView.swift"), from: "typing: { up in", to: "// Long markdown replies")
        let cancel = try XCTUnwrap(typing.range(of: "duetKeyboardRise?.cancel()"))
        let rise = try XCTUnwrap(typing.range(of: "if up {"))
        XCTAssertLessThan(cancel.lowerBound, rise.lowerBound, "both ways cancel the pending one")
        XCTAssertTrue(typing.contains("duetKeyboardRise = Task {"))
        XCTAssertTrue(typing.contains("if !Task.isCancelled, !composerFocused"), "a cancelled sleep returns early: it must not act")
    }

    // MARK: - Who is looking

    /// A Primary Bot the fleet shows is the viewer's until the server says
    /// otherwise. Named before the account was read, the viewer was the
    /// server's owner, their own bots someone else's, and the page that asks
    /// for a Primary Bot covered a first screen that had one.
    func testTheViewerIsNotNamedBeforeTheServerSaidWhoLooks() throws {
        let holder = try JSONDecoder().decode(Bot.self, from: Data("""
        {"id":"atlas","threadId":"t","name":"Atlas","title":"","description":"","notifications":true,"color":"blue","unread":false,
         "modelSelection":{"instanceId":"engine","model":"default"},"createdAt":0,"chiefOfStaff":true,"ownerUserId":"pr_ada"}
        """.utf8))
        guard case .ready = DuetRules.primary(in: [holder], loaded: true, viewerId: nil, last: nil) else {
            return XCTFail("nobody named yet: the fleet's Primary Bot is shown")
        }
        guard case .ready = DuetRules.primary(in: [holder], loaded: true, viewerId: "pr_ada", last: nil) else {
            return XCTFail("the viewer's own Primary Bot")
        }
        guard case .missing = DuetRules.primary(in: [holder], loaded: true, viewerId: "local-owner", last: nil) else {
            return XCTFail("named as the server's owner, the viewer has no Primary Bot: the wrong name must not be given early")
        }
        let gate = try source("App/Duet/DuetGate.swift")
        let load = try part(gate, from: "func load(_ session: Session) async {", to: "func primary(_ session: Session) -> DuetPrimary {")
        XCTAssertFalse(load.contains("viewerId = \"local-owner\""), "no name is given before the server's answer")
        let account = try XCTUnwrap(load.range(of: "await session.loadAccount()"))
        let named = try XCTUnwrap(load.range(of: "viewerId = config == nil ? session.roomViewer.actorId"))
        XCTAssertLessThan(account.lowerBound, named.lowerBound, "the account is read before it names the viewer")
    }

    // MARK: - The places

    /// What a place of the bar opens is the conversation's own state, never
    /// something inside the condition that takes the bar away for a keyboard
    /// (#8708, #8709): a field touched in the place took the place with it.
    func testAPlaceIsHeldOutsideTheBarThatLeavesForAKeyboard() throws {
        let bar = try source("App/Duet/DuetBar.swift")
        let shows = try part(bar, from: "var showsDuetPlaces: Bool {", to: "/// The space under the message bar.")
        // (`.duetPlaces`, the zone of the bar, is read there: only the state of what is open must not be)
        for state in ["duetPlace =", "duetPlace !", "duetPlace)", "showingDuetComputer"] {
            XCTAssertFalse(shows.contains(state), "the bar being there says nothing of what is open")
        }
        let host = try source("App/Duet/DuetPlaceHost.swift")
        let layer = try part(host, from: "var duetPlaceLayer: some View {", to: "/// The message a file came in")
        XCTAssertFalse(layer.contains("showsDuetPlaces"), "a place does not live in the bar's condition")
        XCTAssertFalse(layer.contains("duetTyping"), "a keyboard does not close a place")
        let screen = try source("App/ChatView.swift")
        XCTAssertTrue(screen.contains("@State var duetPlace: DuetPlaceID?"), "held by the conversation")
        XCTAssertTrue(screen.contains("            duetPlaceLayer\n            duetPlusSheet"), "in the layer the screen already has")
        XCTAssertTrue(screen.contains(".themedFullScreenCover(isPresented: $showingDuetComputer) { duetComputerCover }"),
                      "the computers open beside the screen's other covers")
        let places = try part(bar, from: "func duetPlaceItems(_ home: DuetHome) -> [DuetPlace] {", to: "@ViewBuilder\n    var duetPlaces")
        XCTAssertTrue(places.contains("openDuetPlace(.tasks)"))
        XCTAssertTrue(places.contains("openDuetPlace(.pages)"))
        XCTAssertTrue(places.contains("openDuetComputer()"))
        XCTAssertFalse(places.contains("showingPanel"), "Pages no longer opens the bot's library panel")
        XCTAssertFalse(places.contains("openUpdates"), "Tasks no longer opens Updates")
    }

    /// A place stands between the conversation's own header and its own bar:
    /// one rule for what the person hid or moved there, no copy of either.
    func testAPlaceDrawsDuetsOwnHeaderAndBar() throws {
        let host = try source("App/Duet/DuetPlaceHost.swift")
        XCTAssertTrue(host.contains("DuetHeader(home: home, title: title"))
        XCTAssertTrue(host.contains("DuetPlaces(progress: fold, places: duetPlaceItems(home), selected: selected"))
        for page in ["App/Duet/DuetTasksPage.swift", "App/Duet/DuetPagesPage.swift"] {
            let text = try source(page)
            XCTAssertTrue(text.contains("frame.top("), "\(page): the header it is given")
            XCTAssertTrue(text.contains("frame.places("), "\(page): the bar it is given")
            XCTAssertFalse(text.contains("DuetMenuGlyph"), "\(page): no menu button of its own")
            XCTAssertFalse(text.contains("HomeAccountButton"), "\(page): no account capsule of its own")
            // the keyboard itself moves the bar, never a field's focus, which outlived its keyboard
            XCTAssertTrue(text.contains(".modifier(DuetKeyboardWatch(up: $keyboardUp))"), "\(page): reads the keyboard")
        }
        let bar = try source("App/Duet/DuetBar.swift")
        let own = try part(bar, from: "var duetPlaces: some View {", to: "// MARK: +")
        XCTAssertTrue(own.contains("if duetPlace == nil {"), "under a place the conversation's own bar is gone, not hidden: nothing of it is left to touch")
        let header = try source("App/Duet/DuetHeader.swift")
        XCTAssertTrue(header.contains("prefs.uiLayout.shows(\"placeTitle\", in: .duetPlaceParts)"), "the place's name hides in Customize")
    }

    // MARK: - The drawer

    func testAPullTheSystemTakesAwayLeavesNoHalfOpenDrawer() {
        var pull = DuetDrawerPull()
        XCTAssertEqual(pull.moved(by: 0.3, from: 0), 0.3)
        XCTAssertEqual(pull.moved(by: 0.4, from: 0.3), 0.4, "measured from where the finger came down")
        XCTAssertEqual(pull.interrupted(at: 0.4), false)
        XCTAssertFalse(pull.active)
        XCTAssertNil(pull.ended(by: 1), "settled once")
        // the next pull starts from where the drawer is, not from the old one
        XCTAssertEqual(pull.moved(by: -0.2, from: 1), 0.8)
        XCTAssertEqual(pull.interrupted(at: 0.8), true)
    }

    func testAPullEndsWhereTheFingerWasGoing() {
        var pull = DuetDrawerPull()
        _ = pull.moved(by: 0.2, from: 0)
        XCTAssertEqual(pull.ended(by: 0.9), true)
        XCTAssertNil(pull.interrupted(at: 0.2), "the end was already heard")
        _ = pull.moved(by: -0.1, from: 1)
        XCTAssertEqual(pull.ended(by: -0.8), false)
    }

    func testTheShellHearsAnInterruptedPull() throws {
        let shell = try source("App/Duet/DuetShell.swift")
        XCTAssertTrue(shell.contains("@GestureState private var pulling"))
        XCTAssertTrue(shell.contains(".updating($pulling)"))
        XCTAssertTrue(shell.contains("settle(pull.interrupted(at: Double(drawer.progress)))"))
    }
}
