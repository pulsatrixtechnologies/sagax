import XCTest
@testable import CompanionCore

/// Each synced preference the phone used to ignore, read and written the way
/// the desktop module does (shared/user-preferences.ts).
final class PersonPreferencesTests: XCTestCase {
    func testPhoneKeepsTheThreadLayoutAndItsHiddenItems() {
        let key = "sagax.interfaceLayout.v1"
        let layout = #"{"version":1,"zones":{"conversationHeader":{"hidden":["duetJump"]}}}"#
        let prefs = SidebarPrefs(values: [key: "duet", UILayout.key: layout])
        XCTAssertEqual(prefs.values[key], "duet")
        XCTAssertTrue(prefs.uiLayout.threadItemHidden("duetJump"))
        XCTAssertFalse(prefs.uiLayout.threadItemHidden("duetNote"))
        XCTAssertNil(SidebarPrefs().values[key])
    }

    // MARK: The record keeps them

    func testTheRecordKeepsThePersonKeysAndReportsTheirChanges() {
        let prefs = SidebarPrefs(values: ["omb-language": "fr", "sagax.botAccent.v1": "1", "not-a-key": "x"])
        XCTAssertEqual(prefs.languageCode, "fr")
        XCTAssertTrue(prefs.botAccent)
        XCTAssertNil(prefs.values["not-a-key"])
        var next = prefs
        next.setReadReceipts(false)
        XCTAssertEqual(next.changedKeys(from: prefs), ["sagax.readReceipts.v1"])
        // a pending change of this phone survives the server's record
        let received = next.receiving(["omb-language": "en"], pending: ["sagax.readReceipts.v1"])
        XCTAssertEqual(received.languageCode, "en")
        XCTAssertEqual(received.values["sagax.readReceipts.v1"], "off")
        XCTAssertFalse(received.botAccent)
    }

    // MARK: Language (R1)

    func testLanguageIsStoredAsTheDesktopCodes() {
        XCTAssertEqual(PersonLanguage.stored(fromApp: "system"), "")
        XCTAssertEqual(PersonLanguage.stored(fromApp: "fr"), "fr")
        XCTAssertEqual(PersonLanguage.stored(fromApp: "pt-BR"), "pt-br")
        let phone = ["en", "fr", "pt-BR"]
        XCTAssertEqual(PersonLanguage.app(fromStored: "", available: phone), "system")
        XCTAssertEqual(PersonLanguage.app(fromStored: "fr", available: phone), "fr")
        XCTAssertEqual(PersonLanguage.app(fromStored: "fr-CA", available: phone), "fr")
        XCTAssertEqual(PersonLanguage.app(fromStored: "pt-br", available: phone), "pt-BR")
        XCTAssertNil(PersonLanguage.app(fromStored: "ja", available: phone), "a language the phone lacks keeps its own")
        var prefs = SidebarPrefs()
        prefs.setLanguageCode("fr")
        XCTAssertEqual(prefs.values["omb-language"], "fr")
    }

    // MARK: Bot accent (R5)

    func testBotAccentIsOnlyOnForOne() {
        var prefs = SidebarPrefs(values: ["sagax.botAccent.v1": "true"])
        XCTAssertFalse(prefs.botAccent)
        prefs.setBotAccent(true)
        XCTAssertEqual(prefs.values["sagax.botAccent.v1"], "1")
        prefs.setBotAccent(false)
        XCTAssertNil(prefs.values["sagax.botAccent.v1"])
    }

