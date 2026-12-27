// DEBUG-only entry points for the visual-parity harness (ios/parity/).
//
// The harness runs the real server on a throwaway data directory, pairs
// through the server's own pairing API and launches the app with:
//
//   -parityEndpoint http://127.0.0.1:PORT   the server to use
//   -parityToken TOKEN                      the bearer it issued
//   -parityEnvironment ENV                  its environment id (server pairing)
//   -parityScreen 02-chat                   which reference screen to open
//
// Nothing is written to the Keychain or the saved connections: the session
// is built in memory, so a build without signing entitlements works and a
// normal launch afterwards finds the phone exactly as it was. Release builds
// compile none of this.
import SwiftUI
import CompanionCore

/// The 21 reference screens, plus Settings > Appearance and the theme gallery.
enum ParityScreen: String, CaseIterable {
    case home = "01-home"
    case chat = "02-chat"
    case profileInfo = "03-profile-info"
    case profileInfoScrolled = "04-profile-info-scrolled"
    case routineDetail = "05-routine-detail"
    case routineInstruction = "06-routine-instruction"
    case profileMoreMenu = "07-profile-more-menu"
    case profileLinks = "08-profile-links"
    case profileMedia = "09-profile-media"
    case profileFiles = "10-profile-files"
    case computerTrackpadToast = "11-computer-trackpad-toast"
    case settingsTop = "12-settings-top"
    case computer = "13-computer"
    case settingsBottom = "14-settings-bottom"
    case plugins = "15-plugins"
    case account = "16-account"
    case newGroupChat = "17-new-group-chat"
    case homePlusMenu = "18-home-plus-menu"
    case search = "19-search"
    /// Not a reference: search with "ar" typed (grouped results, bold match).
    case searchTyped = "search-typed"
    /// Not a reference: the home's "+" as New chat (bots and members).
    case newChat = "new-chat"
    case createBot = "20-create-bot"
    /// Not a reference: New bot's Import from the reference app, a reply pasted and previewed.
    case createBotImport = "create-bot-import"
    case botComputer = "21-bot-computer"
    /// Not a reference: the bot creation wizard (`-parityWizardStep` picks
    /// the screen: choose, choose-bottom, identity, rules, tools, recap, guided).
    case botWizard = "bot-wizard"
    /// Not a reference: Settings > Appearance, for the theme captures.
    case appearance = "22-appearance"
    case themeGallery = "theme-gallery"
    /// Not a reference: the profile sheet's Computer tab (its screen picker).
    case profileComputer = "profile-computer"

    /// Accepts the full name, the number ("02") or the name ("chat").
    init?(argument: String) {
        let value = argument.lowercased()
        if let exact = ParityScreen(rawValue: value) { self = exact; return }
        guard let match = Self.allCases.first(where: { screen in
            let parts = screen.rawValue.split(separator: "-", maxSplits: 1)
            return parts.first.map(String.init) == value || (parts.count == 2 && String(parts[1]) == value)
        }) else { return nil }
        self = match
    }

    /// Screens shown inside Ara's chat (pushed from the home).
    var opensAraChat: Bool {
        switch self {
        case .chat, .profileInfo, .profileInfoScrolled, .profileMoreMenu, .profileLinks, .profileMedia,
             .profileFiles, .computer, .computerTrackpadToast, .routineDetail, .routineInstruction, .profileComputer:
            true
        default:
            false
        }
    }

    var opensComputer: Bool { self == .computer || self == .computerTrackpadToast }

    /// Screens the home opens itself: its "+" menu and its sheets.
    var opensFromHome: Bool {
        switch self {
        case .home, .homePlusMenu, .search, .searchTyped, .newChat, .newGroupChat, .createBot, .createBotImport,
             .settingsTop, .settingsBottom, .plugins, .account, .botComputer, .appearance, .botWizard: true
        default: false
        }
    }

