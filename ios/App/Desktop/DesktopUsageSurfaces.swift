// iPad L9: the usage surfaces the Mac draws from one plan report
// (UsagePill, UsageAccountsDetail, PlanUsage's CombinedMeter, UsageBreakdown).
// A report with no window leaves the composer slot empty, so a capture
// without the parity fixture is unchanged. [M-20261209-044]
import SwiftUI
import CompanionCore

enum DesktopUsageCopy {
    /// Fills `%@` left to right. The catalog key is the English sentence, and
    /// a trailing percent stays a percent (String(format:) would eat it).
    static func fill(_ key: String, _ values: [CustomStringConvertible]) -> String {
        var text = AppStrings.localized(key)
        for value in values {
            guard let range = text.range(of: "%@") else { break }
            text.replaceSubrange(range, with: String(describing: value))
        }
        return text
    }

    static func windowFigure(_ window: PlanUsageRules.MenuWindow) -> String {
        if window.kind == "weekly" { return fill("wk %@%", [window.percent]) }
        return fill("%@h %@%", [window.hours, window.percent])
    }

    static func resets(_ span: PlanUsageRules.ResetSpan) -> String {
        switch span {
        case let .days(count): return fill("Resets in %@ days", [count])
        case let .hours(count): return fill("Resets in %@ hours", [count])
        case let .minutes(count): return fill("Resets in %@ min", [count])
        }
    }

    static func money(_ usd: Double) -> String {
        usd.formatted(.currency(code: "USD").precision(.fractionLength(usd > 0 && usd < 0.01 ? 3 : 2)))
    }

    static func share(_ ratio: Double) -> String {
        let digits = ratio >= 0.01 ? 0 : 1
        return ratio.formatted(.percent.precision(.fractionLength(digits)))
    }
}

enum DesktopUsageColors {
    /// `--usage-s1` … `--usage-s6` (src/styles.css). Slot order, not sorted.
    static func series(_ index: Int, dark: Bool) -> Color {
        let darks = [(0x39, 0x87, 0xE5), (0xD9, 0x59, 0x26), (0x19, 0x9E, 0x70), (0xC9, 0x85, 0x00), (0xD5, 0x51, 0x81), (0x90, 0x85, 0xE9)]
        let lights = [(0x2A, 0x78, 0xD6), (0xEB, 0x68, 0x34), (0x1B, 0xAF, 0x7A), (0xED, 0xA1, 0x00), (0xE8, 0x7B, 0xA4), (0x62, 0x50, 0xD6)]
        let row = (dark ? darks : lights)[index % 6]
        return Color(.sRGB, red: Double(row.0) / 255, green: Double(row.1) / 255, blue: Double(row.2) / 255)
    }
}

/// What one account row says. The product name leads; a name that is not the
/// product ("ChatGPT" on the Codex driver) is the quiet line under it.
enum DesktopUsageAccount {
    private static let products = ["claude": "Claude", "codex": "Codex", "grok": "Grok"]

    static func parts(_ provider: PlanUsageReport.Provider) -> (title: String, account: String) {
        let raw = provider.name.trimmingCharacters(in: .whitespaces)
        guard let product = provider.driver.flatMap({ products[$0] }) else { return (raw, "") }
        let lead = product.lowercased()
        let lower = raw.lowercased()
        if lower == lead { return (product, "") }
        if lower.hasPrefix(lead + " ") { return (product, String(raw.dropFirst(product.count)).trimmingCharacters(in: .whitespaces)) }
        return (product, raw)
    }
}

// MARK: - Composer pill

/// The usage slot in the message bar. Empty (zero width) until a window
/// exists, which is how the bar is captured without the fixture.
struct DesktopComposerUsageSlot: View {
    @Environment(\.desktopTheme) private var theme
    @EnvironmentObject private var session: Session
    @EnvironmentObject private var shell: DesktopShellModel
    var bot: Bot?
    var contextPercent: Int?
    @State private var open = false

    private var engine: String { bot?.currentTaskModelSelection.instanceId ?? "" }

    private var accounts: [PlanUsageReport.Provider] {
        #if DEBUG
        if let report = DemoMeters.report { return PlanUsageRules.rows(for: engine, in: report.providers) }
        #endif
        return PlanUsageRules.rows(for: engine, in: shell.planReport?.providers ?? []).filter { $0.rowState == "windows" }
    }

