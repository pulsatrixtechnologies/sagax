// Knowledge / Bot folder [D-20261128-026]: one Instructions page whose pills
// switch Soul, Rules, Docs, Skills and Memory. The Finder-style tree is gone;
// Docs keeps create / upload / rename / delete via BotDocsList. Twin of web
// InstructionsPage.tsx. Shared desktop theme and product look.
import CompanionCore
import SwiftUI

private enum InstructionsPillKind: String, CaseIterable, Identifiable {
    case soul, rules, docs, skills, memory
    var id: String { rawValue }

    var label: String {
        switch self {
        case .soul: AppStrings.localized("Soul")
        case .rules: AppStrings.localized("Rules")
        case .docs: AppStrings.localized("Docs")
        case .skills: AppStrings.localized("Skills")
        case .memory: AppStrings.localized("Memory")
        }
    }
}

/// Instructions pills page that replaces the Finder bot folder on iPad.
struct PersonaInstructionsPillsPage: View {
    static let replacesStack = true
    @Environment(\.desktopTheme) private var theme
    @EnvironmentObject private var session: Session
    let bot: Bot
    let slackURL: URL?
    let memory: Bool
    var initialPill: InstructionsPillKind = .soul

    @State private var pill: InstructionsPillKind = .soul
    @State private var memoryOn = true
    @State private var memoryBusy = false

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 12) {
                pills
                content
            }
            .padding(.horizontal, 32)
            .padding(.top, 8)
            .padding(.bottom, 24)
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .scrollIndicators(.hidden)
        .scrollDismissesKeyboard(.interactively)
        .background(theme.app)
        .toolbar(.hidden, for: .navigationBar)
        .onAppear {
            pill = initialPill
            memoryOn = bot.memoryEnabled != false
        }
        .accessibilityIdentifier("persona-instructions")
    }

    private var pills: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 4) {
                ForEach(InstructionsPillKind.allCases) { kind in
                    Button {
                        pill = kind
                    } label: {
                        Text(kind.label)
                            .font(theme.font(13))
                            .foregroundStyle(pill == kind ? theme.ink : theme.inkSecondary)
                            .padding(.horizontal, 10)
                            .padding(.vertical, 5)
                            .background(pill == kind ? theme.selected : Color.clear, in: Capsule())
                    }
                    .buttonStyle(.plain)
                    .accessibilityIdentifier("persona-instructions.pill.\(kind.rawValue)")
                    .accessibilityAddTraits(pill == kind ? [.isSelected] : [])
                }
            }
        }
        .accessibilityIdentifier("persona-instructions.pills")
    }

    @ViewBuilder
    private var content: some View {
        switch pill {
        case .soul:
            PersonaPersonalityPage(bot: bot, slackURL: slackURL)
                .accessibilityIdentifier("persona-instructions.soul")
        case .rules:
            BotRuleSetsPage(bot: bot)
                .accessibilityIdentifier("persona-instructions.rules")
        case .docs:
            // Docs CRUD: create / upload / rename / delete stay available.
            BotDocsList(bot: bot)
                .accessibilityIdentifier("persona-instructions.docs")
        case .skills:
            PersonaSkillsPage(bot: bot, slackURL: slackURL)
                .accessibilityIdentifier("persona-instructions.skills")
        case .memory:
            memoryPane
                .accessibilityIdentifier("persona-instructions.memory")
        }
    }

    private var memoryPane: some View {
        VStack(alignment: .leading, spacing: 12) {
            if memory {
                Toggle(isOn: Binding(
                    get: { memoryOn },
                    set: { next in
                        guard let client = session.profileClient else { return }
                        memoryOn = next
                        memoryBusy = true
                        Task {
                            do {
                                let updated = try await client.patchBotAccess(
                                    botId: bot.id,
                                    patch: BotAccessPatch(memoryEnabled: next)
                                )
                                session.applyProfileBot(updated)
                            } catch {
                                memoryOn = !next
                            }
                            memoryBusy = false
                        }
                    }
                )) {
                    Text(AppStrings.localized("Use memory"))
                }
                .disabled(memoryBusy)
                .tint(BubbleColors.user(botColor: bot.color)?.fill.color)
                .accessibilityIdentifier("persona-instructions.memory-switch")
            }
            NavigationLink {
                PersonaMemoryDocEditor(bot: bot, path: "MEMORY.md")
            } label: {
                HStack {
                    Text("MEMORY.md")
                        .font(theme.font(13))
                        .foregroundStyle(theme.ink)
                    Spacer()
                    Image(systemName: "chevron.right")
                        .font(.system(size: 12, weight: .semibold))
                        .foregroundStyle(theme.inkSecondary)
                }
                .padding(.horizontal, 14)
                .padding(.vertical, 12)
                .background(theme.elevated, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
            }
            .buttonStyle(.plain)
            .accessibilityIdentifier("persona-instructions.memory-open")
        }
    }
}

extension PersonaBotFolderPage {
    /// Prefer the pills page wherever the Finder folder used to draw [D-20261128-026].
    static var usesInstructionsPills: Bool { true }
}
