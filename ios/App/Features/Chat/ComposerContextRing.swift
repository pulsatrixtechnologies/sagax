import CompanionCore
import SwiftUI

struct ComposerContextRing: View {
    let bot: Bot
    let paired: Bool
    var desktop = false

    var body: some View {
        let value = bot.composerContextPercent
        if paired && desktop {
            DesktopComposerUsageSlot(bot: bot, contextPercent: value)
        } else if paired {
            PhonePlanRing(bot: bot, contextPercent: value)
        } else if let value {
            ContextIndicator(percent: value)
        }
    }
}

struct ContextIndicator: View {
    let percent: Int

    var body: some View {
        DesktopUsageCircles(week: Double(percent), session: nil, context: nil,
                            weekTone: percent >= 100 ? Theme.danger : percent >= 75 ? Theme.warning : Theme.textSecondary,
                            sessionTone: .clear, contextTone: .clear)
            .padding(.horizontal, 4)
            .accessibilityElement(children: .ignore)
            .accessibilityHidden(false)
            .accessibilityIdentifier("composer-context")
            .accessibilityLabel(Text("devPods.context.title"))
            .accessibilityValue(Text(verbatim: "\(percent)%"))
    }
}

struct PhonePlanRing: View {
    let bot: Bot
    var contextPercent: Int?
    @EnvironmentObject private var session: Session
    @State private var window: PlanUsageRules.MenuWindow?

    var body: some View {
        Group {
            if let window {
                let tone = window.percent >= 75 ? Theme.warning : Theme.textSecondary
                DesktopUsageCircles(week: Double(window.percent), session: contextPercent.map { Double($0) }, context: nil,
                                    weekTone: tone, sessionTone: Theme.textPrimary, contextTone: .clear)
                    .padding(.horizontal, 4)
                    .accessibilityElement(children: .ignore)
                    .accessibilityHidden(false)
                    .accessibilityIdentifier("desktop-composer.usage")
                    .accessibilityLabel(Text("Usage pill"))
                    .accessibilityValue(value(window))
            } else if let contextPercent {
                ContextIndicator(percent: contextPercent)
            } else {
                Color.clear.frame(width: 0, height: 20)
            }
        }
        .task(id: bot.currentTaskModelSelection.instanceId) {
            #if DEBUG
            if let report = DemoMeters.report {
                window = PlanUsageRules.menuWindow(PlanUsageRules.rows(for: bot.currentTaskModelSelection.instanceId, in: report.providers))
                return
            }
            #endif
            window = nil
            // Match usePlanRead with the detail closed. Keep the last reading on network failure.
            while !Task.isCancelled {
                guard let client = session.settingsClient else { return }
                if let report = try? await client.planUsage(), !Task.isCancelled {
                    let rows = PlanUsageRules.rows(for: bot.currentTaskModelSelection.instanceId, in: report.providers)
                    if !rows.contains(where: { $0.rowState == "error" }) {
                        window = PlanUsageRules.menuWindow(rows)
                    }
                }
                do { try await Task.sleep(for: .seconds(10 * 60)) } catch { return }
            }
        }
    }

    private func value(_ window: PlanUsageRules.MenuWindow) -> Text {
        let plan = Text(verbatim: DesktopUsageCopy.windowFigure(window))
        guard let contextPercent else { return plan }
        return plan + Text(verbatim: ", ") + Text("devPods.context.title") + Text(verbatim: " \(contextPercent)%")
    }
}