    var body: some View {
        if let window = PlanUsageRules.menuWindow(accounts) {
            pill(window)
                .overlay(alignment: .topTrailing) {
                    if open {
                        // The + menu's trick: a zero-high frame on the pill's
                        // top edge, so the detail hangs above the bar.
                        detail(window)
                            .fixedSize(horizontal: false, vertical: true)
                            .frame(width: 400, height: 0, alignment: .bottom)
                            .offset(y: -6)
                    }
                }
                .task { await openForParity() }
        } else {
            Group {
                if let contextPercent { ContextIndicator(percent: contextPercent) }
                else { Color.clear.frame(width: 0, height: 28) }
            }
                .task { await shell.refreshAccountUsage(session) }
        }
    }

    private func pill(_ window: PlanUsageRules.MenuWindow) -> some View {
        let warning = window.percent >= 75
        return Button { open.toggle() } label: {
            HStack(spacing: 6) {
                DesktopUsageCircles(
                    week: weekShare, session: sessionShare, context: contextPercent.map { Double($0) },
                    weekTone: tone(weekShare), sessionTone: tone(sessionShare), contextTone: theme.inkSecondary
                )
                Text(verbatim: DesktopUsageCopy.windowFigure(window))
                    .font(theme.font(12))
                    .foregroundStyle(warning ? theme.warning : theme.inkSecondary)
            }
            .padding(.horizontal, 8)
            .frame(height: 24)
            .background(open ? theme.hover : Color.clear, in: Capsule())
            .overlay(Capsule().strokeBorder(theme.hairline.opacity(0.4), lineWidth: 1))
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier("desktop-composer.usage")
    }

    private var weekShare: Double? { mean { $0.weekly.available ? $0.weekly.usedPercent : nil } }
    private var sessionShare: Double? { mean { $0.fiveHour.available ? $0.fiveHour.usedPercent : nil } }

    private func mean(_ read: (PlanUsageReport.Provider) -> Double?) -> Double? {
        let values = accounts.compactMap(read)
        guard !values.isEmpty else { return nil }
        return values.reduce(0, +) / Double(values.count)
    }

    private func tone(_ used: Double?) -> Color {
        guard let used else { return theme.inkSecondary }
        return used >= 75 ? theme.warning : theme.inkSecondary
    }

    private func detail(_ window: PlanUsageRules.MenuWindow) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            DesktopUsageAccountsTable(accounts: accounts, serving: engine)
            // The Mac draws the weekly sentence here only when the serving
            // engine has no plan row and is near a hard limit. A row with a
            // window, which is this report, leaves the table alone.
        }
        .padding(6)
        .frame(width: 400, alignment: .leading)
        .background(theme.elevated, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 16, style: .continuous).strokeBorder(theme.ink.opacity(theme.dark ? 0.10 : 0.12), lineWidth: 1))
        .accessibilityIdentifier("desktop-composer.usage-detail")
    }

    @MainActor
    private func openForParity() async {
        if shell.planReport == nil { await shell.refreshAccountUsage(session) }
        #if DEBUG
        if let screen = ParityLaunch.current?.iPadScreen, screen == .usageDetail || screen == .limitNotice {
            open = true
        }
        #endif
    }
}

struct DesktopUsageCircles: View {
    var week: Double?
    var session: Double?
    var context: Double?
    var weekTone: Color
    var sessionTone: Color
    var contextTone: Color

    var body: some View {
        Canvas { context, size in
            let scale = size.width / 24
            let radii: [CGFloat] = [10, 6.6, 3.2]
            let values = [week, session, self.context]
            let tones = [weekTone, sessionTone, contextTone]
            let center = CGPoint(x: size.width / 2, y: size.height / 2)
            for index in 0..<3 {
                let radius = radii[index] * scale
                let box = CGRect(x: center.x - radius, y: center.y - radius, width: radius * 2, height: radius * 2)
                context.stroke(Path(ellipseIn: box), with: .color(tones[index].opacity(0.25)), lineWidth: 2.2 * scale)
                let share = min(100, max(0, values[index] ?? 0)) / 100
                guard share > 0 else { continue }
                var arc = Path()
                arc.addArc(center: center, radius: radius, startAngle: .degrees(-90), endAngle: .degrees(-90 + 360 * share), clockwise: false)
                context.stroke(arc, with: .color(tones[index]), style: StrokeStyle(lineWidth: 2.2 * scale, lineCap: .round))
            }
        }
        .frame(width: 20, height: 20)
        .accessibilityHidden(true)
    }
}

// MARK: - Accounts table