    func testBotAccentHoldsContrastOnThePanel() throws {
        let palette = SkinPalette.of(.pulsatrixLight)
        let panel = try XCTUnwrap(SkinColor(css: "#f6f8fb"))
        let yellow = try XCTUnwrap(SkinColor(css: "#facc15"))
        let accented = palette.withBotAccent(yellow, panel: panel)
        let colors = try XCTUnwrap(accented.botAccent)
        XCTAssertGreaterThanOrEqual(BotAccent.contrast(colors.fill, panel), 3)
        XCTAssertGreaterThanOrEqual(BotAccent.contrast(colors.text, panel), 4.5)
        XCTAssertGreaterThanOrEqual(BotAccent.contrast(colors.ink, colors.fill), 4.5)
        XCTAssertEqual(accented.accent, colors.fill)
        XCTAssertEqual(accented.toggleOn, colors.fill, "a desktop skin's switches wear the accent")
        XCTAssertEqual(palette.withBotAccent(nil), palette, "no colour keeps the skin's accent")
        // a colour that already reads stays itself
        let blue = try XCTUnwrap(SkinColor(css: "#1d4ed8"))
        XCTAssertEqual(BotAccent.holdContrast(blue, on: panel, ratio: 3), blue)
    }

    // MARK: HD mascots (R6)

    func testHdMascotsAreOnUnlessOff() {
        XCTAssertTrue(SidebarPrefs().hdMascots)
        var prefs = SidebarPrefs()
        prefs.setHdMascots(false)
        XCTAssertEqual(prefs.values["sagax.hdMascots.v1"], "off")
        XCTAssertFalse(prefs.hdMascots)
        XCTAssertTrue(HdMascots.enabled("maybe"))
    }

    func testStreamRepliesAreOnUnlessOff() {
        XCTAssertTrue(SidebarPrefs().streamReplies)
        var prefs = SidebarPrefs()
        prefs.setStreamReplies(false)
        XCTAssertEqual(prefs.values["sagax.streamReplies.v1"], "off")
        XCTAssertFalse(prefs.streamReplies)
        prefs.setStreamReplies(true)
        XCTAssertEqual(prefs.values["sagax.streamReplies.v1"], "on")
        XCTAssertTrue(SidebarPrefKey.synced.contains("sagax.streamReplies.v1"))
    }

    func testKeepAvatarOnFailureIsOffByDefaultAndSyncsBothChoices() {
        let initial = SidebarPrefs()
        XCTAssertFalse(initial.keepAvatarOnFailure)
        var prefs = initial
        prefs.setKeepAvatarOnFailure(true)
        let key = "sagax.keepAvatarOnFailure.v1"
        XCTAssertEqual(prefs.changedKeys(from: initial), [key])
        XCTAssertEqual(prefs.values[key], "on")
        XCTAssertTrue(initial.receiving(prefs.values, pending: []).keepAvatarOnFailure)
        prefs.setKeepAvatarOnFailure(false)
        XCTAssertEqual(prefs.values[key], "off")
        XCTAssertFalse(prefs.keepAvatarOnFailure)
    }

    // MARK: Suggestions (R7)

    func testSuggestionsHideWithZero() {
        XCTAssertTrue(SidebarPrefs().showSuggestions)
        var prefs = SidebarPrefs()
        prefs.setShowSuggestions(false)
        XCTAssertEqual(prefs.values["sagax.showSuggestions.v1"], "0")
        XCTAssertFalse(prefs.showSuggestions)
    }

    // MARK: Bot panel head

