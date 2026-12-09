// The goal run card (feature parity CA14, GoalRunCard.tsx): the durable
// receipt of a bounded multi-bot room goal — the goal, where it stands, the
// coordinator and how many turns it took.
import SwiftUI
import CompanionCore

struct GoalRunCardView: View {
    @Environment(\.themePalette) var themePalette
    let run: GoalRunCard
    var onStop: (() async -> Bool)? = nil
    @State private var stopping = false

    var body: some View {
        let goal = GoalRunText.compact(run.goal, limit: GoalRunText.goalLimit)
        let detail = GoalRunText.compact(run.detail, limit: GoalRunText.detailLimit)
        HStack(alignment: .top, spacing: 11) {
            icon
                .frame(width: 32, height: 32)
                .background(Theme.inset, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
            VStack(alignment: .leading, spacing: 4) {
                HStack(alignment: .firstTextBaseline, spacing: 7) {
                    Text(goal.isEmpty ? String(localized: "Group goal") : goal)
                        .font(.system(size: 14, weight: .semibold))
                        .foregroundStyle(Theme.textPrimary)
                        .lineLimit(2)
                    Text(statusLabel)
                        .font(.system(size: 11.5, weight: .medium))
                        .foregroundStyle(tone)
                        .accessibilityIdentifier("goal-run-status")
                }
                if !detail.isEmpty {
                    Text(detail)
                        .font(.system(size: 12.5))
                        .foregroundStyle(Theme.textSecondary)
                        .lineLimit(2)
                }
                Text("\(run.coordinatorName) coordinating · \(turnsText)")
                    .font(.system(size: 11.5))
                    .foregroundStyle(Theme.textTertiary)
                if let steps = run.steps, !steps.isEmpty {
                    VStack(alignment: .leading, spacing: 6) {
                        ForEach(steps, content: stepRow)
                    }
                    .padding(8)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .background(Theme.inset, in: RoundedRectangle(cornerRadius: 10))
                }
                if run.isRunning, let onStop {
                    Button {
                        stopping = true
                        Task { if !(await onStop()) { stopping = false } }
                    } label: {
                        if stopping {
                            ProgressView().controlSize(.small).accessibilityLabel(Text("Stop"))
                        } else {
                            Label("Stop", systemImage: "stop.circle")
                        }
                    }
                    .buttonStyle(.bordered)
                    .disabled(stopping)
                    .frame(maxWidth: .infinity, alignment: .trailing)
                }
            }
            Spacer(minLength: 0)
        }
        .padding(12)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(RoundedRectangle(cornerRadius: 18, style: .continuous).fill(Theme.card))
        .overlay {
            RoundedRectangle(cornerRadius: 18, style: .continuous).strokeBorder(tone.opacity(0.35), lineWidth: 1)
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("goal-run-card")
    }

    private func stepRow(_ step: GoalRunCard.Step) -> some View {
        let appearance = stepAppearance(step.status)
        return HStack(alignment: .top, spacing: 6) {
            Image(systemName: appearance.icon)
                .foregroundStyle(appearance.color)
                .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 2) {
                Text(verbatim: step.label)
                if let by = step.by {
                    Text(verbatim: by).font(.caption2).foregroundStyle(Theme.textSecondary)
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            if let duration = StepLabel.duration(step.durationMs, words: .app) {
                Text(verbatim: duration).monospacedDigit().foregroundStyle(Theme.textSecondary)
            }
        }
        .font(.caption)
        .accessibilityElement(children: .combine)
        .accessibilityValue(Text(appearance.label))
    }

    private func stepAppearance(_ status: String) -> (icon: String, color: Color, label: LocalizedStringKey) {
        switch status {
        case "completed": ("checkmark.circle", Theme.success, "Completed")
        case "running": ("circle.dotted", Theme.accent, "Working")
        case "failed": ("xmark.circle", Theme.danger, "Failed")
        case "stopped": ("stop.circle", Theme.textSecondary, "Stopped")
        default: ("circle", Theme.textSecondary, "Upcoming")
        }
    }

    private var turnsText: String {
        switch GoalRunText.turns(run) {
        case let .current(turn, max): String(localized: "Turn \(turn) of \(max)")
        case let .total(count): count == 1 ? String(localized: "1 turn") : String(localized: "\(count) turns")
        }
    }

    private var statusLabel: String {
        switch run.state {
        case .working: String(localized: "Working")
        case .completed: String(localized: "Completed")
        case .needsInput: String(localized: "Needs your input")
        case .blocked: String(localized: "Blocked")
        case .limitReached: String(localized: "Turn limit reached")
        case .paused: String(localized: "Paused")
        case .stopped: String(localized: "Stopped")
        case .failed: String(localized: "Failed")
        case nil: run.status
        }
    }

    private var tone: Color {
        switch run.state {
        case .working: Theme.accent
        case .completed: Theme.success
        case .failed: Theme.danger
        case .stopped, nil: Theme.textSecondary
        default: Theme.warning
        }
    }

    @ViewBuilder
    private var icon: some View {
        switch run.state {
        case .working: ProgressView().controlSize(.small)
        case .completed: Image(systemName: "checkmark.circle.fill").foregroundStyle(Theme.success)
        case .needsInput: Image(systemName: "hand.raised.fill").foregroundStyle(Theme.warning)
        case .failed: Image(systemName: "xmark.circle.fill").foregroundStyle(Theme.danger)
        case .stopped, nil: Image(systemName: "stop.fill").foregroundStyle(Theme.textSecondary)
        default: Image(systemName: "exclamationmark.circle.fill").foregroundStyle(Theme.warning)
        }
    }
}