    /// Screens on Ara's profile (pushed from the chat); 05 and 06 go on to
    /// her first routine.
    var opensProfile: Bool {
        switch self {
        case .profileInfo, .profileInfoScrolled, .profileMoreMenu, .profileLinks, .profileMedia, .profileFiles,
             .routineDetail, .routineInstruction, .profileComputer:
            true
        default:
            false
        }
    }
}


// MARK: - iPad: the desktop surfaces
//
// The iPad must look like the desktop app (src/, the Electron renderer). Its
// references are captured from the renderer by ios/parity/desktop/
// capture-desktop.mjs at the iPad viewports; ios/parity/desktop/capture-ipad.sh
// launches the app with
//
//   -parityIPadScreen main          which desktop surface to draw (the ids below)
//   -parityOrientation landscape    landscape | portrait: what the harness turned the
//                                   device to (a UI test does it; iPadOS refuses
//                                   programmatic rotation in its windowing mode)
//   -paritySkin midnight            the desktop skin, for the main-skin-* references
//
// beside -parityEndpoint/-parityToken, and diffs the screenshot against
// refs/desktop-<W>x<H>-<NN>-<id>.png. The ids are the desktop surface names
// of ios/parity/desktop/surfaces.mjs (the NN prefix is only in file names),
// in the same order; capture-ipad.sh refuses to run when the two lists
// differ. A surface not built yet draws IPadParityPlaceholder, so the diff
// measures the whole gap.
enum IPadParityScreen: String, CaseIterable {
    case onboardingWelcome = "onboarding-welcome"
    case onboardingTour = "onboarding-tour"
    case main = "main"
    case mainCompact = "main-compact"
    case mainCollapsed = "main-collapsed"
    case mainThreads = "main-threads"
    case sidebarRowHover = "sidebar-row-hover"
    case sidebarBotMenu = "sidebar-bot-menu"
    case sidebarBotContextMenu = "sidebar-bot-context-menu"
    case sidebarSectionMenu = "sidebar-section-menu"
    case sidebarProfileMenu = "sidebar-profile-menu"
    case sidebarNewMenu = "sidebar-new-menu"
    case newGroup = "new-group"
    case searchPalette = "search-palette"
    case searchPaletteQuery = "search-palette-query"
    case chatTop = "chat-top"
    case chatAttachments = "chat-attachments"
    case chatMarkdown = "chat-markdown"
    case chatApproval = "chat-approval"
    case chatQuestion = "chat-question"
    case chatMessageHover = "chat-message-hover"
    case chatComposerDraft = "chat-composer-draft"
    case chatComposerSlash = "chat-composer-slash"
    case chatExportMenu = "chat-export-menu"
    case chatModelPicker = "chat-model-picker"
    case chatApprovalMode = "chat-approval-mode"
    case chatWhereMenu = "chat-where-menu"
    case chatFind = "chat-find"
    case chatThreads = "chat-threads"
    case inspector = "inspector"
    case groupChat = "group-chat"
    case groupPanel = "group-panel"
    case panelDetails = "panel-details"
    case panelAvatarEditor = "panel-avatar-editor"
    case panelLibrary = "panel-library"
    case panelComputer = "panel-computer"
    case panelMore = "panel-more"
    case panelMoreOverview = "panel-more-overview"
    case panelMoreSlack = "panel-more-slack"
    case panelMoreSoul = "panel-more-soul"
    case panelMoreSkills = "panel-more-skills"
    case panelMoreMemory = "panel-more-memory"
    case panelMoreAccess = "panel-more-access"
    case panelMoreWorksOn = "panel-more-works-on"
    case panelMoreModel = "panel-more-model"
    case panelMorePermissions = "panel-more-permissions"
    case panelMoreVoice = "panel-more-voice"
    case panelMoreVisibility = "panel-more-visibility"
    case panelMoreSharing = "panel-more-sharing"
    case panelMoreHistory = "panel-more-history"
    case panelMoreUsage = "panel-more-usage"
    case routinesCalendar = "routines-calendar"
    case routinesList = "routines-list"
    case routinesLogs = "routines-logs"
    case teamMap = "team-map"
    case templates = "templates"
    case newBot = "new-bot"
    case pluginsMcp = "plugins-mcp"
    case keyboardShortcuts = "keyboard-shortcuts"
    case aboutDialog = "about-dialog"
    case releaseNotesDialog = "release-notes-dialog"
    case noticeThreadGone = "notice-thread-gone"
    case settingsGeneral = "settings-general"
    case settingsOrganization = "settings-organization"
    case settingsCloudAccount = "settings-cloudAccount"
    case settingsAppearance = "settings-appearance"
    case settingsDeveloper = "settings-developer"
    case settingsConnections = "settings-connections"
    case settingsDecisionModel = "settings-decisionModel"
    case settingsEngines = "settings-engines"
    case settingsCompanion = "settings-companion"
    case settingsComputer = "settings-computer"
    case settingsUsage = "settings-usage"
    case settingsPeople = "settings-people"
    case settingsMail = "settings-mail"
    case settingsActivity = "settings-activity"
    case settingsBackups = "settings-backups"
    case settingsWorkspaces = "settings-workspaces"
    case settingsGeneralScrolled = "settings-general-scrolled"
    case settingsDeveloperScrolled = "settings-developer-scrolled"
    case settingsMyConnections = "settings-myConnections"
    case personaOverview = "persona-overview"
    case personaAppearance = "persona-appearance"
    case personaSoul = "persona-soul"
    case personaRules = "persona-rules"
    case personaSkills = "persona-skills"
    case personaMemory = "persona-memory"
    case personaFiles = "persona-files"
    case personaAccess = "persona-access"
    case personaModel = "persona-model"
    case personaPermissions = "persona-permissions"
    case personaVoice = "persona-voice"
    case personaHistory = "persona-history"
    case personaUsage = "persona-usage"
    case orgPersonaOverview = "org-persona-overview"
    case orgPersonaAppearance = "org-persona-appearance"
    case orgPersonaSoul = "org-persona-soul"
    case orgPersonaRules = "org-persona-rules"
    case orgPersonaSkills = "org-persona-skills"
    case orgPersonaMemory = "org-persona-memory"
    case orgPersonaFiles = "org-persona-files"
    case orgPersonaAccess = "org-persona-access"
    case orgPersonaModel = "org-persona-model"
    case orgPersonaPermissions = "org-persona-permissions"
    case orgPersonaVoice = "org-persona-voice"
    case orgPersonaHistory = "org-persona-history"
    case orgPersonaUsage = "org-persona-usage"
    case settingsMemory = "settings-memory"
    case settingsPrivacy = "settings-privacy"
    case settingsNotifications = "settings-notifications"
    case orgSettingsGeneral = "org-settings-general"
    case orgSettingsMemory = "org-settings-memory"
    case orgSettingsPrivacy = "org-settings-privacy"
    case orgSettingsNotifications = "org-settings-notifications"
    case orgSettingsOrganization = "org-settings-organization"
    case orgSettingsAppearance = "org-settings-appearance"
    case orgSettingsDeveloper = "org-settings-developer"
    case orgSettingsConnections = "org-settings-connections"
    case orgSettingsDecisionModel = "org-settings-decisionModel"
    case orgSettingsEngines = "org-settings-engines"
    case orgSettingsCompanion = "org-settings-companion"
    case orgSettingsComputer = "org-settings-computer"
    case orgSettingsUsage = "org-settings-usage"
    case orgSettingsBackups = "org-settings-backups"
    case orgSettingsMyConnections = "org-settings-myConnections"
    case memoryPage = "memory-page"
    case memoryMap = "memory-map"
    case memoryTags = "memory-tags"
    case memoryQuality = "memory-quality"
    case memoryMapRadial = "memory-map-radial"
    case memoryMapColumns = "memory-map-columns"
    case capabilities = "capabilities"
    case routineEdit = "routine-edit"
    case settingsAccount = "settings-account"
    case settingsVoice = "settings-voice"
    case settingsUpdates = "settings-updates"
    case settingsAbout = "settings-about"
    case settingsProviders = "settings-providers"
    case settingsSecurity = "settings-security"
    case settingsCredentials = "settings-credentials"
    case settingsImport = "settings-import"
    case sidebarSelect = "sidebar-select"
    case computerWindow = "computer-window"
    /// Helix's coding task where the chat is (round 8, #3147).
    case coding = "coding"
    /// The Edit bot page opened from the sidebar, the panel closed.
    case botEdit = "bot-edit"
    /// The Skills page's compact row (#4165) with the skills lab
    /// (PARITY_SKILLS=1): one row's more menu open (the iPad's is drawn by
    /// DesktopPersonaSkillRowsUITests, a menu opens on a tap only), and one
    /// shared skill opened.
    case panelMoreSkillsMenu = "panel-more-skills-menu"
    case panelMoreSkillsOpen = "panel-more-skills-open"

