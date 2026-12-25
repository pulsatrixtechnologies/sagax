// Settings > Usage > Plan usage (`src/components/PlanUsage.tsx`): each
// signed-in provider's remaining subscription allowance, its 5-hour and
// weekly windows and any extra or per-model windows (GET /api/plan-usage,
// `?refresh=1` asks the providers again). An admin's Settings section.
import Foundation

public struct PlanUsageReport: Decodable, Equatable, Sendable {
    public struct Window: Decodable, Equatable, Sendable {
        public var available: Bool
        public var remainingPercent: Double?
        public var usedPercent: Double?
        public var resetsAt: String?
        /// The short window's length in hours. Absent on the week and on an older server.
        public var hours: Int?

        public init(available: Bool, remainingPercent: Double?, usedPercent: Double?, resetsAt: String?, hours: Int? = nil) {
            self.available = available; self.remainingPercent = remainingPercent; self.usedPercent = usedPercent; self.resetsAt = resetsAt; self.hours = hours
        }
    }

    public struct Extra: Decodable, Equatable, Sendable {
        public var label: String
        public var remainingPercent: Double
        public var usedPercent: Double
        public var resetsAt: String?
        public var window: Window { Window(available: true, remainingPercent: remainingPercent, usedPercent: usedPercent, resetsAt: resetsAt) }
    }

    public struct ModelUsage: Decodable, Equatable, Sendable {
        public var name: String
        public var windows: [Extra]
    }

    public struct Provider: Decodable, Equatable, Sendable, Identifiable {
        public var id: String
        public var name: String
        public var plan: String?
        public var ok: Bool
        public var error: String?
        public var fiveHour: Window
        public var weekly: Window
        public var extra: [Extra]
        public var models: [ModelUsage]?
        /// "windows", "no-windows", "signed-out" or "error" (#1774); an
        /// older server names none (`ok` decides).
        public var state: String?
        public var access: String?
        public var instanceId: String?
        /// The product key ("claude", "codex"). Absent on an older server.
        public var driver: String? = nil
        /// Every instance this row stands for. Absent on an older server.
        public var instanceIds: [String]? = nil

        /// The row's state as the desktop reads it (`legacyState`).
        public var rowState: String { state ?? (ok ? "windows" : (error == nil ? "signed-out" : "error")) }
    }

    public var fetchedAt: String?
    public var providers: [Provider]
}

public enum PlanUsageRules {
    /// The figure beside Usage in the account menu (`usagePercent`,
    /// src/lib/account-menu.ts, the rule since 0.5.7): the HIGHEST of the
    /// person's plans, each read on its weekly window (its 5-hour window when
    /// it reports no weekly one), rounded and held to 0 to 100; nil when no
    /// plan reports one. [M-20261209-044]
    public static func accountMenuPercent(_ report: PlanUsageReport?) -> Int? {
        var best: Int?
        for provider in report?.providers ?? [] where provider.rowState == "windows" {
            let window = provider.weekly.available && provider.weekly.usedPercent != nil ? provider.weekly : provider.fiveHour
            guard window.available, let used = window.usedPercent, used.isFinite else { continue }
            let percent = Int(min(100, max(0, used)).rounded())
            best = max(best ?? percent, percent)
        }
        return best
    }

    /// The pill's named window (`usagePill` / `accountsUsage`): the mean of
    /// every windows row, the fuller of the week and the short session, the
    /// week on a tie. 100 only when the mean is full; a mean under 100 never
    /// rounds up to 100. Nil when no row reports a window.
    public struct MenuWindow: Equatable, Sendable {
        public var kind: String
        public var percent: Int
        public var hours: Int
        public init(kind: String, percent: Int, hours: Int) {
            self.kind = kind; self.percent = percent; self.hours = hours
        }
    }

