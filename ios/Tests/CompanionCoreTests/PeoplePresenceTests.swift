// The desktop changes of 2026-10-08 that the phone mirrors in its core
// (matrix section 14): presence and labels on people (#167, #172), the
// frames that carry them, the nudge and admin approvals frames (#222,
// #213), the threads location (#210) and the unread dot's own token (#182).
import Foundation
import XCTest
@testable import CompanionCore

final class PeoplePresenceTests: XCTestCase {
    private func frame(_ json: String) throws -> Frame {
        try JSONDecoder().decode(Frame.self, from: Data(json.utf8))
    }

    // MARK: Initials

    func testAnOutsideWritersSuffixIsNoInitial() {
        XCTAssertEqual(People.authorInitials("Eve (Telegram)"), "E")
        XCTAssertEqual(People.authorInitials("Sam Taylor"), "ST")
        XCTAssertEqual(People.authorInitials(""), "?")
    }

    // MARK: Presence

    func testTheListEnablesDotsAndAFrameAboutMeFromOthersIsSkipped() {
        var book = PresenceBook()
        XCTAssertNil(book.entry("pr_ada"), "nothing before the list answers")
        XCTAssertFalse(book.applyFrame(audience: nil, rows: [PresenceRow(principalId: "pr_ada", state: .online)]))

        book.applyList([
            PresenceRow(principalId: "PR_Ada", state: .online, lastSeenAt: 1_000),
            PresenceRow(principalId: "pr_me", state: .away, hidden: true),
        ])
        XCTAssertEqual(book.entry("pr_ada")?.state, .online)
        XCTAssertNil(book.entry("pr_team"), "not a person of the directory")

        // my own real state, then the public copy about me (offline) is ignored
        XCTAssertTrue(book.applyFrame(audience: "PR_ME", rows: [PresenceRow(principalId: "pr_me", state: .online, hidden: true)]))
        XCTAssertFalse(book.applyFrame(audience: nil, rows: [PresenceRow(principalId: "pr_me", state: .offline)]))
        XCTAssertEqual(book.entry("pr_me"), PresenceEntry(state: .online, hidden: true))

        XCTAssertTrue(book.applyFrame(audience: nil, rows: [PresenceRow(principalId: "pr_ada", state: .offline, lastSeenAt: 2_000)]))
        XCTAssertEqual(book.entry("pr_ada"), PresenceEntry(state: .offline, lastSeenAt: 2_000))
        book.reset()
        XCTAssertNil(book.entry("pr_ada"))
    }

    func testLastSeenBuckets() {
        let now = 10 * 86_400_000.0
        XCTAssertEqual(PresenceLastSeen.ago(now - 30_000, now: now), .justNow)
        XCTAssertEqual(PresenceLastSeen.ago(now - 5 * 60_000, now: now), .minutes(5))
        XCTAssertEqual(PresenceLastSeen.ago(now - 2 * 3_600_000 - 1, now: now), .hours(2))
        XCTAssertEqual(PresenceLastSeen.ago(now - 3 * 86_400_000, now: now), .days(3))
        XCTAssertEqual(PresenceLastSeen.ago(now + 9_000, now: now), .justNow, "a clock ahead is not negative")
    }