struct DesktopUsageAccountsTable: View {
    @Environment(\.desktopTheme) private var theme
    var accounts: [PlanUsageReport.Provider]
    var serving: String? = nil

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack {
                Text(verbatim: DesktopUsageCopy.fill("Available accounts", []))
                    .font(theme.font(13, .semibold))
                    .foregroundStyle(theme.ink)
                Spacer(minLength: 8)
                Text(verbatim: DesktopUsageCopy.fill("%@ of %@", [accounts.count, accounts.count]))
                    .font(theme.font(13))
                    .foregroundStyle(theme.inkSecondary)
            }
            .padding(.horizontal, 8)
            .padding(.vertical, 4)
            HStack(spacing: 0) {
                Spacer(minLength: 0)
                Text(verbatim: DesktopUsageCopy.fill("%@h", [5]))
                    .frame(width: 56, alignment: .trailing)
                Text("Week")
                    .frame(width: 56, alignment: .trailing)
            }
            .font(theme.font(12))
            .foregroundStyle(theme.inkSecondary)
            .padding(.horizontal, 4)
            .padding(.vertical, 6)
            ForEach(accounts) { account in
                row(account)
            }
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("desktop-usage.accounts")
    }

    private func row(_ account: PlanUsageReport.Provider) -> some View {
        let parts = DesktopUsageAccount.parts(account)
        let serves = serving == account.instanceId || (account.instanceIds ?? []).contains(serving ?? "\u{0}")
        return HStack(alignment: .center, spacing: 0) {
            HStack(alignment: .center, spacing: 6) {
                Circle().fill(serves ? theme.accent : theme.inkTertiary).frame(width: 6, height: 6)
                VStack(alignment: .leading, spacing: 2) {
                    HStack(spacing: 6) {
                        Text(verbatim: parts.title).font(theme.font(13, .semibold)).foregroundStyle(theme.ink).lineLimit(1)
                        if let plan = account.plan, !plan.isEmpty {
                            Text(verbatim: plan)
                                .font(theme.font(12))
                                .foregroundStyle(theme.inkSecondary)
                                .padding(.horizontal, 4)
                                .background(theme.hover, in: RoundedRectangle(cornerRadius: 2, style: .continuous))
                        }
                    }
                    Text(verbatim: subtitle(account, parts: parts))
                        .font(theme.font(12))
                        .foregroundStyle(theme.inkSecondary)
                        .lineLimit(1)
                }
            }
            Spacer(minLength: 8)
            meter(account.fiveHour.usedPercent)
            meter(account.weekly.usedPercent)
        }
        .padding(.horizontal, 8)
        .padding(.vertical, 6)
        .background(serves ? theme.selected.opacity(0.35) : Color.clear)
        .overlay(alignment: .top) { Rectangle().fill(theme.hairline.opacity(0.55)).frame(height: 1) }
    }

    private func subtitle(_ account: PlanUsageReport.Provider, parts: (title: String, account: String)) -> String {
        let name = parts.account.isEmpty ? AppStrings.localized("This engine") : parts.account
        guard let clock = PlanUsageRules.rowReset(account) else { return name }
        return name + " · " + DesktopUsageCopy.fill("Resets %@", [clock])
    }

    private func meter(_ used: Double?) -> some View {
        let shown = used.map { Int(min(100, max(0, $0)).rounded()) }
        return VStack(alignment: .trailing, spacing: 2) {
            if let shown {
                Text(verbatim: DesktopUsageCopy.fill("%@%", [shown]))
                    .font(theme.font(13, .semibold))
                    .foregroundStyle(theme.ink)
                Capsule().fill(theme.inkSecondary.opacity(0.25)).frame(width: 48, height: 2)
                    .overlay(alignment: .leading) {
                        Capsule().fill(shown >= 75 ? theme.warning : theme.inkSecondary).frame(width: 48 * CGFloat(shown) / 100)
                    }
            } else {
                Text("-").font(theme.font(13)).foregroundStyle(theme.inkTertiary)
            }
        }
        .frame(width: 56, alignment: .trailing)
    }
}

// MARK: - Account menu flyout

/// The accounts flyout when the report has window rows. Otherwise the
/// caller's one-row menu, so an empty capture stays the menu it was.
struct DesktopUsageMenuGate<Fallback: View>: View {
    @EnvironmentObject private var shell: DesktopShellModel
    var fallback: Fallback
    var viewUsage: () -> Void

    private var hasRows: Bool {
        (shell.planReport?.providers ?? []).contains { $0.rowState == "windows" }
    }

    var body: some View {
        if hasRows {
            DesktopUsageMenuFlyout(viewUsage: viewUsage)
        } else {
            fallback
        }
    }
}

