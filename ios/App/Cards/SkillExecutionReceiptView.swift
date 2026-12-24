import SwiftUI

public struct SkillExecutionReceiptView: View {
    @Environment(\.themePalette) var themePalette
    public let skillName: String
    public let status: String // "running", "success", "error"
    public let durationMs: Int
    public let parameters: String
    public let output: String
    /// Output that is someone's words — a teammate's report — rather than a
    /// tool's log: shown in full, in the body font, and selectable.
    public let outputIsProse: Bool
    
    @State private var isExpanded: Bool = false
    
    public init(
        skillName: String,
        status: String = "success",
        durationMs: Int = 0,
        parameters: String = "",
        output: String = "",
        outputIsProse: Bool = false
    ) {
        self.skillName = skillName
        self.status = status
        self.durationMs = durationMs
        self.parameters = parameters
        self.output = output
        self.outputIsProse = outputIsProse
    }
    
    public var body: some View {
        let hasDetails = !parameters.isEmpty || !output.isEmpty

        VStack(alignment: .leading, spacing: 6) {
            Button {
                guard hasDetails else { return }
                withAnimation(.spring(response: 0.3, dampingFraction: 0.75)) {
                    isExpanded.toggle()
                }
                Haptics.selection()
            } label: {
                HStack(spacing: 6) {
                    statusIcon
                    Text(skillName)
                        .font(Theme.font(11, .bold))
                        .foregroundStyle(Theme.textPrimary)
                    if durationMs > 0 {
                        Text("• \(durationMs)ms")
                            .font(Theme.mono(9.5))
                            .foregroundStyle(Theme.textSecondary)
                    }

                    Spacer()
                    statusBadge

                    if hasDetails {
                        Image(systemName: isExpanded ? "chevron.up" : "chevron.down")
                            .font(.system(size: 9, weight: .bold))
                            .foregroundStyle(Theme.textSecondary)
                    }
                }
                .padding(.horizontal, 10)
                .padding(.vertical, 6)
            }
            .buttonStyle(.plain)
            // not `disabled`: that draws the line at half strength
            .allowsHitTesting(hasDetails)

            if isExpanded && hasDetails {
                VStack(alignment: .leading, spacing: 5) {
                    if !parameters.isEmpty {
                        VStack(alignment: .leading, spacing: 2) {
                            Text("INPUT")
                                .font(Theme.mono(8.5, .heavy))
                                .foregroundColor(Theme.accentText)
                            Text(parameters)
                                .font(Theme.mono(10))
                                .foregroundStyle(Theme.textPrimary)
                        }
                    }
                    
                    if !output.isEmpty {
                        VStack(alignment: .leading, spacing: 2) {
                            Text(outputIsProse ? "REPORT" : "OUTPUT")
                                .font(Theme.mono(8.5, .heavy))
                                .foregroundColor(Theme.success)
                            if outputIsProse {
                                Text(verbatim: output)
                                    .font(.system(size: 13))
                                    .foregroundStyle(Theme.textPrimary)
                                    .textSelection(.enabled)
                                    .fixedSize(horizontal: false, vertical: true)
                            } else {
                                Text(output)
                                    .font(Theme.mono(10))
                                    .foregroundStyle(Theme.textPrimary)
                                    .lineLimit(6)
                            }
                        }
                    }
                }
                .padding(8)
                .background(Theme.inset)
                .clipShape(RoundedRectangle(cornerRadius: 8))
                .transition(.opacity.combined(with: .move(edge: .top)))
            }
        }
        .padding(6)
        .background(Theme.card)
        .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
    }

    /// The status the icon carries, not a brand mark: the web transcript
    /// shows the same check, cross and spinner for settled and running tools.
    @ViewBuilder
    private var statusIcon: some View {
        switch status {
        case "success":
            Image(systemName: "checkmark")
                .font(.system(size: 11, weight: .bold))
                .foregroundStyle(Theme.success)
        case "error":
            Image(systemName: "xmark")
                .font(.system(size: 11, weight: .bold))
                .foregroundStyle(Theme.danger)
        case "running":
            ProgressView()
                .controlSize(.mini)
                .tint(Theme.warning)
                .frame(width: 12, height: 12)
        default:
            Image(systemName: "circle.dotted")
                .font(.system(size: 11))
                .foregroundStyle(Theme.warning)
        }
    }

    private var statusWord: String {
        switch status {
        case "success": String(localized: "Success")
        case "running": String(localized: "Running")
        case "error": String(localized: "Error")
        default: status.capitalized
        }
    }

    @ViewBuilder
    private var statusBadge: some View {
        HStack(spacing: 3) {
            Circle()
                .fill(status == "success" ? Theme.success : (status == "running" ? Theme.warning : Theme.danger))
                .frame(width: 5, height: 5)
            Text(verbatim: statusWord)
                .font(.system(size: 9, weight: .bold))
                .foregroundColor(status == "success" ? Theme.success : (status == "running" ? Theme.warning : Theme.danger))
        }
    }
}