    func testPresenceRowsDecodeLenientlyAndTheHeartbeatHasAnAcceptedPageId() throws {
        let rows = try JSONDecoder().decode([PresenceRow].self, from: Data(#"[{"principalId":"a","state":"away","lastSeenAt":null},{"principalId":"b","state":"offline","lastSeenAt":12,"hidden":true}]"#.utf8))
        XCTAssertEqual(rows, [PresenceRow(principalId: "a", state: .away), PresenceRow(principalId: "b", state: .offline, lastSeenAt: 12, hidden: true)])
        let page = PresenceHeartbeat.newPageId()
        XCTAssertNotNil(page.range(of: "^[A-Za-z0-9_-]{8,64}$", options: .regularExpression))
        let body = try JSONSerialization.jsonObject(with: JSONEncoder().encode(PresenceHeartbeat(pageId: page, idleMs: 0))) as? [String: Any]
        XCTAssertEqual(body?["kind"] as? String, "web")
        XCTAssertEqual(Set(body?.keys.map { $0 } ?? []), ["pageId", "kind", "idleMs"], "the route is strict")
    }

    // MARK: Labels

    func testLabelsNormalizeAsTheDesktopAndOnlyTheRightPeopleEdit() {
        XCTAssertEqual(try PersonLabel.normalize("  CTO ").get(), "CTO")
        XCTAssertEqual(try PersonLabel.normalize("   ").get(), nil)
        XCTAssertEqual(try PersonLabel.normalize(nil).get(), nil)
        XCTAssertEqual(try PersonLabel.normalize(String(repeating: "é", count: 40)).get()?.count, 40)
        if case .failure(.tooLong) = PersonLabel.normalize(String(repeating: "a", count: 41)) {} else { XCTFail("41 is too long") }
        if case .failure(.oneLine) = PersonLabel.normalize("a\nb") {} else { XCTFail("one line") }

        XCTAssertTrue(PersonLabel.canEdit(personId: "pr_ada", viewerId: "PR_ADA", viewerAdmin: false, managedTeamIds: [], personTeamIds: []))
        XCTAssertTrue(PersonLabel.canEdit(personId: "pr_ada", viewerId: "pr_me", viewerAdmin: true, managedTeamIds: [], personTeamIds: []))
        XCTAssertTrue(PersonLabel.canEdit(personId: "pr_ada", viewerId: "pr_me", viewerAdmin: false, managedTeamIds: ["t1"], personTeamIds: ["t1"]))
        XCTAssertFalse(PersonLabel.canEdit(personId: "pr_ada", viewerId: "pr_me", viewerAdmin: false, managedTeamIds: ["t2"], personTeamIds: ["t1"]))
    }

    func testTheLabelBookFollowsFramesAndClears() throws {
        var book = PersonLabelBook(["PR_Ada": "CTO"])
        XCTAssertEqual(book.label("pr_ada"), "CTO")
        guard case let .personLabel(id, label) = try frame(#"{"kind":"person.label","principalId":"pr_ada","label":null}"#) else {
            return XCTFail("person.label")
        }
        book.set(id, label)
        XCTAssertNil(book.label("pr_ada"))
        book.set("pr_bob", "Dispatch")
        XCTAssertEqual(book.label("PR_BOB"), "Dispatch")
    }

    func testTheDirectoryCarriesLabelsAndTheViewersManagedTeams() throws {
        let json = #"{"people":[{"principalId":"pr_ada","name":"Ada","login":"ada","label":"CTO","teams":[{"id":"t1","manager":false}]}],"teams":[],"viewer":{"principalId":"pr_me","orgRole":"member","managedTeamIds":["t1"]}}"#
        let directory = try JSONDecoder().decode(OrgDirectory.self, from: Data(json.utf8))
        XCTAssertEqual(directory.people.first?.label, "CTO")
        XCTAssertEqual(directory.viewer?.managedTeamIds, ["t1"])
        XCTAssertEqual(directory.viewer?.orgRole, "member")
    }

    // MARK: Frames

    func testPresenceNudgeAndApprovalFramesDecode() throws {
        guard case let .presenceChanged(audience, people) = try frame(#"{"kind":"presence.changed","audience":"pr_me","people":[{"principalId":"pr_me","state":"online","lastSeenAt":5},{"bad":1}]}"#) else {
            return XCTFail("presence.changed")
        }
        XCTAssertEqual(audience, "pr_me")
        XCTAssertEqual(people, [PresenceRow(principalId: "pr_me", state: .online, lastSeenAt: 5)])

        guard case let .nudge(nudge) = try frame(#"{"kind":"nudge","audience":"pr_me","fromId":"pr_bob","fromName":"Bob","at":1000,"open":{"groupId":"g1","threadId":"t1"}}"#) else {
            return XCTFail("nudge")
        }
        XCTAssertEqual(nudge.fromName, "Bob")
        XCTAssertEqual(nudge.open, NudgeFrame.Conversation(groupId: "g1", threadId: "t1"))
        XCTAssertTrue(nudge.isFresh(now: 1000 + 119_000))
        XCTAssertFalse(nudge.isFresh(now: 1000 + 121_000), "a replay older than two minutes does nothing")
        guard case let .nudge(old) = try frame(#"{"kind":"nudge"}"#) else { return XCTFail("bare nudge") }
        XCTAssertTrue(old.isFresh(now: 0), "an older server sends no time")

        guard case let .orgApprovals(approvals) = try frame(#"{"kind":"org.approvals","count":2,"added":[{"requestId":"r1","botName":"Sprout","ownerName":"Alice","tool":"Bash"}]}"#) else {
            return XCTFail("org.approvals")
        }
        XCTAssertEqual(approvals.count, 2)
        XCTAssertEqual(approvals.added.first?.ownerName, "Alice")
    }

    // MARK: Threads location

    func testThreadsLiveInOnePlaceAtATime() {
        XCTAssertEqual(ThreadsLocation.parse(nil), .header)
        XCTAssertEqual(ThreadsLocation.parse("sidebar"), .sidebar)
        XCTAssertEqual(ThreadsLocation.parse("left"), .header)
        XCTAssertEqual(ThreadsPlacement(showThreads: true, location: .header), ThreadsPlacement(inSidebar: false, inHeader: true))
        XCTAssertEqual(ThreadsPlacement(showThreads: true, location: .sidebar), ThreadsPlacement(inSidebar: true, inHeader: false))
        XCTAssertEqual(ThreadsPlacement(showThreads: false, location: .sidebar), ThreadsPlacement(inSidebar: false, inHeader: false))
    }

    // MARK: Unread dot

    func testTheUnreadDotIsNeverTheGreySkinsWhiteAccent() throws {
        // Midnight is the reference design's Sand Dark since #491: its dot is the reference design's
        // bright blue (src/lib/midnight-skin.test.ts), still never the white accent.
        let blues: [String: UInt32] = ["midnight": 0x1884FC, "graphite": 0x3C76F4, "linen": 0x3C76F4]
        for (id, blue) in blues {
            let tokens = try XCTUnwrap(DesktopSkins.tokens(try XCTUnwrap(SkinID(rawValue: id))))
            XCTAssertEqual(tokens.unread, SkinColor(blue), "\(id): a blue dot")
            XCTAssertNotEqual(tokens.unread, tokens.accent, "\(id): not the grey skin's white accent")
        }
        let lagoon = try XCTUnwrap(DesktopSkins.tokens(.lagoon))
        XCTAssertEqual(lagoon.unread, lagoon.accent, "a chromatic skin: its accent")
    }
}

final class AccountRowTests: XCTestCase {
    func testTitleAndPointsFollowTheirSwitches() throws {
        let titleId = try XCTUnwrap(AchievementDefinition.catalog.flatMap(\.rewards).compactMap { reward -> String? in
            if case let .title(id, _) = reward { return id }
            return nil
        }.first)
        var snapshot = try JSONDecoder().decode(AchievementSnapshot.self, from: Data(#"{"points":120,"settings":{"showPoints":true,"title":"\#(titleId)"}}"#.utf8))
        XCTAssertNotNil(AccountRow.title(snapshot), "Show my title is on by default")
        XCTAssertEqual(AccountRow.points(snapshot), 120)
        snapshot.settings.showTitle = false
        snapshot.settings.showPoints = false
        XCTAssertNil(AccountRow.title(snapshot))
        XCTAssertNil(AccountRow.points(snapshot))
        let patch = try JSONSerialization.jsonObject(with: JSONEncoder().encode(AchievementSettingsPatch(showTitle: false))) as? [String: [String: Bool]]
        XCTAssertEqual(patch?["settings"]?["showTitle"], false)
    }
}

final class AttentionTests: XCTestCase {
    private let nudge = NudgeFrame(fromId: "pr_bob", fromName: "Bob", at: 1_000_000, open: .init(groupId: "g1", threadId: "t1"))

    func testAFreshNudgeRingsBuzzesAndNotifiesUnlessTheAppIsInFront() {
        let away = NudgeAttention.decide(nudge, now: 1_000_500, appActive: false, viewingThreadId: nil, settings: .default)
        XCTAssertEqual(away, NudgeAttention(fresh: true, sound: true, haptic: false, notify: true), "in the background: no haptic, a notification")
        let elsewhere = NudgeAttention.decide(nudge, now: 1_000_500, appActive: true, viewingThreadId: "t9", settings: .default)
        XCTAssertEqual(elsewhere, NudgeAttention(fresh: true, sound: true, haptic: true, notify: false), "in front, even another conversation: no banner")
        let looking = NudgeAttention.decide(nudge, now: 1_000_500, appActive: true, viewingThreadId: "t1", settings: .default)
        XCTAssertFalse(looking.notify)
        XCTAssertTrue(looking.haptic)
    }

    func testWillPresentShowsNoBannerWhileTheAppIsActive() {
        XCTAssertFalse(ForegroundNotification.showsSystemBanner(appActive: true, viewingThreadId: "t1", threadId: "t1"))
        XCTAssertFalse(ForegroundNotification.showsSystemBanner(appActive: true, viewingThreadId: "t1", threadId: "t2"))
        XCTAssertFalse(ForegroundNotification.showsSystemBanner(appActive: true, viewingThreadId: nil, threadId: "t1"))
        XCTAssertTrue(ForegroundNotification.showsSystemBanner(appActive: false, viewingThreadId: "t1", threadId: "t1"))
        XCTAssertTrue(ForegroundNotification.showsSystemBanner(appActive: false, viewingThreadId: nil, threadId: "t1"))
    }

    func testAStaleReplayDoesNothingAndSwitchesAreRespected() {
        XCTAssertFalse(NudgeAttention.decide(nudge, now: 1_000_000 + 121_000, appActive: true, viewingThreadId: nil, settings: .default).fresh)
        let quiet = NudgeAttention.decide(nudge, now: 1_000_100, appActive: true, viewingThreadId: nil,
                                          settings: AttentionSettings(nudgeSound: false, nudgeHaptic: false))
        XCTAssertFalse(quiet.sound)
        XCTAssertFalse(quiet.haptic)
        XCTAssertEqual(Attention.badge(4, settings: .default), 4)
        XCTAssertEqual(Attention.badge(4, settings: AttentionSettings(badge: false)), 0)
    }
}

final class ReleaseNotesTests: XCTestCase {
    func testTheLanguagePartVersionsAndSince() throws {
        let note = "Bonjour.\n\n## Nouveautés\n\n* Un\n\n## English\n\n* One"
        XCTAssertEqual(ReleaseNotes.section(note, language: "fr"), "Bonjour.\n\n## Nouveautés\n\n* Un")
        XCTAssertEqual(ReleaseNotes.section(note, language: "pt-BR"), "* One")
        XCTAssertEqual(ReleaseNotes.section("Only one part", language: "en"), "Only one part")
        let catalog = ["0.4.9": "a", "0.4.10": "b", "0.4.2": "c", "0.4.14": "d"]
        XCTAssertEqual(ReleaseNotes.versions(catalog), ["0.4.14", "0.4.10", "0.4.9", "0.4.2"])
        XCTAssertEqual(ReleaseNotes.since("0.4.9", current: "0.4.14", catalog: catalog), ["0.4.14", "0.4.10"])
        XCTAssertEqual(ReleaseNotes.since("0.4.14", current: "0.4.14", catalog: catalog), [])
        // the repository's own notes, when they sit next to this package
        let folder = URL(fileURLWithPath: #filePath).deletingLastPathComponent().deletingLastPathComponent()
            .deletingLastPathComponent().deletingLastPathComponent().appendingPathComponent("docs/releases")
        let real = ReleaseNotes.catalog(in: folder)
        if !real.isEmpty { XCTAssertTrue(real["0.4.14"]?.contains("## English") == true) }
    }

    /// The date comment and an "à la une" block are hidden notes. The page
    /// must not show them: Foundation's Markdown keeps `<!-- -->` as text.
    func testShownNotesHideTheDateAndTheHighlightBlock() {
        let note = """
        <!-- date: 2026-12-10 -->
        Bonjour.

        <!-- une
        title: Les outils
        line: Une ligne.
        line: Une autre.
        image: images/0.9.0/tools.svg
        image-dark: images/0.9.0/tools-dark.svg
        -->

        ## English

        <!-- date: 2026-12-10 -->
        Hello.

        <!-- une
        title: Tools
        line: One line.
        line: Another.
        image: images/0.9.0/tools.svg
        -->
        """
        let french = ReleaseNotes.shown(note, language: "fr")
        XCTAssertFalse(french.contains("<!--"))
        XCTAssertFalse(french.contains("date:"))
        XCTAssertFalse(french.contains("title:"))
        XCTAssertFalse(french.contains("image-dark:"))
        XCTAssertTrue(french.contains("Bonjour."))
        XCTAssertFalse(french.contains("Hello."))
        let english = ReleaseNotes.shown(note, language: "en")
        XCTAssertFalse(english.contains("<!--"))
        XCTAssertFalse(english.contains("date:"))
        XCTAssertFalse(english.contains("title:"))
        XCTAssertFalse(english.contains("image:"))
        XCTAssertTrue(english.contains("Hello."))
        XCTAssertFalse(english.contains("Bonjour."))
    }
}

final class DeadThreadChipTests: XCTestCase {
    func testAGoneThreadHasNoLiveReference() throws {
        let gone = try JSONDecoder().decode(ThreadRef.self, from: Data(#"{"botId":"b","threadId":"t","title":"x","gone":true}"#.utf8))
        XCTAssertNil(gone.live)
        let alive = try JSONDecoder().decode(ThreadRef.self, from: Data(#"{"botId":"b","threadId":"t","title":"x"}"#.utf8))
        XCTAssertEqual(alive.live?.threadId, "t")
    }
}