/// The account menu's Usage submenu: the flyout's accounts, windows and cost
/// as the system's menu rows.
struct DesktopUsageMenuItems: View {
    @EnvironmentObject private var shell: DesktopShellModel
    var viewUsage: () -> Void

    private var accounts: [PlanUsageReport.Provider] {
        (shell.planReport?.providers ?? []).filter { $0.rowState == "windows" }
    }

    var body: some View {
        ForEach(accounts) { account in
            Button(action: viewUsage) {
                Text(verbatim: title(account))
                Text(verbatim: detail(account))
            }
        }
        Section {
            if let cost = shell.accountMonthCost {
                Button(action: viewUsage) {
                    Text(verbatim: AppStrings.localized("Cost this month"))
                    Text(verbatim: cost)
                }
            }
            Button(AppStrings.localized("View usage"), systemImage: "gauge", action: viewUsage)
                .accessibilityIdentifier("desktop-menu.view-usage")
        }
    }

    private func title(_ account: PlanUsageReport.Provider) -> String {
        let parts = DesktopUsageAccount.parts(account)
        return [parts.title, account.plan ?? ""].filter { !$0.isEmpty }.joined(separator: " · ")
    }

    private func detail(_ account: PlanUsageReport.Provider) -> String {
        let parts = DesktopUsageAccount.parts(account)
        var out = [parts.account.isEmpty ? AppStrings.localized("This engine") : parts.account]
        if let used = account.fiveHour.usedPercent {
            out.append(DesktopUsageCopy.fill("%@h", [5]) + " " + DesktopUsageCopy.fill("%@%", [Int(min(100, max(0, used)).rounded())]))
        }
        if let used = account.weekly.usedPercent {
            out.append(String(localized: "Week") + " " + DesktopUsageCopy.fill("%@%", [Int(min(100, max(0, used)).rounded())]))
        }
        if let clock = PlanUsageRules.rowReset(account) {
            out.append(DesktopUsageCopy.fill("Resets %@", [clock]))
        }
        return out.joined(separator: " · ")
    }
}

struct DesktopUsageMenuFlyout: View {
    @Environment(\.desktopTheme) private var theme
    @EnvironmentObject private var shell: DesktopShellModel
    var viewUsage: () -> Void

    private var accounts: [PlanUsageReport.Provider] {
        (shell.planReport?.providers ?? []).filter { $0.rowState == "windows" }
    }

    private var wide: Bool { !accounts.isEmpty }

    var body: some View {
        VStack(alignment: .leading, spacing: 2) {
            if wide {
                DesktopUsageAccountsTable(accounts: accounts)
            }
            // Cost and View usage share one foot line (submenuInlineFoot).
            HStack(spacing: 8) {
                HStack(spacing: 6) {
                    Text(verbatim: AppStrings.localized("Cost this month"))
                        .font(theme.font(14))
                        .foregroundStyle(theme.ink)
                    if let cost = shell.accountMonthCost {
                        Text(verbatim: cost).font(theme.font(14)).foregroundStyle(theme.inkSecondary)
                    }
                }
                Spacer(minLength: 8)
                Button(action: viewUsage) {
                    Text(verbatim: AppStrings.localized("View usage"))
                        .font(theme.font(13))
                        .foregroundStyle(theme.ink)
                        .padding(.horizontal, 10)
                        .frame(height: 28)
                        .background(theme.hover, in: Capsule())
                }
                .buttonStyle(.plain)
            }
            .padding(.horizontal, 8)
            .padding(.top, 6)
            .overlay(alignment: .top) { Rectangle().fill(theme.hairline.opacity(0.55)).frame(height: 1) }
        }
        .padding(7)
        .frame(width: wide ? 400 : 228, alignment: .leading)
        .background(theme.elevated, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 16, style: .continuous).strokeBorder(theme.ink.opacity(theme.dark ? 0.10 : 0.12), lineWidth: 1))
        .accessibilityIdentifier("desktop-menu.usage-flyout")
    }
}

// MARK: - Settings: My plans

struct DesktopMyPlansCard: View {
    @Environment(\.desktopTheme) private var theme
    @EnvironmentObject private var session: Session
    @State private var report: PlanUsageReport?
    @State private var loading = true
    @State private var failed = false
    @State private var showAll = false
    @State private var now = Date()

    private var rows: [PlanUsageReport.Provider] {
        PlanUsageRules.oneRowPerAccount(report?.providers ?? [])
            .filter { $0.access != "api-key" && $0.rowState != "signed-out" }
            .sorted { rank($0) > rank($1) }
    }