    case myProfileBlocks = "my-profile-blocks"
    case myProfile = "my-profile" // Lands with L15
    case myProfileEdit = "my-profile-edit" // Lands with L15
    case myProfileAchievements = "my-profile-achievements" // Lands with L16
    case myProfileRoutines = "my-profile-routines" // Lands with L17
    case myProfileRoutinesCalendar = "my-profile-routines-calendar" // Lands with L18
    case myProfileRoutinesLogs = "my-profile-routines-logs" // Lands with L17
    case myProfileRoutinesWebhooks = "my-profile-routines-webhooks" // Lands with L19
    case myProfileRoutineDetail = "my-profile-routine-detail" // Lands with L19
    case myProfileTeamMap = "my-profile-team-map" // Lands with L20
    case myProfileMemory = "my-profile-memory" // Lands with L21
    case myProfileMemoryMap = "my-profile-memory-map" // Lands with L22
    case myProfileMemoryTags = "my-profile-memory-tags" // Lands with L22
    case myProfileMemoryQuality = "my-profile-memory-quality" // Lands with L22
    case myProfileMemoryNote = "my-profile-memory-note" // Lands with L21
    case myProfileRemote = "my-profile-remote" // Lands with L23
    case myProfileRemoteSessions = "my-profile-remote-sessions" // Lands with L23
    case myProfileBrowseBots = "my-profile-browse-bots" // Reserved, removed in L26
    // L1: the December foot, rail and pinned waiting card
    case mainRail = "main-rail"
    case mainFootNotices = "main-foot-notices"
    case chatPinnedWaiting = "chat-pinned-waiting"
    // L9: the usage menu, the pill, its detail, and the weekly limit sentence
    case usageMenu = "usage-menu"
    case usagePill = "usage-pill"
    case usageDetail = "usage-detail"
    case limitNotice = "limit-notice"

