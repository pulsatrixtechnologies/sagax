// The profile's view names and parent links also live in src/lib/profile-views.ts.
public enum MyProfileView: String, CaseIterable, Hashable, Sendable {
    case profile = "profile"
    case profileEdit = "profile-edit"
    case achievements = "achievements"
    case routines = "routines"
    case routinesCalendar = "routines-calendar"
    case routinesLogs = "routines-logs"
    case routinesWebhooks = "routines-webhooks"
    case routineDetail = "routine-detail"
    case teamMap = "team-map"
    case memory = "memory"
    case memoryMap = "memory-map"
    case memoryTags = "memory-tags"
    case memoryQuality = "memory-quality"
    case memoryNote = "memory-note"
    case remote = "remote"
    case remoteSessions = "remote-sessions"
    // Reserved until L26. Browse Bots belongs in Connect apps (D-20261202-021).
    case browseBots = "browse-bots"

    public var parent: Self? {
        switch self {
        case .profile: nil
        case .routinesWebhooks, .routineDetail: .routines
        case .memoryNote: .memory
        default: .profile
        }
    }
}

public enum MyProfileSections {
    public enum Section: String, CaseIterable, Sendable {
        case achievements = "achievements"
        case routines = "routines"
        case teamMap = "team-map"
        case memory = "memory"
        case remote = "remote"

        public var view: MyProfileView {
            switch self {
            case .achievements: .achievements
            case .routines: .routines
            case .teamMap: .teamMap
            case .memory: .memory
            case .remote: .remote
            }
        }
    }

    // The computers section has an organization and a solo variant. Both
    // occupy the same place in the section list. My profile is for everyone
    // (#6476): only a paired server fills it.
    public static func visible(
        gate: SurfaceGate, organization _: Bool, connected: Bool, achievementsReady: Bool
    ) -> [Section] {
        guard connected else { return [] }
        return Section.allCases.filter { section in
            switch section {
            case .achievements: achievementsReady && gate.allows(.achievements)
            case .teamMap: gate.scope != .sidecar && gate.allows(.teamMap)
            case .remote, .routines, .memory: true
            }
        }
    }
}

/// A page supplies bindings and actions for its menu plan. Ordered groups
/// are also used by the parity gallery and can be tested without SwiftUI.
public enum MyProfileMenuPlan {
    public enum Item: String, Sendable {
        case categories, reward, clearFilters, cardSettings
        case whose, owner, team, status, bot, groupBy, figuresFor, webhooks
        case newFolder, renameFolder, deleteFolder, sortByPrefix, moveToAfterReset, keepAwake
        case show, hideUpcoming, routine, period, markAllRead
        case edit, disable, duplicate, moveToFolder, openGroup, clearRunLogs, delete
        case runNow, stop, pause, resume, open, rename, viewRuns
        case advancedOptions, editSettings, regenerateToken, copyURL, copyTestCommand, openChat
        case showHandoffs, minimap, exportImage, keyboard, legend
        case view, tier, tag, author, changed, order, proposals, importNotes, refresh, trash
        case layout, depth, pin, unpin, move, addToCollection, neighbourhood, approve, deny
        case onlineOnly, unattendedOnly, deviceType, activeOnly, computer
        case unattendedAccess, bots, share, useAsBotComputer, editTags, copyIdentifier, revoke
        case remove, removeCopies
    }

    public enum Row: Sendable {
        case routine(running: Bool, paused: Bool, hasRuns: Bool, hasGroup: Bool)
        case webhook
        case note(pinned: Bool, hasCollection: Bool, hasNeighbourhood: Bool)
        case host
        case device(canRename: Bool, online: Bool, hasCopies: Bool)
    }

    public static func groups(for view: MyProfileView) -> [[Item]] {
        switch view {
        case .achievements:
            [[.categories, .reward, .clearFilters], [.cardSettings]]
        case .routines:
            [[.whose, .owner, .team, .status, .bot, .groupBy, .figuresFor, .clearFilters],
             [.webhooks, .newFolder, .renameFolder, .deleteFolder, .sortByPrefix, .moveToAfterReset, .keepAwake]]
        case .routinesCalendar:
            [[.show, .bot, .whose, .clearFilters], [.hideUpcoming, .moveToAfterReset, .keepAwake]]
        case .routinesLogs:
            [[.status, .routine, .bot, .period, .whose], [.markAllRead, .clearRunLogs]]
        case .routineDetail:
            [[.edit, .disable, .duplicate, .moveToFolder, .openGroup, .clearRunLogs], [.delete]]
        case .teamMap:
            [[.team, .showHandoffs, .minimap, .exportImage, .keyboard], [.legend]]
        case .memory:
            [[.view, .tier, .tag, .author, .changed, .order, .clearFilters],
             [.proposals, .importNotes, .refresh, .trash]]
        case .memoryMap:
            [[.layout, .depth, .show, .tag, .minimap]]
        case .memoryNote:
            [[.unpin, .move, .addToCollection, .neighbourhood], [.approve, .deny], [.delete]]
        case .remote:
            [[.onlineOnly, .unattendedOnly, .deviceType, .clearFilters], [.refresh]]
        case .remoteSessions:
            [[.activeOnly, .computer, .bot, .period, .clearFilters], [.refresh]]
        default:
            []
        }
    }

    /// Record-specific actions. The caller also filters by the record's
    /// existing edit permissions when it binds each item to a control.
    public static func groups(for row: Row) -> [[Item]] {
        switch row {
        case let .routine(running, paused, hasRuns, hasGroup):
            let start: [Item] = [running ? .stop : .runNow, paused ? .resume : .pause, .open, .rename]
            let links: [Item] = [.viewRuns, .openGroup].filter { $0 == .viewRuns ? hasRuns : hasGroup }
            return [start + links + [.duplicate, .moveToFolder], [.delete]]
        case .webhook:
            return [[.advancedOptions, .editSettings, .regenerateToken, .copyURL, .copyTestCommand, .openChat], [.delete]]
        case let .note(pinned, hasCollection, hasNeighbourhood):
            let links: [Item] = [.addToCollection, .neighbourhood].filter { $0 == .addToCollection ? hasCollection : hasNeighbourhood }
            return [[.open, .edit, pinned ? .unpin : .pin, .move] + links, [.delete]]
        case .host:
            return [[.unattendedAccess, .bots, .team, .share, .useAsBotComputer, .editTags, .copyIdentifier], [.revoke]]
        case let .device(canRename, online, hasCopies):
            let actions: [Item] = (canRename ? [.rename] : []) + (hasCopies ? [.removeCopies] : []) + (online ? [] : [.remove])
            return actions.isEmpty ? [] : [actions]
        }
    }
}