    private func rank(_ provider: PlanUsageReport.Provider) -> Double {
        max(provider.weekly.usedPercent ?? -1, provider.fiveHour.usedPercent ?? -1)
    }

    var body: some View {
        DesktopSettingsGroup(Text(verbatim: AppStrings.localized("My plans")), identifier: "usage-limits") {
            if rows.isEmpty {
                Text(verbatim: loading ? AppStrings.localized("Checking plan usage…")
                     : failed ? AppStrings.localized("Plan unavailable for this account.")
                     : AppStrings.localized("Connect a subscription (Claude, ChatGPT, Grok) to see its 5-hour and weekly limits."))
                    .font(theme.font(13))
                    .foregroundStyle(theme.inkSecondary)
                    .padding(.horizontal, 14)
                    .padding(.vertical, 10)
            } else {
                account(rows[0])
                if rows.count > 1 {
                    Button { showAll.toggle() } label: {
                        HStack {
                            Text(verbatim: showAll
                                 ? AppStrings.localized("Show the first account only")
                                 : DesktopUsageCopy.fill("Show all %@ accounts", [rows.count]))
                                .font(theme.font(13))
                            Spacer(minLength: 8)
                            DesktopIconView(icon: .chevronRight, size: 14)
                                .rotationEffect(.degrees(showAll ? -90 : 90))
                        }
                        .foregroundStyle(theme.inkSecondary)
                        .padding(.horizontal, 14)
                        .padding(.vertical, 10)
                    }
                    .buttonStyle(.plain)
                    if showAll {
                        ForEach(rows.dropFirst()) { provider in account(provider) }
                    }
                }
            }
        }
        .task(id: session.connection?.id) { await load() }
    }