    /// A person who never touched the setting gets the centred head; Left is
    /// stored and read back in the desktop's own words, and travels with the
    /// person's other preferences.
    func testBotPanelHeadIsCentredUnlessLeft() {
        XCTAssertEqual(SidebarPrefs().botPanelHeadAlign, .center)
        XCTAssertNil(SidebarPrefs().values["sagax.botPanelHeadAlign.v1"])
        XCTAssertEqual(BotPanelHeadAlign.parse(nil), .center)
        XCTAssertEqual(BotPanelHeadAlign.parse(""), .center)
        XCTAssertEqual(BotPanelHeadAlign.parse("right"), .center)
        XCTAssertEqual(BotPanelHeadAlign.parse("center"), .center)
        XCTAssertEqual(BotPanelHeadAlign.parse("left"), .left)
        XCTAssertEqual(BotPanelHeadAlign.allCases, [.center, .left])
        XCTAssertEqual(BotPanelHeadAlign.allCases.map(\.label), ["Centered", "Left"])

        var prefs = SidebarPrefs()
        prefs.setBotPanelHeadAlign(.left)
        XCTAssertEqual(prefs.values["sagax.botPanelHeadAlign.v1"], "left")
        XCTAssertEqual(prefs.botPanelHeadAlign, .left)
        XCTAssertEqual(prefs.changedKeys(from: SidebarPrefs()), ["sagax.botPanelHeadAlign.v1"])
        prefs.setBotPanelHeadAlign(.center)
        XCTAssertEqual(prefs.values["sagax.botPanelHeadAlign.v1"], "center")
        XCTAssertEqual(prefs.botPanelHeadAlign, .center)

        XCTAssertEqual(BotPanelHeadAlign.key, "sagax.botPanelHeadAlign.v1")
        XCTAssertTrue(SidebarPrefKey.synced.contains("sagax.botPanelHeadAlign.v1"))
        // a value written by the desktop is read as it stands
        XCTAssertEqual(SidebarPrefs(values: ["sagax.botPanelHeadAlign.v1": "left"]).botPanelHeadAlign, .left)
    }

    func testSuggestionsPutWhatWaitsFirstAndKeepFour() {
        var waiting = BotTask(threadId: "t1", title: "Invoices", createdAt: 1)
        waiting.activity = "waiting-on-you"
        var idle = BotTask(threadId: "t2", title: "Other", createdAt: 1)
        idle.activity = "idle"
        let rows = BotSuggestions.suggestions(
            setup: [BotSetupStep(id: "identity", done: true), BotSetupStep(id: "soul", done: false),
                    BotSetupStep(id: "folder", done: false), BotSetupStep(id: "apps", done: false), BotSetupStep(id: "mystery", done: false)],
            tasks: [waiting, idle],
            waiting: [BotWaitingApproval(threadId: "t1"), BotWaitingApproval(threadId: "t3", openedByName: "Scout")]
        )
        XCTAssertEqual(rows.map(\.id), ["approval:t1", "approval:t3", "setup:soul", "setup:folder"])
        XCTAssertEqual(rows[0].argument, "Invoices")
        XCTAssertEqual(rows[1].subtitle, "%@ is waiting for your answer")
        XCTAssertEqual(rows[2].action, .openSection("soul"))
    }

    // MARK: Read receipts (R8)

    func testReadReceiptsOffIsStoredAsOff() {
        var prefs = SidebarPrefs()
        XCTAssertTrue(prefs.readReceipts)
        prefs.setReadReceipts(false)
        XCTAssertEqual(prefs.values["sagax.readReceipts.v1"], "off")
        prefs.setReadReceipts(true)
        XCTAssertNil(prefs.values["sagax.readReceipts.v1"], "on removes the key, as the desktop does")
    }

    // MARK: Notification sound (R9)

    func testNotificationSoundChoices() {
        XCTAssertEqual(NotificationSoundChoice.parse(nil), .system)
        XCTAssertEqual(NotificationSoundChoice.parse("chime-b"), .chimeB)
        XCTAssertEqual(NotificationSoundChoice.parse("loud"), .system)
        XCTAssertNil(NotificationSoundChoice.system.fileName)
        XCTAssertEqual(NotificationSoundChoice.doubleTick.fileName, "notify-double-tick.caf")
        var prefs = SidebarPrefs()
        prefs.setNotificationSound(.blip)
        XCTAssertEqual(prefs.notificationSound, .blip)
        XCTAssertEqual(NotificationSoundChoice.allCases.map(\.rawValue), ["system", "tick", "double-tick", "chime-a", "chime-b", "blip"])
    }

    func testEveryToneIsBundled() throws {
        let folder = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
            .appendingPathComponent("App")
        guard FileManager.default.fileExists(atPath: folder.path) else { throw XCTSkip("App/ is not next to this package") }
        for choice in NotificationSoundChoice.allCases {
            guard let file = choice.fileName else { continue }
            XCTAssertTrue(FileManager.default.fileExists(atPath: folder.appendingPathComponent(file).path), file)
        }
    }