    /// Accepts the id, or a capture file stem ("03-main", "desktop-1366x1024-03-main").
    init?(argument: String) {
        // ids keep their case (settings-decisionModel): match without it
        let value = argument.lowercased()
        if let exact = Self.allCases.first(where: { $0.rawValue.lowercased() == value }) { self = exact; return }
        guard let match = Self.allCases
            .sorted(by: { $0.rawValue.count > $1.rawValue.count })
            .first(where: { value.hasSuffix("-" + $0.rawValue.lowercased()) })
        else { return nil }
        self = match
    }

    /// Built for the iPad so far (the desktop shell draws them itself).
    /// Everything else routes to the placeholder.
    var implemented: Bool {
        switch self {
        case .main, .panelDetails, .myProfileBlocks: true
        // I2: the sidebar's densities, threads, hover and menus
        case .mainCompact, .mainCollapsed, .mainThreads, .sidebarRowHover, .sidebarBotMenu,
             .sidebarBotContextMenu, .sidebarSectionMenu, .sidebarProfileMenu, .sidebarNewMenu, .newGroup: true
        // L1: the icon rail with its account menu, the foot's notice stack and
        // the pinned waiting card (the shell itself, in the reference's state)
        case .mainRail, .mainFootNotices, .chatPinnedWaiting: true
        case .usageMenu, .usagePill, .usageDetail, .limitNotice: true
        default: isDesktopChat || opensBotPanel || isDesktopSettings || parityPage != nil || opensPersonaEditor || self == .keyboardShortcuts || self == .aboutDialog || self == .releaseNotesDialog
            || self == .sidebarSelect || self == .computerWindow || self == .coding || self == .botEdit || self == .newBot || self == .noticeThreadGone || self == .groupPanel
            || self == .onboardingWelcome || self == .onboardingTour
        }
    }