    private func account(_ provider: PlanUsageReport.Provider) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack(spacing: 8) {
                Text(verbatim: DesktopUsageAccount.parts(provider).title)
                    .font(theme.font(13, .medium))
                    .foregroundStyle(theme.ink)
                    .lineLimit(1)
                if let plan = provider.plan, !plan.isEmpty {
                    Text(verbatim: plan)
                        .font(theme.font(11))
                        .foregroundStyle(theme.inkSecondary)
                        .padding(.horizontal, 6)
                        .frame(height: 18)
                        .background(theme.ink.opacity(0.07), in: RoundedRectangle(cornerRadius: 6, style: .continuous))
                }
            }
            meters(provider)
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 14)
    }

    private func meters(_ provider: PlanUsageReport.Provider) -> some View {
        HStack(alignment: .top, spacing: 32) {
            meter(AppStrings.localized("Week"), provider.weekly, provider)
            if provider.fiveHour.available {
                let hours = provider.fiveHour.hours ?? 5
                meter(DesktopUsageCopy.fill("%@-hour session", [hours]), provider.fiveHour, provider)
            }
        }
        .padding(.top, 12)
    }

    private func meter(_ label: String, _ window: PlanUsageReport.Window, _ provider: PlanUsageReport.Provider) -> some View {
        let used = Int(min(100, max(0, window.usedPercent ?? 0)).rounded())
        return VStack(alignment: .leading, spacing: 0) {
            Text(verbatim: label).font(theme.font(13)).foregroundStyle(theme.inkSecondary).lineLimit(1)
            HStack(alignment: .firstTextBaseline, spacing: 6) {
                Text(verbatim: DesktopUsageCopy.fill("%@%", [used]))
                    .font(theme.font(22, .medium))
                    .foregroundStyle(theme.ink)
                Text(verbatim: AppStrings.localized("used"))
                    .font(theme.font(12))
                    .foregroundStyle(theme.inkSecondary)
            }
            .padding(.top, 4)
            Capsule().fill(theme.inset).frame(height: 4).padding(.top, 8)
                .overlay(alignment: .leading) {
                    GeometryReader { geometry in
                        Capsule().fill(bar(Double(used))).frame(width: geometry.size.width * CGFloat(used) / 100, height: 4)
                    }
                }
            if let span = PlanUsageRules.resetSpan(window.resetsAt, now: now) {
                Text(verbatim: DesktopUsageCopy.resets(span))
                    .font(theme.font(12))
                    .foregroundStyle(theme.inkSecondary)
                    .padding(.top, 6)
                    .lineLimit(1)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .accessibilityLabel(Text(verbatim: "\(provider.name) \(label)"))
        .accessibilityValue(Text(verbatim: "\(used)%"))
    }

    private func bar(_ used: Double) -> Color {
        switch PlanUsageRules.tone(used: used) {
        case .danger: theme.danger
        case .warning: theme.warning
        case .success: theme.accent
        }
    }

    private func load() async {
        guard let client = session.settingsClient else { loading = false; return }
        loading = true
        if let next = try? await client.planUsage() {
            report = next
            failed = false
            now = Date()
        } else if report == nil {
            failed = true
        }
        loading = false
    }
}

// MARK: - Settings: Your bots' usage

struct DesktopUsageBreakdownCard: View {
    @Environment(\.desktopTheme) private var theme
    @EnvironmentObject private var session: Session
    @State private var usage: PersonalUsage?
    @State private var engines: UsageHistory?
    @State private var loading = true
    @State private var segment = "provider"

    private var loadError: some View {
        DesktopText("Your usage could not be loaded. Try again later.", color: \.danger)
    }

    private var groups: [UsageGroup] {
        let source: [UsageGroup]
        switch segment {
        case "bot": source = usage?.byBot.groups ?? []
        case "model": source = usage?.byModel.groups ?? []
        default: source = engines?.groups ?? []
        }
        return source.sorted { $0.turns > $1.turns }
    }

    var body: some View {
        DesktopSettingsGroup(Text(verbatim: AppStrings.localized("Your bots' usage")), identifier: "usage-breakdown") {
            VStack(alignment: .leading, spacing: 16) {
                if loading {
                    ProgressView()
                } else if usage == nil {
                    loadError
                } else {
                    header
                    if segment == "provider" && engines == nil {
                        loadError
                    } else if groups.isEmpty {
                        Text(verbatim: AppStrings.localized("Nothing this month."))
                            .font(theme.font(13))
                            .foregroundStyle(theme.inkSecondary)
                    } else {
                        shareBar
                        tiles
                    }
                    if let usage { chart(usage) }
                }
            }
            .padding(.horizontal, 14)
            .padding(.vertical, 12)
        }
        .task(id: session.connection?.id) { await load() }
    }

    private var header: some View {
        HStack(alignment: .top) {
            VStack(alignment: .leading, spacing: 2) {
                Text(verbatim: DesktopUsageCopy.fill("%@ turns", [usage?.month.total?.turns ?? 0]))
                    .font(theme.font(26, .medium))
                    .foregroundStyle(theme.ink)
                Text(verbatim: periodLine)
                    .font(theme.font(13))
                    .foregroundStyle(theme.inkSecondary)
                if let billed = usage?.month.total?.apiCostUsd, billed > 0 {
                    Text(verbatim: DesktopUsageCopy.fill("%@ billed through API keys", [DesktopUsageCopy.money(billed)]))
                        .font(theme.font(13))
                        .foregroundStyle(theme.ink)
                        .padding(.top, 8)
                }
            }
            Spacer(minLength: 8)
            segments
        }
    }

    private var periodLine: String {
        let summary = AppStrings.localized("This month")
        guard let usage else { return summary }
        let days = PersonalUsageRules.dayKeys(usage.days30, range: PersonalUsagePeriods().days30)
        guard let first = days.first, let last = days.last else { return summary }
        return summary + " · " + DesktopUsageCopy.fill("%@ to %@", [Self.dayLabel(first), Self.dayLabel(last, year: true)])
    }

    private var segments: some View {
        HStack(spacing: 0) {
            segmentButton("provider", "By provider")
            segmentButton("bot", "By bot")
            segmentButton("model", "By model")
        }
    }

    private func segmentButton(_ id: String, _ title: String) -> some View {
        Button { segment = id } label: {
            Text(verbatim: AppStrings.localized(title))
                .font(theme.font(12, segment == id ? .medium : .regular))
                .foregroundStyle(segment == id ? theme.ink : theme.inkSecondary)
                .padding(.horizontal, 8)
                .frame(height: 26)
                .background(segment == id ? theme.elevatedHover : Color.clear, in: Capsule())
        }
        .buttonStyle(.plain)
    }

    private var shareBar: some View {
        GeometryReader { geometry in
            let total = max(1, groups.reduce(0) { $0 + $1.turns })
            HStack(spacing: 2) {
                ForEach(Array(groups.prefix(6).enumerated()), id: \.element.id) { index, group in
                    DesktopUsageColors.series(index, dark: theme.dark)
                        .frame(width: max(2, geometry.size.width * CGFloat(group.turns) / CGFloat(total)))
                }
            }
        }
        .frame(height: 6)
        .clipShape(Capsule())
    }

    private var tiles: some View {
        let total = groups.reduce(0) { $0 + $1.turns }
        let shown = Array(groups.prefix(6))
        return LazyVGrid(columns: [GridItem(.flexible()), GridItem(.flexible()), GridItem(.flexible())], alignment: .leading, spacing: 16) {
            ForEach(Array(shown.enumerated()), id: \.element.id) { index, group in
                VStack(alignment: .leading, spacing: 2) {
                    HStack(spacing: 8) {
                        RoundedRectangle(cornerRadius: 2).fill(DesktopUsageColors.series(index, dark: theme.dark)).frame(width: 8, height: 8)
                        Text(verbatim: group.label).font(theme.font(13)).foregroundStyle(theme.inkSecondary).lineLimit(1)
                    }
                    tileLine(group, total: total)
                        .font(theme.font(13))
                        .padding(.leading, 16)
                }
            }
        }
    }

    private func tileLine(_ group: UsageGroup, total: Int) -> some View {
        var line = DesktopUsageCopy.fill("%@ turns", [group.turns])
        if total > 0 { line += " · " + DesktopUsageCopy.share(Double(group.turns) / Double(total)) }
        return HStack(spacing: 0) {
            Text(verbatim: line).foregroundStyle(theme.ink)
            if let billed = group.apiCostUsd, billed > 0 {
                Text(verbatim: " · " + DesktopUsageCopy.money(billed)).foregroundStyle(theme.inkSecondary)
            }
        }
    }

    @ViewBuilder
    private func chart(_ usage: PersonalUsage) -> some View {
        let days = PersonalUsageRules.dayKeys(usage.days30, range: PersonalUsagePeriods().days30)
        let turns = PersonalUsageRules.dailyTurns(usage.days30, range: PersonalUsagePeriods().days30)
        DesktopUsageAreaChart(
            values: turns,
            labels: days.map { Self.dayLabel($0) },
            rangeEnd: days.last.map { Self.dayLabel($0, year: true) },
            // one series: the skin's accent, not the first of the category colours
            color: theme.accent
        )
    }

    private func load() async {
        loading = true
        let client = session.settingsClient
        let summary = try? await client?.personalUsage()
        let providers = try? await client?.usageSummary(range: PersonalUsagePeriods().month, groupBy: .engine)
        guard !Task.isCancelled else { return }
        usage = summary
        engines = providers
        if providers?.groups.isEmpty == true { segment = "bot" }
        loading = false
    }

    static func dayLabel(_ key: String, year: Bool = false) -> String {
        let formatter = DateFormatter()
        formatter.calendar = Calendar(identifier: .gregorian)
        formatter.timeZone = TimeZone(identifier: "UTC")
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.dateFormat = "yyyy-MM-dd"
        guard let date = formatter.date(from: String(key.prefix(10))) else { return key }
        formatter.locale = .current
        formatter.setLocalizedDateFormatFromTemplate(year ? "MMMdyyyy" : "MMMd")
        return formatter.string(from: date)
    }
}

struct DesktopUsageAreaChart: View {
    @Environment(\.desktopTheme) private var theme
    var values: [Double]
    var labels: [String]
    /// The range line's last day, with the year. The axis keeps the short labels.
    var rangeEnd: String? = nil
    var color: Color

    private var maxValue: Double {
        let peak = values.max() ?? 0
        guard peak > 0 else { return 1 }
        let power = pow(10, floor(log10(peak)))
        for step in [1.0, 2, 4, 8, 10] where peak <= step * power { return step * power }
        return 10 * power
    }

    /// Five ticks, the same fractions as the Mac chart (10, 7.5, 5, 2.5, 0
    /// when the top is 10). One fraction digit, and "0" for the baseline.
    private var axisTicks: [String] {
        (0...4).map { index in
            let value = maxValue * Double(4 - index) / 4
            if value == 0 { return "0" }
            let shown = (value * 10).rounded() / 10
            return shown == shown.rounded() ? String(Int(shown)) : String(format: "%.1f", shown)
        }
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 8) {
                Text(verbatim: rangeLabel).font(theme.font(14)).foregroundStyle(theme.inkSecondary).lineLimit(1)
                Spacer(minLength: 8)
                // Previous cycle is offered; the next one is not, on the current month.
                HStack(spacing: 0) {
                    DesktopIconView(icon: .chevronRight, size: 16)
                        .rotationEffect(.degrees(180))
                        .frame(width: 32, height: 32)
                        .foregroundStyle(theme.inkSecondary)
                    DesktopIconView(icon: .chevronRight, size: 16)
                        .frame(width: 32, height: 32)
                        .foregroundStyle(theme.inkSecondary.opacity(0.35))
                }
            }
            HStack(alignment: .top, spacing: 8) {
                VStack(alignment: .trailing, spacing: 0) {
                    ForEach(Array(axisTicks.enumerated()), id: \.offset) { index, label in
                        if index > 0 { Spacer(minLength: 0) }
                        Text(verbatim: label)
                            .offset(y: index == 0 ? -4 : (index == axisTicks.count - 1 ? 4 : 0))
                    }
                }
                .font(theme.font(11))
                .foregroundStyle(theme.inkTertiary)
                .frame(width: 40, height: 176, alignment: .trailing)
                plot.frame(height: 176)
            }
            dayLabels
        }
        .accessibilityIdentifier("desktop-usage.chart")
    }

    private var rangeLabel: String {
        guard let first = labels.first else { return "" }
        return DesktopUsageCopy.fill("%@ to %@", [first, rangeEnd ?? labels.last ?? first])
    }

    private var plot: some View {
        GeometryReader { geometry in
            let size = geometry.size
            ZStack(alignment: .topLeading) {
                ForEach(0..<5, id: \.self) { index in
                    Rectangle().fill(theme.hairline.opacity(0.45)).frame(height: 1)
                        .offset(y: size.height * CGFloat(index) / 4)
                }
                Path { path in
                    guard !values.isEmpty else { return }
                    let points = (0..<values.count).map { point($0, values[$0], size) }
                    path.move(to: points[0])
                    for point in points.dropFirst() { path.addLine(to: point) }
                    path.addLine(to: CGPoint(x: points.last!.x, y: size.height))
                    path.addLine(to: CGPoint(x: points[0].x, y: size.height))
                    path.closeSubpath()
                }
                .fill(color.opacity(0.16))
                Path { path in
                    guard !values.isEmpty else { return }
                    let points = (0..<values.count).map { point($0, values[$0], size) }
                    path.move(to: points[0])
                    for point in points.dropFirst() { path.addLine(to: point) }
                }
                .stroke(color, style: StrokeStyle(lineWidth: 1.5, lineCap: .round, lineJoin: .round))
            }
        }
    }

    private func point(_ index: Int, _ value: Double, _ size: CGSize) -> CGPoint {
        let count = CGFloat(max(values.count, 1))
        let x = (CGFloat(index) + 0.5) / count * size.width
        let y = (1 - CGFloat(value / maxValue)) * size.height
        return CGPoint(x: x, y: y)
    }

    private var dayLabels: some View {
        let picked = spaced()
        return HStack(spacing: 0) {
            ForEach(Array(picked.enumerated()), id: \.offset) { index, label in
                if index > 0 { Spacer(minLength: 0) }
                Text(verbatim: label)
            }
        }
        .font(theme.font(11))
        .foregroundStyle(theme.inkTertiary)
        .padding(.leading, 48)
    }

    private func spaced() -> [String] {
        guard !labels.isEmpty else { return [] }
        let last = labels.count - 1
        let steps = max(1, min(4, last))
        var indexes = Set<Int>()
        for step in 0...steps { indexes.insert(Int((Double(last * step) / Double(steps)).rounded())) }
        return indexes.sorted().map { labels[$0] }
    }
}

