import XCTest
@testable import CompanionCore

/// The figure beside Usage in the iPad's account menu: the HIGHEST plan, read
/// on its weekly window (src/lib/account-menu.ts `usagePercent`).
final class PlanUsageMenuTests: XCTestCase {
    private func provider(_ id: String, weekly: Double?, fiveHour: Double? = nil, state: String? = "windows") -> PlanUsageReport.Provider {
        func window(_ used: Double?) -> PlanUsageReport.Window {
            PlanUsageReport.Window(available: used != nil, remainingPercent: used.map { 100 - $0 }, usedPercent: used, resetsAt: nil)
        }
        return PlanUsageReport.Provider(id: id, name: id, plan: nil, ok: true, error: nil, fiveHour: window(fiveHour), weekly: window(weekly), extra: [], models: nil, state: state, access: nil, instanceId: nil)
    }

    func testTheHighestPlanWinsOnItsWeeklyWindow() {
        let report = PlanUsageReport(fetchedAt: nil, providers: [provider("a", weekly: 44.4), provider("b", weekly: 61.6, fiveHour: 90)])
        XCTAssertEqual(PlanUsageRules.accountMenuPercent(report), 62)
    }

    func testAPlanWithNoWeeklyWindowReadsItsFiveHourWindow() {
        XCTAssertEqual(PlanUsageRules.accountMenuPercent(PlanUsageReport(fetchedAt: nil, providers: [provider("a", weekly: nil, fiveHour: 12)])), 12)
    }

    func testNoPlanWithAWindowGivesNoFigure() {
        XCTAssertNil(PlanUsageRules.accountMenuPercent(nil))
        XCTAssertNil(PlanUsageRules.accountMenuPercent(PlanUsageReport(fetchedAt: nil, providers: [provider("a", weekly: 50, state: "signed-out")])))
    }

    func testTheFigureIsHeldBetween0And100() {
        XCTAssertEqual(PlanUsageRules.accountMenuPercent(PlanUsageReport(fetchedAt: nil, providers: [provider("a", weekly: 140)])), 100)
    }

    /// The menu's written figure is the pill's mean, not the highest plan
    /// (`accountsUsage`): week 86 and 44 is "wk 65%", fuller than the session.
    func testTheMenuNamesTheMeanOfEveryAccount() {
        let claude = named("claude", "Claude", "claude", weekly: 86, fiveHour: 22, hours: 5)
        let codex = named("codex", "ChatGPT", "codex", weekly: 44, fiveHour: 60, hours: 5)
        let window = PlanUsageRules.menuWindow(PlanUsageReport(fetchedAt: nil, providers: [claude, codex]))
        XCTAssertEqual(window, PlanUsageRules.MenuWindow(kind: "weekly", percent: 65, hours: 5))
    }

    func testTheChatBarNamesOnlyTheEngineItRunsOn() {
        let claude = named("claude", "Claude", "claude", weekly: 86, fiveHour: 22, hours: 5)
        let codex = named("codex", "ChatGPT", "codex", weekly: 44, fiveHour: 60, hours: 5)
        let rows = [claude, codex]
        let window = PlanUsageRules.menuWindow(PlanUsageRules.rows(for: "claude", in: rows))
        XCTAssertEqual(window, PlanUsageRules.MenuWindow(kind: "weekly", percent: 86, hours: 5))
        XCTAssertEqual(PlanUsageRules.weeklyNotice(engine: "claude", providers: rows)?.name, "Claude")
        XCTAssertEqual(PlanUsageRules.weeklyNotice(engine: "claude", providers: rows)?.percent, 86)
        XCTAssertNil(PlanUsageRules.weeklyNotice(engine: "codex", providers: rows))
    }

    func testAMeanUnder100NeverRoundsTo100() {
        let window = PlanUsageRules.menuWindow([provider("a", weekly: 99.6)])
        XCTAssertEqual(window?.percent, 99)
    }

    func testResetsInUsesDaysHoursThenMinutes() {
        let now = Date(timeIntervalSince1970: 1_700_000_000)
        XCTAssertEqual(PlanUsageRules.resetSpan(iso(now.addingTimeInterval(3.2 * 24 * 3600)), now: now), .days(3))
        XCTAssertEqual(PlanUsageRules.resetSpan(iso(now.addingTimeInterval(4 * 3600)), now: now), .hours(4))
        XCTAssertEqual(PlanUsageRules.resetSpan(iso(now.addingTimeInterval(50)), now: now), .minutes(1))
        XCTAssertNil(PlanUsageRules.resetSpan(iso(now.addingTimeInterval(-60)), now: now))
        XCTAssertNotNil(PlanUsageRules.continueClock(iso(now.addingTimeInterval(3600)), now: now))
        XCTAssertNil(PlanUsageRules.continueClock(iso(now.addingTimeInterval(-60)), now: now))
    }

    /// "4 PM" today, "Mon 9:29 AM" on another day. Zero minutes are dropped.
    func testTheAccountClockOmitsZeroMinutesAndNamesAnotherDay() {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(secondsFromGMT: 0)!
        let now = ISO8601DateFormatter().date(from: "2026-12-11T12:00:00Z")!
        XCTAssertEqual(PlanUsageRules.resetClock("2026-12-11T16:00:00Z", now: now, calendar: calendar, locale: Locale(identifier: "en_US")), "4\u{00a0}PM")
        XCTAssertEqual(PlanUsageRules.resetClock("2026-12-14T09:29:00Z", now: now, calendar: calendar, locale: Locale(identifier: "en_US")), "Mon\u{00a0}9:29\u{00a0}AM")
        // a French reader gets the 24-hour clock
        let french = PlanUsageRules.resetClock("2026-12-11T16:00:00Z", now: now, calendar: calendar, locale: Locale(identifier: "fr_CA"))
        XCTAssertEqual(french?.hasPrefix("16"), true, french ?? "")
        XCTAssertEqual(french?.contains("PM"), false, french ?? "")
    }

    private func named(_ id: String, _ name: String, _ driver: String, weekly: Double, fiveHour: Double, hours: Int) -> PlanUsageReport.Provider {
        var row = provider(id, weekly: weekly, fiveHour: fiveHour)
        row.name = name
        row.driver = driver
        row.instanceId = id
        row.instanceIds = [id]
        row.access = "subscription"
        row.fiveHour.hours = hours
        return row
    }

    private func iso(_ date: Date) -> String {
        ISO8601DateFormatter().string(from: date)
    }
}
