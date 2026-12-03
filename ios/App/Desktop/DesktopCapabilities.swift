// iPad lot 3 (2026-11-03): Capabilities as the desktop's centred window
// (DesktopCapabilities.tsx, `togglePlugins`): its title, the scope (This
// bot while a bot is open, Me, Organization on an organization server), the
// close button, then the page itself: Me is Connect apps (Discover, Bots,
// Installed, Sources, one search), This bot the open bot's capabilities.
import SwiftUI
import UIKit
import CompanionCore

struct DesktopCapabilitiesModal: View {
    enum Scope: String, CaseIterable { case bot, me, organization }

    @Environment(\.desktopTheme) private var theme
    @EnvironmentObject private var session: Session
    @EnvironmentObject private var model: DesktopShellModel
    @State private var scope: Scope = .me
    let close: () -> Void

    private var bot: Bot? {
        guard case let .bot(bot)? = model.selected else { return nil }
        return session.state.bot(bot.id) ?? bot
    }

    /// The desktop's rule (PluginsPanel.tsx `ScopeToggle organization`):
    /// Organization shows to whoever manages the workspace's marketplaces
    /// (`GET /api/marketplaces` answers) and may manage the organization: an
    /// organization admin on an organization server, else the computer's
    /// owner or an admin.
    @State private var managesWorkspace = false

    private var scopes: [Scope] {
        (bot == nil ? [] : [.bot]) + [.me] + (managesWorkspace ? [.organization] : [])
    }

    private var mayManageOrganization: Bool {
        session.surfaceGate.organization ? session.surfaceGate.scope == .serverAdmin : session.canAdminister
    }

    var body: some View {
        // PluginsPanel: CATEGORY_MODAL.frame is bg-app, then PLUGINS.frame is bg-inset
        // (ConnectAppsPage sets capabilitiesDesktop inset on its body).
        DesktopModalFrame(width: 900, background: \.app, close: close) {
            VStack(alignment: .leading, spacing: 0) {
                // ConnectAppsView.tsx: the title row comes first; the scope
                // sits under it and its note is for screen readers only
                // (#2104: no subtitle under the title)
                if scope == .bot {
                    VStack(alignment: .leading, spacing: 8) {
                        DesktopText(Text("Connect apps"), size: 17, weight: .semibold, line: 24, tracking: -0.136)
                            .accessibilityAddTraits(.isHeader)
                        scopeControl
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(.leading, 32)
                    .padding(.trailing, 48)
                    .padding(.top, 22)
                    .padding(.bottom, 12)
                }
                content
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
            }
            .overlay(alignment: .topTrailing) {
                DesktopCloseButton(label: "Close", identifier: "desktop-plugins.close", action: close)
                    .padding(10)
            }
        }
        .onAppear { if model.selected != nil, scope == .me, Self.parityOpensOnBot { scope = .bot } }
        .task(id: session.connection?.id) {
            guard mayManageOrganization, let client = session.settingsClient else { managesWorkspace = false; return }
            managesWorkspace = await client.marketplacesReadable()
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("desktop-capabilities")
    }

    /// What the scope does here: the desktop keeps it for screen readers
    /// (`connectApps.scope.*Note`) and the scope's tooltip.
    private var scopeNote: Text {
        switch scope {
        case .bot: Text("Plugins installed here go to \(bot?.name ?? "") only, with their agents, commands and skills. Hooks and the plugin's own MCP servers are left out.")
        case .organization: Text("Plugins for members of the organization.")
        case .me: Text("These plugins serve all of your bots. You manage them here.")
        }
    }

    /// The scope toggle, its note read by VoiceOver and shown on hover.
    private var scopeControl: some View {
        scopeToggle
            .help(scopeNote)
            .accessibilityElement(children: .contain)
            .accessibilityHint(scopeNote)
            .accessibilityIdentifier("desktop-capabilities.scope")
    }

    /// `ScopeToggle`: SEGMENT_GROUP (rounded-full, a border, p-0.5), 28 pt options.
    private var scopeToggle: some View {
        HStack(spacing: 2) {
            ForEach(scopes, id: \.self) { option in
                Button { scope = option } label: {
                    HStack(spacing: 6) {
                        DesktopIconView(icon: icon(option), size: 13)
                        Text(label(option)).font(theme.font(12.5)).lineLimit(1)
                    }
                    .foregroundStyle(scope == option ? theme.accentInk : theme.inkSecondary)
                    .padding(.horizontal, 12)
                    .frame(height: 28)
                    .background(scope == option ? theme.accent : .clear, in: Capsule())
                    .contentShape(Capsule())
                }
                .buttonStyle(.plain)
                .accessibilityAddTraits(scope == option ? .isSelected : [])
                .accessibilityIdentifier("desktop-capabilities.scope.\(option.rawValue)")
            }
        }
        .padding(2)
        .overlay(Capsule().strokeBorder(theme.border, lineWidth: 1))
        .fixedSize()
    }

    @ViewBuilder
    private var content: some View {
        switch scope {
        case .bot:
            if let bot {
                ScrollView { AnyView(BotPanelCapabilities(bot: bot)).padding(20) }
            }
        case .me, .organization:
            // Organization lists the workspace's own (every app and server)
            ConnectAppsPage(initialTab: Self.parityTab, embedded: true, personalScope: scope == .me, scopeControl: AnyView(scopeControl))
                .environmentObject(session)
        }
    }

    private func label(_ scope: Scope) -> LocalizedStringKey {
        switch scope {
        case .bot: "This bot"
        case .me: "Me"
        case .organization: "Organization"
        }
    }

    private func icon(_ scope: Scope) -> DesktopIcon {
        switch scope {
        case .bot: .bot
        case .me: .user
        case .organization: .users
        }
    }

    static let parityOpensOnBot = false

    #if DEBUG
    /// Capabilities and plugins-mcp open Installed, as the desktop references.
    static var parityTab: ConnectAppsTab? {
        // `-parityConnectAppsTab discover`: that view instead (ConnectAppsTab.launch)
        if UserDefaults.standard.string(forKey: "parityConnectAppsTab") != nil { return nil }
        switch ParityLaunch.current?.iPadScreen {
        case .capabilities?, .pluginsMcp?: return .installed
        default: return nil
        }
    }
    #else
    static let parityTab: ConnectAppsTab? = nil
    #endif
}