    public static func menuWindow(_ providers: [PlanUsageReport.Provider]) -> MenuWindow? {
        let rows = providers.filter { $0.rowState == "windows" }
        func mean(_ read: (PlanUsageReport.Provider) -> Double?) -> Double? {
            let values = rows.compactMap(read)
            guard !values.isEmpty else { return nil }
            return values.reduce(0, +) / Double(values.count)
        }
        func shown(_ used: Double?) -> Int? {
            guard let used, used.isFinite else { return nil }
            let clamped = min(100, max(0, used))
            return clamped >= 100 ? 100 : min(99, Int(clamped.rounded()))
        }
        let week = shown(mean { $0.weekly.available ? $0.weekly.usedPercent : nil })
        let session = shown(mean { $0.fiveHour.available ? $0.fiveHour.usedPercent : nil })
        let hours = rows.first { $0.fiveHour.available }?.fiveHour.hours ?? 5
        switch (week, session) {
        case let (week?, session?) where session > week:
            return MenuWindow(kind: "five-hour", percent: session, hours: hours)
        case let (week?, _):
            return MenuWindow(kind: "weekly", percent: week, hours: hours)
        case let (nil, session?):
            return MenuWindow(kind: "five-hour", percent: session, hours: hours)
        default:
            return nil
        }
    }

    public static func menuWindow(_ report: PlanUsageReport?) -> MenuWindow? {
        menuWindow(report?.providers ?? [])
    }

    /// The rows one engine serves. A row with instance ids answers only for those.
    public static func rows(for engine: String, in providers: [PlanUsageReport.Provider]) -> [PlanUsageReport.Provider] {
        providers.filter { provider in
            let ids = (provider.instanceIds?.isEmpty == false ? provider.instanceIds : nil) ?? (provider.instanceId.map { [$0] } ?? [])
            return !engine.isEmpty && ids.contains(engine)
        }
    }

    /// The weekly notice (`weeklyLimitNotice`): the fullest subscription week
    /// at or above 80 for this engine. Nil under the line, or for another engine.
    public static func weeklyNotice(engine: String, providers: [PlanUsageReport.Provider]) -> (name: String, percent: Int)? {
        var best: (name: String, used: Double)?
        for provider in rows(for: engine, in: providers) where provider.access != "api-key" && provider.weekly.available {
            guard let used = provider.weekly.usedPercent, used.isFinite, used >= 80 else { continue }
            if best == nil || used > best!.used { best = (provider.name, used) }
        }
        guard let best else { return nil }
        return (best.name, min(100, Int(best.used.rounded())))
    }

    /// « Resets in 3 days » (`resetsIn`): days from 36 hours, hours from 90
    /// minutes, else minutes, at least one. Nil when the renewal is past.
    public enum ResetSpan: Equatable, Sendable {
        case days(Int), hours(Int), minutes(Int)
    }

    public static func resetSpan(_ resetsAt: String?, now: Date) -> ResetSpan? {
        guard let at = date(resetsAt), at > now else { return nil }
        let hours = at.timeIntervalSince(now) / 3600
        if hours >= 36 { return .days(Int((hours / 24).rounded())) }
        if hours >= 1.5 { return .hours(Int(hours.rounded())) }
        return .minutes(max(1, Int((hours * 60).rounded())))
    }

    /// The hour a blocked limit names in "Continue at {time}". Nil when past.
    public static func continueClock(_ resetsAt: String?, now: Date) -> Date? {
        guard let at = date(resetsAt), at > now else { return nil }
        return at
    }

    /// The clock under an account (`resetClock`, zero minutes omitted):
    /// "4 PM" today, "Mon 9:29 AM" on another day ("16:00", "lun. 09:29" in
    /// French: the clock follows the reader's language). Spaces are
    /// non-breaking.
    public static func resetClock(_ resetsAt: String?, now: Date, calendar: Calendar = .current, locale: Locale = .current) -> String? {
        guard let at = date(resetsAt) else { return nil }
        let formatter = DateFormatter()
        formatter.calendar = calendar
        formatter.timeZone = calendar.timeZone
        let today = calendar.isDate(at, inSameDayAs: now)
        if locale.language.languageCode?.identifier == "en" {
            formatter.locale = Locale(identifier: "en_US")
            formatter.dateFormat = today ? "h:mm a" : "EEE h:mm a"
            return formatter.string(from: at)
                .replacingOccurrences(of: ":00", with: "")
                .replacingOccurrences(of: " ", with: "\u{00a0}")
        }
        formatter.locale = locale
        formatter.setLocalizedDateFormatFromTemplate(today ? "jmm" : "EEEjmm")
        return formatter.string(from: at).replacingOccurrences(of: " ", with: "\u{00a0}")
    }