    // MARK: Automations scope (R11)

    func testRoutineScopeIsKeptPerPerson() {
        var prefs = SidebarPrefs()
        prefs.setRoutineScope(RoutineScopePrefs(scope: .team, teamId: "t-1", status: .failing), for: "Alice@Example.com")
        prefs.setRoutineScope(RoutineScopePrefs(scope: .all), for: "bob")
        XCTAssertEqual(prefs.routineScope(for: "alice@example.com"), RoutineScopePrefs(scope: .team, teamId: "t-1", status: .failing))
        XCTAssertEqual(prefs.routineScope(for: "bob").scope, .all)
        XCTAssertEqual(prefs.routineScope(for: "carol"), RoutineScopePrefs())
        XCTAssertEqual(prefs.routineScope(for: nil), RoutineScopePrefs())
        // the newest last, as the desktop reads age
        XCTAssertEqual(prefs.values["sagax.routineScope.v1"], #"{"alice@example.com":{"scope":"team","status":"failing","teamId":"t-1"},"bob":{"scope":"all"}}"#)
        prefs.setRoutineScope(RoutineScopePrefs(scope: .mine), for: "alice@example.com")
        XCTAssertTrue(prefs.values["sagax.routineScope.v1"]!.hasPrefix(#"{"bob":"#))
    }

    func testRoutineScopeReadsTheDesktopValueAndDropsWhatItCannotRead() {
        let raw = #"{"local":{"scope":"everyone","teamId":"bad id!","status":"paused"},"p1":{"scope":"team","ownerId":"o.1"}}"#
        XCTAssertEqual(RoutineScopePrefs.read(raw, principalId: nil), RoutineScopePrefs(scope: .mine, status: .paused))
        XCTAssertEqual(RoutineScopePrefs.read(raw, principalId: "P1").query, RoutineScopeQuery(scope: .team, ownerId: "o.1"))
        XCTAssertEqual(RoutineScopePrefs.read("not json", principalId: "p1"), RoutineScopePrefs())
    }

    func testRoutineScopeKeepsTwentyPeople() {
        var raw: String?
        for index in 0..<25 { raw = RoutineScopePrefs.write(RoutineScopePrefs(scope: .all), principalId: "p\(index)", over: raw) }
        let object = try? JSONSerialization.jsonObject(with: Data(raw!.utf8)) as? [String: Any]
        XCTAssertEqual(object?.count, 20)
        XCTAssertNil(object?["p4"])
        XCTAssertNotNil(object?["p24"])
    }

    // MARK: Details and threads in the chat (R2, R3)

    func testDetailsFollowTheDesktopToolCallsSwitch() {
        XCTAssertEqual(ActivityDetail.forToolCalls(true), .full)
        XCTAssertEqual(ActivityDetail.forToolCalls(false), .hidden)
        XCTAssertEqual(ActivityDetail.forToolCalls(nil), .hidden, "off by default, as on the desktop")
        XCTAssertNotNil(DesktopConfigChange.feature("showToolCalls", true).body)
    }

    func testThreadsOffDropsThreadReceiptsFromTheChat() {
        var reply = Message(id: "r", role: .bot, kind: .text, at: 1)
        reply.text = "done"
        var receipt = Message(id: "g", role: .bot, kind: .activity, at: 2)
        receipt.tool = ToolActivity(name: "start_thread", ok: true)
        receipt.threadRef = ThreadRef(botId: "b", threadId: "t2", title: "Ship it")
        let shown = transcriptRows([reply, receipt], detail: .full, showThreads: true)
        let hidden = transcriptRows([reply, receipt], detail: .full, showThreads: false)
        XCTAssertEqual(shown.count, 2)
        XCTAssertEqual(hidden.count, 1)
        if case let .message(message)? = hidden.first { XCTAssertEqual(message.id, "r") } else { XCTFail("the reply stays") }
    }
}