// MARK: - Settings: Detail

struct DesktopUsageDetailCard: View {
    @Environment(\.desktopTheme) private var theme
    @State private var traces = false

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            DesktopSettingsGroup(Text("Detail"), identifier: "detail") {
                labeled(AppStrings.localized("Plan usage history"), AppStrings.localized("Share of each plan limit used, period by period"))
                HStack {
                    VStack(alignment: .leading, spacing: 2) {
                        Text("Usage traces").font(theme.font(13)).foregroundStyle(theme.ink)
                        Text(verbatim: AppStrings.localized("Time and cost of each job this month."))
                            .font(theme.font(12))
                            .foregroundStyle(theme.inkSecondary)
                    }
                    Spacer(minLength: 8)
                    Button("View") { traces.toggle() }
                        .buttonStyle(.plain)
                        .font(theme.font(13))
                        .foregroundStyle(theme.inkSecondary)
                }
                .padding(.horizontal, 14)
                .padding(.vertical, 10)
            }
            if traces { DesktopUsageTraces() }
        }
    }

    private func labeled(_ title: String, _ summary: String) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(verbatim: title).font(theme.font(13)).foregroundStyle(theme.ink)
            Text(verbatim: summary).font(theme.font(12)).foregroundStyle(theme.inkSecondary)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.horizontal, 14)
        .padding(.vertical, 10)
    }
}