    /// The bot panel is open on this surface (I4).
    var opensBotPanel: Bool { panelTab != nil }

    /// The panel's tab on a panel surface.
    var panelTab: DesktopPanelTab? {
        switch self {
        case .panelDetails, .panelAvatarEditor: .activity
        case .panelLibrary: .library
        // Computer deep link opens Activity (Computer card lives there).
        case .panelComputer: .activity
        // the persona editor opens over Activity, as on the desktop
        case .panelMore: .activity
        default: panelSection != nil ? .activity : nil
        }
    }

    /// The persona editor is open on this surface (`panel-more` and its
    /// sections keep their ids from when it was the More tab).
    var opensPersonaEditor: Bool {
        self == .panelMore || self == .botEdit || panelSection != nil || personaParityPage != nil
    }

    /// The persona editor section open on a `panel-more-<section>` surface
    /// (the section's id in kebab case: `panel-more-works-on` is worksOn).
    var panelSection: DesktopPanelSection? {
        if self == .panelMoreSkillsMenu || self == .panelMoreSkillsOpen { return .skills }
        guard rawValue.hasPrefix("panel-more-") else { return nil }
        let id = String(rawValue.dropFirst("panel-more-".count))
        return DesktopPanelSection.allCases.first { section in
            section.rawValue.replacingOccurrences(of: "([A-Z])", with: "-$1", options: .regularExpression).lowercased() == id
        }
    }

    /// `persona-*` / `org-persona-*` surfaces (Edit bot pages in the main column).
    var personaParityPage: DesktopPersonaPage? {
        let raw = rawValue
        let id: String
        if raw.hasPrefix("org-persona-") { id = String(raw.dropFirst("org-persona-".count)) }
        else if raw.hasPrefix("persona-") { id = String(raw.dropFirst("persona-".count)) }
        else { return nil }
        switch id {
        case "overview": return .overview
        case "appearance": return .appearance
        case "soul": return .soul
        case "rules": return .rules
        case "skills": return .skills
        case "memory", "files": return .files
        case "access": return .access
        case "model": return .model
        case "permissions": return .permissions
        case "voice": return .voice
        case "history": return .history
        case "usage": return .usage
        default: return nil
        }
    }
}

#if DEBUG
/// simctl has no accessibility query. Mirror the identifier only once the
/// requested destination has mounted and the launch overlay is gone.
@MainActor
final class ParityReady: ObservableObject {
    static let shared = ParityReady()
    @Published private(set) var identifier: String?
    private let requested = UserDefaults.standard.string(forKey: "parityCapture")
    private let folder = FileManager.default.temporaryDirectory

    func mark(_ stage: String) {
        guard requested != nil else { return }
        try? String(ProcessInfo.processInfo.systemUptime).write(
            to: folder.appendingPathComponent("parity-" + stage), atomically: true, encoding: .utf8)
    }

    func arrived(_ screen: String) {
        guard let requested, !Task.isCancelled else { return }
        if screen == requested || ParityScreen(argument: requested)?.rawValue == screen ||
            IPadParityScreen(argument: requested)?.rawValue == screen {
            mark("destination")
            identifier = "parity." + requested
        }
    }