    /// The fullest window's renewal, the line under the account's name.
    public static func rowReset(_ provider: PlanUsageReport.Provider, now: Date = Date()) -> String? {
        var best: (percent: Double, resetsAt: String?)?
        for window in [provider.fiveHour, provider.weekly] + provider.extra.map(\.window) {
            guard let percent = window.usedPercent else { continue }
            if best == nil || percent >= best!.percent { best = (percent, window.resetsAt) }
        }
        return resetClock(best?.resetsAt, now: now)
    }

    private static func date(_ iso: String?) -> Date? {
        guard let iso else { return nil }
        let full = ISO8601DateFormatter()
        full.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        if let date = full.date(from: iso) { return date }
        return ISO8601DateFormatter().date(from: iso)
    }

    /// `formatResetDistance`: "2d 3h", "4h 10m", "12m", "less than a minute", or nil when past or unknown.
    public static func resetDistance(_ resetsAt: String?, now: Date) -> String? {
        guard let at = date(resetsAt), at > now else { return nil }
        let minutes = Int((at.timeIntervalSince(now) / 60).rounded(.down))
        if minutes < 1 { return String(localized: "less than a minute") }
        let days = minutes / 1440, hours = (minutes % 1440) / 60, mins = minutes % 60
        if days > 0 { return hours > 0 ? "\(days)d \(hours)h" : "\(days)d" }
        if hours > 0 { return mins > 0 ? "\(hours)h \(mins)m" : "\(hours)h" }
        return "\(mins)m"
    }

    /// `usageTone`: danger from 90 % used, warning from 70 %, else success.
    public enum Tone: Equatable, Sendable { case success, warning, danger }
    public static func tone(used: Double) -> Tone {
        used >= 90 ? .danger : used >= 70 ? .warning : .success
    }

    /// `connectedPlanRows` (2026-10-15): only the providers that are connected
    /// and answer. One in error or not signed in is left out, and with none
    /// left the Plan card is not drawn.
    public static func connected(_ report: PlanUsageReport?) -> [PlanUsageReport.Provider] {
        (report?.providers ?? []).filter(\.ok)
    }

    /// `oneRowPerAccount` (desktop, 2026-11-17): the same account listed twice
    /// (two instances on one login, one read failed or has no window, the
    /// other has figures) is one row, the one with figures. Two rows that both
    /// have figures stay two.
    public static func oneRowPerAccount(_ providers: [PlanUsageReport.Provider]) -> [PlanUsageReport.Provider] {
        func key(_ provider: PlanUsageReport.Provider) -> String {
            provider.name.trimmingCharacters(in: .whitespaces).lowercased() + "|" + (provider.access ?? "subscription")
        }
        func hasFigures(_ provider: PlanUsageReport.Provider) -> Bool { provider.rowState == "windows" }
        var rows: [PlanUsageReport.Provider] = []
        for provider in providers {
            if let at = rows.firstIndex(where: { key($0) == key(provider) && (!hasFigures($0) || !hasFigures(provider)) }) {
                if hasFigures(provider) && !hasFigures(rows[at]) {
                    var merged = provider
                    if merged.plan == nil { merged.plan = rows[at].plan }
                    rows[at] = merged
                } else if rows[at].plan == nil {
                    rows[at].plan = provider.plan
                }
            } else {
                rows.append(provider)
            }
        }
        return rows
    }

    /// A deadline that has passed since the report: ask the providers again.
    public static func hasDueReset(_ report: PlanUsageReport, now: Date) -> Bool {
        report.providers.contains { provider in
            guard provider.ok else { return false }
            let stamps = [provider.fiveHour.available ? provider.fiveHour.resetsAt : nil,
                          provider.weekly.available ? provider.weekly.resetsAt : nil]
                + provider.extra.map(\.resetsAt) + (provider.models ?? []).flatMap { $0.windows.map(\.resetsAt) }
            return stamps.contains { stamp in date(stamp).map { $0 <= now } ?? false }
        }
    }
}

public extension CompanionClient {
    /// `GET /api/plan-usage[?refresh=1]`.
    func planUsage(refresh: Bool = false) async throws -> PlanUsageReport {
        var request = try makeRequest("GET", "/api/plan-usage", query: refresh ? [URLQueryItem(name: "refresh", value: "1")] : [])
        request.timeoutInterval = 60
        return try await send(request, as: PlanUsageReport.self)
    }
}