    func publish(_ id: String) {
        try? id.write(to: folder.appendingPathComponent("parity-ready"), atomically: true, encoding: .utf8)
    }
}

struct ParityReadyMarker: View {
    @ObservedObject private var ready = ParityReady.shared
    var body: some View {
        if let id = ready.identifier {
            Color.clear.frame(width: 1, height: 1)
                .accessibilityElement()
                .accessibilityIdentifier(id)
                .onAppear { ready.publish(id) }
        }
    }
}

struct ParityLaunch {
    let endpoint: URL
    let token: String
    let environmentId: String?
    let screen: ParityScreen?
    /// iPad desktop-parity launch (ios/parity/desktop/capture-ipad.sh).
    var iPadScreen: IPadParityScreen? = nil
    var orientation: String? = nil
    var skin: String? = nil
    /// `-parityChat NAME`: the chat screens open this bot instead of Ara (the
    /// card lab of the WP2 UI tests), and the iPad screens this bot or room
    /// instead of Ara and Peer Managers (the README captures).
    var chatName: String? = nil

    static let current: ParityLaunch? = parse(ProcessInfo.processInfo.arguments)

    /// Launch arguments arrive as `-key value` pairs.
    static func parse(_ arguments: [String]) -> ParityLaunch? {
        func value(_ key: String) -> String? {
            guard let index = arguments.firstIndex(of: key), arguments.indices.contains(index + 1) else { return nil }
            return arguments[index + 1]
        }
        guard let raw = value("-parityEndpoint"), let endpoint = URL(string: raw),
              endpoint.host != nil, let token = value("-parityToken"), !token.isEmpty
        else { return nil }
        return ParityLaunch(
            endpoint: endpoint,
            token: token,
            environmentId: value("-parityEnvironment"),
            screen: value("-parityScreen").flatMap(ParityScreen.init(argument:)),
            iPadScreen: value("-parityIPadScreen").flatMap(IPadParityScreen.init(argument:)),
            orientation: value("-parityOrientation"),
            skin: value("-paritySkin"),
            chatName: value("-parityChat")
        )
    }

    /// The in-memory connection the session uses.
    var connection: Connection {
        Connection(
            id: "parity-harness",
            name: "Parity fixture",
            host: endpoint.host ?? "127.0.0.1",
            port: endpoint.port ?? 8799,
            serverEnvironmentId: environmentId,
            serverScopes: ["admin", "client"]
        )
    }
}

/// Opens the requested reference screen once the roster has arrived.
struct ParityScreenLauncher: ViewModifier {
    @Environment(\.themePalette) var themePalette
    @EnvironmentObject private var session: Session
    @State private var presented: ParityScreen?
    @State private var launched = false

    func body(content: Content) -> some View {
        content
            .task {
                guard !launched, let screen = ParityLaunch.current?.screen else { return }
                launched = true
                if screen.opensAraChat {
                    // Wait for the fleet, then push Ara's chat the way a deep link does.
                    let name = ParityLaunch.current?.chatName ?? "Ara"
                    for _ in 0..<400 {
                        if let ara = session.state.bots.first(where: { $0.name == name }) {
                            session.openChat(threadId: ara.threadId)
                            return
                        }
                        // a room by its name (the composer tests' Lab Room)
                        if let room = session.state.rooms.first(where: { $0.name == name }) {
                            session.openChat(threadId: room.threadId)
                            return
                        }
                        try? await Task.sleep(nanoseconds: 100_000_000)
                    }
                    return
                }
                if screen == .home {
                    while session.state.bots.isEmpty && !Task.isCancelled {
                        try? await Task.sleep(nanoseconds: 100_000_000)
                    }
                    ParityReady.shared.arrived(screen.rawValue)
                    return
                }
                if screen.opensFromHome { return }
                for _ in 0..<400 where session.state.bots.isEmpty {
                    try? await Task.sleep(nanoseconds: 100_000_000)
                }
                presented = screen
            }
            .themedSheet(isPresented: sheetBinding) {
                switch presented {
                default:
                    EmptyView()
                }
            }
            .themedFullScreenCover(isPresented: coverBinding) {
                if presented == .themeGallery {
                    ThemeGalleryView().onAppear { ParityReady.shared.arrived(ParityScreen.themeGallery.rawValue) }
                } else {
                    ParityPlaceholderView(screen: presented ?? .home) { presented = nil }
                }
            }
    }

    private static let sheetScreens: Set<ParityScreen> = []

    private var sheetBinding: Binding<Bool> {
        Binding(
            get: { presented.map(Self.sheetScreens.contains) ?? false },
            set: { if !$0 { presented = nil } }
        )
    }

    private var coverBinding: Binding<Bool> {
        Binding(
            get: { presented.map { !Self.sheetScreens.contains($0) && !$0.opensAraChat && !$0.opensFromHome } ?? false },
            set: { if !$0 { presented = nil } }
        )
    }
}

/// Draws the requested desktop surface over the whole iPad window.
struct IPadParityLauncher: ViewModifier {
    @State private var presented: IPadParityScreen?

    func body(content: Content) -> some View {
        content
            .task {
                guard let screen = ParityLaunch.current?.iPadScreen, !screen.implemented else { return }
                presented = screen
            }
            .themedFullScreenCover(item: $presented) { screen in
                IPadParityRoot(screen: screen)
            }
    }
}

extension IPadParityScreen: Identifiable {
    var id: String { rawValue }
}

/// The iPad surface for a desktop reference. Each case moves from the
/// placeholder to its real view as the iPad UI is built.
struct IPadParityRoot: View {
    let screen: IPadParityScreen

    var body: some View {
        switch screen {
        default:
            IPadParityPlaceholder(screen: screen)
        }
    }
}

/// A desktop surface the iPad does not draw yet: the desktop's own app
/// background (Pulsatrix skin, --color-app #030b17) and the surface id, so
/// the diff reports the full distance to the reference.
struct IPadParityPlaceholder: View {
    let screen: IPadParityScreen

    var body: some View {
        ZStack {
            Color(red: 3 / 255, green: 11 / 255, blue: 23 / 255).ignoresSafeArea()
            Text(verbatim: "iPad parity placeholder: \(screen.rawValue)")
                .font(.system(size: 13))
                .foregroundStyle(Color(red: 154 / 255, green: 166 / 255, blue: 194 / 255))
        }
        .preferredColorScheme(.dark)
    }
}

/// A screen that a later phase builds. Drawn on the theme background so the
/// diff measures the gap honestly instead of comparing against the home.
struct ParityPlaceholderView: View {
    @Environment(\.themePalette) var themePalette
    let screen: ParityScreen
    let close: () -> Void

    var body: some View {
        ZStack(alignment: .topLeading) {
            Theme.bg.ignoresSafeArea()
            GlassCircleButton(systemImage: "xmark", action: close)
                .padding(.leading, Theme.Metric.screenEdge)
                .padding(.top, 12)
            Text(verbatim: "Parity placeholder: \(screen.rawValue)")
                .font(Theme.Font.label)
                .foregroundStyle(Theme.textTertiary)
                .frame(maxWidth: .infinity, maxHeight: .infinity)
        }
    }
}
#endif

extension View {
    /// The parity harness's screen launcher in DEBUG; nothing otherwise.
    @ViewBuilder
    func parityLauncher() -> some View {
        #if DEBUG
        if ParityLaunch.current?.iPadScreen != nil {
            modifier(IPadParityLauncher())
        } else if ParityLaunch.current != nil {
            modifier(ParityScreenLauncher())
        } else {
            self
        }
        #else
        self
        #endif
    }
}
