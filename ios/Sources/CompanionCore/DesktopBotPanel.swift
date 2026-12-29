import Foundation

// The bot panel (iPad docked, iPhone full screen): which tabs a pairing
// shows and which sections its persona editor lists, in the desktop's order,
// and that list's search. The desktop's own rules are
// `bot-settings/panel-tabs.ts` (Activity, Library; Computer is a card in
// Activity since #2127) and `lib/persona-sections.ts` with
// `bot-settings/sections.ts` (the order, the labels' keywords): every other
// section opens from the panel's profile page (gear). What a pairing may
// reach comes from `SurfaceGate`: a section the computer can only refuse is
// not listed.

/// A tab of the bot panel.
public enum DesktopPanelTab: String, CaseIterable, Hashable, Sendable {
    /// Upcoming, Suggested, Computer card, Voice chat (was Details).
    case activity
    /// The bot's files (was Files).
    case library
    /// Kept for deep-link doors only; `resolve` sends them to Activity.
    case computer
    /// The open coding session's "This session" and connectors (desktop
    /// `coding` panel tab); shown only while a coding chat is open.
    case coding

    /// The tabs the panel shows: Activity and Library. Computer is a card
    /// inside Activity (reference app parity, #2127); the persona editor holds
    /// everything else.
    public static func visible(gate: SurfaceGate, slack: Bool = false, coding: Bool = false) -> [DesktopPanelTab] {
        coding ? [.activity, .library, .coding] : [.activity, .library]
    }

    /// Map a stored, deep-linked or legacy tab onto a shown one. Legacy
    /// `details` and `computer` both open Activity.
    public static func resolve(_ tab: DesktopPanelTab) -> DesktopPanelTab {
        switch tab {
        case .activity, .computer: .activity
        case .library: .library
        case .coding: .coding
        }
    }

    /// Parse a panel tab id from a deep link or parity screen.
    public static func parse(_ raw: String) -> DesktopPanelTab? {
        switch raw {
        case "activity", "details": .activity
        case "library": .library
        case "coding": .coding
        case "computer": .activity
        default: nil
        }
    }
}

/// The persona editor (`PersonaEditorModal.tsx`): the panel's "Edit
/// persona" button opens a searchable list of every section but identity
/// and routines (Details holds those).
public enum DesktopPersonaEditor {
    /// Whether the panel offers "Edit persona": one of its sections is
    /// reachable on this pairing.
    public static func offered(gate: SurfaceGate, slack: Bool = false, bot: Bot? = nil) -> Bool {
        !DesktopPanelSection.visible(gate: gate, slack: slack, bot: bot).isEmpty
    }
}

/// A section of the persona editor (`BOT_SECTIONS` less identity and
/// routines, which Details holds).
public enum DesktopPanelSection: String, CaseIterable, Hashable, Sendable {
    case overview, slack, soul, skills, memory, access, worksOn, model, permissions, voice
    case visibility, sharing, history, usage

    /// Search words beside the label (`sections.ts` keywords).
    public var keywords: [String] {
        switch self {
        case .overview: ["summary", "status", "what it does", "won't", "prompt", "what the model sees"]
        case .slack: ["slack", "slack app", "admin", "message", "direct messages", "mentions"]
        case .soul: ["standing instructions", "instructions", "persona", "rules", "soul.md"]
        case .skills: ["skills", "learned", "procedures", "teach"]
        case .memory: ["memory", "notes", "remember", "topics"]
        case .access: ["works on", "computer", "vm", "cloud", "vps", "folder", "workspace", "browser", "webhooks", "always allow", "grants", "tool selection", "tools", "mcp", "allow", "exclude"]
        case .worksOn: ["works on", "computer", "auto", "cloud", "local vm", "vm", "this computer", "browser", "off", "where it works"]
        case .model: ["engine", "moteur", "moteurs", "model", "provider", "cli", "effort"]
        case .permissions: ["auto mode", "approve", "auto approve", "review", "routine approvals", "peers", "contact", "coordination", "chief of staff", "section"]
        case .voice: ["voice", "alerts", "notifications", "speak"]
        case .visibility: ["visibility", "who can see", "private", "people", "admins", "members", "access", "hide"]
        case .sharing: ["share", "sharing", "people", "grant", "who can use", "members", "directory"]
        case .history: ["history", "changes", "undo", "rollback", "log"]
        case .usage: ["tokens", "cost", "billing"]
        }
    }

    /// Whether this pairing reaches the section. `slack`: the server
    /// answered a link to the bot's Slack app. `bot`: the bot the editor is
    /// for; its owner on an organization server reaches what the server
    /// lets them change (2026-10-26).
    public func reachable(gate: SurfaceGate, slack: Bool, bot: Bot? = nil) -> Bool {
        switch self {
        case .overview: gate.allows(.botOverview, bot: bot)
        case .slack: gate.allows(.botSlack) && slack
        case .soul, .skills, .memory, .access, .model, .permissions, .history:
            gate.allows(.advancedBotPanel, bot: bot)
        case .voice: true
        case .visibility: gate.allows(.botVisibility)
        case .sharing: gate.allows(.botSharing)
        // its own item on a server signed in with Perspicax only (Access
        // holds it everywhere else)
        case .worksOn: gate.allows(.botSharing) && gate.allows(.advancedBotPanel, bot: bot)
        case .usage: gate.allows(.botUsage)
        }
    }

    /// The persona editor's list for this pairing, in the desktop's order.
    public static func visible(gate: SurfaceGate, slack: Bool = false, bot: Bot? = nil) -> [DesktopPanelSection] {
        allCases.filter { $0.reachable(gate: gate, slack: slack, bot: bot) }
    }

    /// The list's search (`sectionMatches`): the label or a keyword holds
    /// the query, ignoring case and surrounding spaces. An empty query
    /// matches everything.
    public func matches(_ query: String, label: String) -> Bool {
        let wanted = query.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        guard !wanted.isEmpty else { return true }
        return ([rawValue, label] + keywords).contains { $0.lowercased().contains(wanted) }
    }
}

/// The editor's six groups (`persona-sections.ts` `PERSONA_GROUPS`, the owner
/// 2026-10-14): Profile, Instructions, Memory and files, Model and tools,
/// Behavior, History and usage. A group's page shows its sections one under
/// the other; a section folded into another on the desktop (Who can see
/// it and Shared with in the Overview, Slack and Works on in Access)
/// follows its host's group.
public enum DesktopPanelGroup: String, CaseIterable, Hashable, Sendable {
    case profile, instructions, memoryFiles, modelTools, behavior, activity

    /// Every section the group may hold, in the order it draws them.
    public var sections: [DesktopPanelSection] {
        switch self {
        case .profile: [.overview, .visibility, .sharing]
        case .instructions: [.soul, .skills]
        case .memoryFiles: [.memory]
        case .modelTools: [.model, .access, .worksOn, .slack]
        case .behavior: [.permissions, .voice]
        case .activity: [.history, .usage]
        }
    }

    /// The group that shows a section.
    public static func of(_ section: DesktopPanelSection) -> DesktopPanelGroup {
        allCases.first { $0.sections.contains(section) } ?? .profile
    }

    /// The groups with at least one of `visible`, in order.
    public static func visible(_ visible: [DesktopPanelSection]) -> [DesktopPanelGroup] {
        allCases.filter { !$0.sections(in: visible).isEmpty }
    }

    /// The group's sections this pairing lists.
    public func sections(in visible: [DesktopPanelSection]) -> [DesktopPanelSection] {
        sections.filter(visible.contains)
    }

    /// The list's search: the group's label, or one of its sections'.
    public func matches(_ query: String, label: String, visible: [DesktopPanelSection], sectionLabel: (DesktopPanelSection) -> String) -> Bool {
        let wanted = query.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        guard !wanted.isEmpty else { return true }
        if label.lowercased().contains(wanted) { return true }
        return sections(in: visible).contains { $0.matches(query, label: sectionLabel($0)) }
    }
}

/// How the desktop shell shares a window between the sidebar, the content and
/// a pane on the right (the bot or group panel, the Inspector, a routine, a
/// page's own rail). The pane always sits beside the content, never over it:
/// when the three do not fit, the sidebar draws its icon rail for as long as
/// the pane is open (the web's automatic rail of a narrow window), and the
/// person's own density and widths come back untouched when it closes.
public struct DesktopColumns: Equatable, Sendable {
    /// The least the content keeps beside a pane or a wide sidebar.
    public static let minContent: Double = 400

    public var sidebar: Double
    public var content: Double
    public var pane: Double
    /// The rail is the window's doing, not the person's choice.
    public var folded: Bool

    /// - Parameters:
    ///   - window: the window's width; 0 before it is measured.
    ///   - sidebar: the width the person chose (the rail's when collapsed).
    ///   - pane: the open pane's width, 0 when none is open.
    ///   - paneMin: the least that pane can be drawn at.
    public static func at(window: Double, sidebar: Double, pane: Double = 0, paneMin: Double = 0) -> DesktopColumns {
        guard window > 0 else { return DesktopColumns(sidebar: sidebar, content: 0, pane: pane, folded: false) }
        let least = pane > 0 ? min(window, pane, paneMin) : 0
        let room = window - least - minContent
        var shown = sidebar
        var folded = false
        if sidebar > DesktopSidebarEdge.railWidth {
            if room >= DesktopSidebarEdge.minWidth {
                shown = min(sidebar, room)
            } else {
                shown = DesktopSidebarEdge.railWidth
                folded = true
            }
        }
        // A split window can be narrower than the rail and the panel
        // together. Give the panel the remaining rail space in that case.
        if shown + least > window { shown = 0 }
        let width = pane > 0 ? max(least, min(pane, window - shown - minContent)) : 0
        return DesktopColumns(sidebar: shown, content: max(0, window - shown - width), pane: width, folded: folded)
    }

    /// Whether a pane that cannot shrink fits beside the content, with the
    /// sidebar on its rail if it must; else it takes the content's place.
    public static func docks(pane: Double, window: Double) -> Bool {
        window - DesktopSidebarEdge.railWidth - pane >= minContent
    }
}

/// The bot panel's widths.
public enum DesktopPanelPlacement {
    /// Bot panel opens at 308 like the reference app (`BOT_PANEL_BOUNDS`, #2141).
    public static let accessibilityWidth: Double = 360
    public static let defaultWidth: Double = 308
    public static let minWidth: Double = 308
    public static let maxWidth: Double = 720

    /// A stored or dragged width, held to the desktop bot panel's 308 to 720
    /// (`BOT_PANEL_BOUNDS`, #2141).
    public static func clampedWidth(_ width: Double?) -> Double {
        guard let width, width.isFinite, width > 0 else { return defaultWidth }
        return min(maxWidth, max(minWidth, width))
    }
}

/// Details > Routines (`RoutineList.tsx` grouped, `routine-display.ts`).
public enum DesktopRoutineList {
    public enum State: Equatable, Sendable { case active, paused, finished }

    /// Active first, then the soonest next run, then by name.
    public static func sorted(_ routines: [Routine]) -> [Routine] {
        routines.sorted { a, b in
            if a.enabled != b.enabled { return a.enabled }
            let left = a.nextRunAt ?? .infinity, right = b.nextRunAt ?? .infinity
            if left != right { return left < right }
            return a.name.localizedCompare(b.name) == .orderedAscending
        }
    }

    /// The line under the name: a consumed one-shot is finished, not paused.
    public static func state(_ routine: Routine, now: Date = Date()) -> State {
        if routine.schedule.type == .once, routine.nextRunAt == nil,
           let at = routine.schedule.at, at <= now.timeIntervalSince1970 * 1000 {
            return .finished
        }
        return routine.enabled ? .active : .paused
    }

    /// The bot's own routines.
    public static func of(botId: String, in routines: [Routine]) -> [Routine] {
        sorted(routines.filter { $0.botId == botId })
    }
}

/// The Library tab's sizes (`formatSize`): bytes under 1 KB, else one
/// decimal of KB or MB, base 1024.
public enum DesktopFileSize {
    public static func format(_ bytes: Int) -> String {
        if bytes < 1024 { return "\(bytes) B" }
        if bytes < 1024 * 1024 { return String(format: "%.1f KB", Double(bytes) / 1024) }
        return String(format: "%.1f MB", Double(bytes) / (1024 * 1024))
    }
}

/// The panel's own bot fields (`PATCH /api/bots/:id`): Permissions (Chief
/// of Staff, ask before contacting other bots, the approval level,
/// proactive) and Access (works on, cloud backend, working folder). Sent
/// when `SurfaceGate.botAccessEdit` allows it (admin, owner's sidecar, or
/// the bot's owner on an organization server).
public struct BotPanelPatch: Encodable, Hashable, Sendable {
    public var chiefOfStaff: Bool?
    public var approvePeerComms: Bool?
    public var approvalMode: String?
    /// Full access asks for a confirmation (`FullAccessWarning`).
    public var confirmFullAccess: Bool?
    public var applyToAllThreads: Bool?
    public var computer: String?
    public var cloudBackend: String?
    public var cwd: String?
    /// Works on: Browser turns the bot's own browser switch on with it.
    public var browser: Bool?
    /// Proactive (`ProactiveMode` raw value).
    public var proactiveMode: String?
    /// Remembered publish target (#2048). Empty string clears (encoded as null).
    public var pageTargetDefault: String?

    public init(chiefOfStaff: Bool? = nil, approvePeerComms: Bool? = nil, approvalMode: String? = nil,
                confirmFullAccess: Bool? = nil, applyToAllThreads: Bool? = nil, computer: String? = nil,
                cloudBackend: String? = nil, cwd: String? = nil, browser: Bool? = nil, proactiveMode: String? = nil,
                pageTargetDefault: String? = nil) {
        self.proactiveMode = proactiveMode
        self.pageTargetDefault = pageTargetDefault
        self.browser = browser
        self.chiefOfStaff = chiefOfStaff
        self.approvePeerComms = approvePeerComms
        self.approvalMode = approvalMode
        self.confirmFullAccess = confirmFullAccess
        self.applyToAllThreads = applyToAllThreads
        self.computer = computer
        self.cloudBackend = cloudBackend
        self.cwd = cwd
    }

    private enum CodingKeys: String, CodingKey {
        case chiefOfStaff, approvePeerComms, approvalMode, confirmFullAccess, applyToAllThreads
        case computer, cloudBackend, cwd, browser, proactiveMode, pageTargetDefault
    }

    public func encode(to encoder: Encoder) throws {
        var container = encoder.container(keyedBy: CodingKeys.self)
        try container.encodeIfPresent(chiefOfStaff, forKey: .chiefOfStaff)
        try container.encodeIfPresent(approvePeerComms, forKey: .approvePeerComms)
        try container.encodeIfPresent(approvalMode, forKey: .approvalMode)
        try container.encodeIfPresent(confirmFullAccess, forKey: .confirmFullAccess)
        try container.encodeIfPresent(applyToAllThreads, forKey: .applyToAllThreads)
        try container.encodeIfPresent(computer, forKey: .computer)
        try container.encodeIfPresent(cloudBackend, forKey: .cloudBackend)
        try container.encodeIfPresent(cwd, forKey: .cwd)
        try container.encodeIfPresent(browser, forKey: .browser)
        try container.encodeIfPresent(proactiveMode, forKey: .proactiveMode)
        if let pageTargetDefault {
            if pageTargetDefault.isEmpty {
                try container.encodeNil(forKey: .pageTargetDefault)
            } else {
                try container.encode(pageTargetDefault, forKey: .pageTargetDefault)
            }
        }
    }

    public var isEmpty: Bool { self == BotPanelPatch() }

    /// Full access always carries its confirmation; the other levels never.
    public static func approval(_ level: ApprovalLevel, allThreads: Bool = true) -> BotPanelPatch {
        level == .full
            ? BotPanelPatch(approvalMode: level.rawValue, confirmFullAccess: true, applyToAllThreads: allThreads)
            : BotPanelPatch(approvalMode: level.rawValue)
    }
}

/// Where a bot works (`WorksOnSetting`): the six choices of the Access
/// section, in the desktop's order. Absent is Auto.
public enum DesktopWorksOn: String, CaseIterable, Hashable, Sendable {
    case auto, cloud, vm, local, browser, off

    /// A saved Off reads as Auto: Off is gone from every menu.
    public static func of(_ bot: Bot) -> DesktopWorksOn {
        let place = bot.computer.flatMap(DesktopWorksOn.init(rawValue:)) ?? .auto
        return place == .off ? .auto : place
    }

    /// The value written: "auto" (the server reads it as Auto and clears
    /// the field), "off", or a place an older build offered.
    public var stored: String { rawValue }
}

/// One webhook as Edit persona > Access lists it (`GET /api/webhooks`, the
/// fields of `shared/webhooks.ts` the card shows; the credential never
/// rides this list).
public struct WebhookListing: Decodable, Hashable, Identifiable, Sendable {
    public var id: String
    public var name: String
    public var botId: String
    public var enabled: Bool
    public var deliveryCount: Int
    /// Public path id. The bearer token never rides this list.
    public var endpointId: String?
    public var lastReceivedAt: Double?
    /// Typed source (`github`, `slack`, ...). Nil on a plain bearer webhook.
    public var sourceType: String?
    public var sourceEvents: [String]
    /// Read-only filter line (`repo: acme/app`). Empty when there is none.
    public var sourceFilters: String
    /// The signing secret is set on the computer. The value is never here.
    public var signingSecretSet: Bool
    /// The routine this webhook starts (2026-10-29): that routine manages it.
    public var routineId: String?
    /// The bearer key's last four characters: all that is ever listed.
    public var tokenLast4: String?
    /// A key made at server start waits to be shown once (reveal).
    public var tokenPending: Bool
    /// Waiting for a first test delivery.
    public var verificationPending: Bool
    public var verifiedAt: Double?

    public init(
        id: String, name: String, botId: String, enabled: Bool, deliveryCount: Int,
        endpointId: String? = nil, lastReceivedAt: Double? = nil, sourceType: String? = nil,
        sourceEvents: [String] = [], sourceFilters: String = "", signingSecretSet: Bool = false,
        routineId: String? = nil, tokenLast4: String? = nil, tokenPending: Bool = false,
        verificationPending: Bool = false, verifiedAt: Double? = nil
    ) {
        self.routineId = routineId
        self.tokenLast4 = tokenLast4
        self.tokenPending = tokenPending
        self.verificationPending = verificationPending
        self.verifiedAt = verifiedAt
        self.id = id
        self.name = name
        self.botId = botId
        self.enabled = enabled
        self.deliveryCount = deliveryCount
        self.endpointId = endpointId
        self.lastReceivedAt = lastReceivedAt
        self.sourceType = sourceType
        self.sourceEvents = sourceEvents
        self.sourceFilters = sourceFilters
        self.signingSecretSet = signingSecretSet
    }

    private enum CodingKeys: String, CodingKey {
        case id, name, botId, enabled, deliveryCount, endpointId, lastReceivedAt, source, sourceNext, signingSecretSet
        case routineId, tokenLast4, tokenPending, verificationPending, verifiedAt
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decode(String.self, forKey: .id)
        name = (try? c.decode(String.self, forKey: .name)) ?? ""
        botId = (try? c.decode(String.self, forKey: .botId)) ?? ""
        enabled = (try? c.decode(Bool.self, forKey: .enabled)) ?? false
        deliveryCount = (try? c.decode(Int.self, forKey: .deliveryCount)) ?? 0
        endpointId = try? c.decodeIfPresent(String.self, forKey: .endpointId)
        lastReceivedAt = try? c.decodeIfPresent(Double.self, forKey: .lastReceivedAt)
        signingSecretSet = (try? c.decodeIfPresent(Bool.self, forKey: .signingSecretSet)) ?? false
        routineId = try? c.decodeIfPresent(String.self, forKey: .routineId)
        tokenLast4 = try? c.decodeIfPresent(String.self, forKey: .tokenLast4)
        tokenPending = (try? c.decodeIfPresent(Bool.self, forKey: .tokenPending)) ?? false
        verificationPending = (try? c.decodeIfPresent(Bool.self, forKey: .verificationPending)) ?? false
        verifiedAt = try? c.decodeIfPresent(Double.self, forKey: .verifiedAt)
        // #4250: a source the previous app release cannot read rides under
        // `sourceNext` (shared/webhooks.ts webhookForApp); this build reads
        // it as `source`, as the desktop's webhookFromServer does.
        let wire = (try? c.decode(WebhookSourceWire.self, forKey: .source))
            ?? (try? c.decode(WebhookSourceWire.self, forKey: .sourceNext))
        if let source = wire {
            sourceType = source.type
            sourceEvents = source.events ?? []
            sourceFilters = WebhookPublicURL.filtersLine(source.filters ?? [:])
        } else {
            sourceType = nil
            sourceEvents = []
            sourceFilters = ""
        }
    }
}

/// A typed trigger's public fields. Filters that are not a list of strings
/// are dropped. A secret is not a field of this object.
private struct WebhookSourceWire: Decodable {
    var type: String?
    var events: [String]?
    var filters: [String: [String]]?

    private enum CodingKeys: String, CodingKey { case type, events, filters }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        type = try c.decodeIfPresent(String.self, forKey: .type)
        events = try c.decodeIfPresent([String].self, forKey: .events)
        filters = try? c.decode([String: [String]].self, forKey: .filters)
    }
}

/// Where deliveries land, without a token (`ingress` on `GET /api/webhooks`).
public struct WebhookIngress: Decodable, Hashable, Sendable {
    public var available: Bool
    public var baseUrl: String
}

/// The URL a person may read. A typed trigger is `/sources/<id>` (the
/// provider signs it). A bearer webhook is `/hooks/<id>` and the token
/// stays on the computer. Anything that could hide a path is refused.
public enum WebhookPublicURL {
    public static func make(baseURL: String?, endpointId: String?, typed: Bool) -> String? {
        guard let endpointId else { return nil }
        let id = endpointId.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !id.isEmpty, id.range(of: #"^[A-Za-z0-9_-]{1,128}$"#, options: .regularExpression) != nil else { return nil }
        let path = (typed ? "/sources/" : "/hooks/") + id
        let base = (baseURL ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        guard !base.isEmpty else { return path }
        let trimmed = base.hasSuffix("/") ? String(base.dropLast()) : base
        guard trimmed.hasPrefix("https://") || trimmed.hasPrefix("http://") else { return path }
        guard !trimmed.contains(" ") else { return path }
        return trimmed + path
    }

    /// Brand names, never translated (`TRIGGER_SOURCES` labels). The
    /// sources that are not a brand (bot email, bot phone, product change)
    /// are the desktop's `triggers.source.*` words, which the app translates
    /// (`isTranslatedSource`).
    public static func sourceLabel(_ type: String) -> String {
        switch type {
        case "github": "GitHub"
        case "gitlab": "GitLab"
        case "slack": "Slack"
        case "teams": "Microsoft Teams"
        case "email": "Outlook"
        case "calendar": "Outlook Calendar"
        case "sentry": "Sentry"
        case "pagerduty": "PagerDuty"
        case "linear": "Linear"
        // not a brand: the app translates it (Localizable "Bot email")
        case "botmail": "Bot email"
        case "telephony": "Bot phone"
        case "perspicax": "Product change"
        default: type
        }
    }

    /// A source named in words (Localizable keys), not a brand.
    public static func isTranslatedSource(_ type: String) -> Bool {
        ["botmail", "telephony", "perspicax"].contains(type)
    }

    /// English label of each typed trigger event kind, the desktop's
    /// `triggers.event.*` words and the app catalog's keys. A kind this
    /// build does not know is shown as sent.
    public static let eventLabels: [String: String] = [
        "pr.opened": "Pull request opened",
        "pr.updated": "Pull request updated (new commits)",
        "pr.merged": "Pull request merged",
        "pr.closed": "Pull request closed without merge",
        "pr.review_requested": "Review requested",
        "pr.review_submitted": "Any review submitted",
        "pr.review_approved": "Review approves",
        "pr.review_changes_requested": "Review requests changes",
        "pr.review_commented": "Review comments only",
        "pr.comment": "PR comment posted",
        "pr.review_comment": "Inline review comment",
        "pr.thread_resolved": "Review thread resolved",
        "pr.thread_reopened": "Review thread reopened",
        "ci.failed": "CI failed",
        "ci.succeeded": "CI succeeded",
        "issue.opened": "Issue opened",
        "push": "Push",
        "release.published": "Release published",
        "mr.opened": "Merge request opened",
        "mr.merged": "Merge request merged",
        "mr.closed": "Merge request closed",
        "pipeline.failed": "Pipeline failed",
        "pipeline.succeeded": "Pipeline succeeded",
        "mention": "@mention of the app",
        "reaction": "Reaction added",
        "message": "Message in a channel",
        "message.created": "New message",
        "message.updated": "Message edited",
        "email.received": "Email received",
        "event.created": "Event created",
        "event.updated": "Event updated",
        "event.cancelled": "Event cancelled",
        "event.starting": "Event starting (connector)",
        "issue.created": "Issue created",
        "issue.resolved": "Issue resolved",
        "issue.assigned": "Issue assigned",
        "issue.archived": "Issue archived",
        "issue.unresolved": "Issue unresolved again",
        "alert.triggered": "Alert triggered",
        "error.created": "Error captured",
        "resource.changed": "Resource changed",
        "incident.triggered": "Incident triggered",
        "incident.acknowledged": "Incident acknowledged",
        "incident.escalated": "Incident escalated",
        "incident.reassigned": "Incident reassigned",
        "incident.resolved": "Incident resolved",
        "issue.updated": "Issue updated",
        "issue.status_changed": "Issue status changed",
        "issue.removed": "Issue removed",
        "issue.labeled": "Issue labeled",
        "comment.created": "Comment added",
        "cycle.completed": "Cycle completed",
        "sms.received": "Text received",
        "call.requested": "Request during a call",
        "call.summary": "Call summary",
    ]

    public static func eventLabel(_ kind: String) -> String? {
        eventLabels[kind]
    }

    public static func filtersLine(_ filters: [String: [String]]) -> String {
        filters.keys.sorted().compactMap { key in
            let values = (filters[key] ?? []).map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }.filter { !$0.isEmpty }
            guard !values.isEmpty else { return nil }
            return "\(key): \(values.joined(separator: ", "))"
        }.joined(separator: " · ")
    }
}

public struct WebhooksResponse: Decodable, Sendable {
    public var webhooks: [WebhookListing]
    public var ingress: WebhookIngress?

    private enum CodingKeys: String, CodingKey { case webhooks, ingress }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        webhooks = (try? c.decode([WebhookListing].self, forKey: .webhooks)) ?? []
        ingress = try? c.decode(WebhookIngress.self, forKey: .ingress)
    }

    /// One bot's webhooks, in the server's order.
    public func of(botId: String) -> [WebhookListing] { webhooks.filter { $0.botId == botId } }
}

private struct WebhookOneResponse: Decodable {
    var webhook: WebhookListing
}

public extension CompanionClient {
    /// `GET /api/webhooks`: the triggers (Edit persona > Access's Webhooks card).
    func webhooks() async throws -> WebhooksResponse {
        try await send(makeRequest("GET", "/api/webhooks"), as: WebhooksResponse.self)
    }

    /// Pause or resume a trigger the computer already has. Creating,
    /// rotating and revealing a secret stay on the computer: this body is
    /// only `enabled`.
    func setWebhookEnabled(id: String, enabled: Bool) async throws -> WebhookListing {
        guard Self.validRouteID(id) else { throw APIError.badURL }
        return try await send(
            try makeRequest("PATCH", "/api/webhooks/\(id)", body: ["enabled": enabled, "verificationPending": false]),
            as: WebhookOneResponse.self
        ).webhook
    }

    /// `PATCH /api/bots/:id` with the panel's own fields.
    func patchBotSettings(botId: String, patch: BotPanelPatch) async throws -> Bot {
        try await send(patchBotSettingsRequest(botId: botId, patch: patch), as: BotResponse.self).bot
    }

    func patchBotSettingsRequest(botId: String, patch: BotPanelPatch) throws -> URLRequest {
        guard Self.validRouteID(botId), !patch.isEmpty else { throw APIError.badURL }
        return try makeRequest("PATCH", "/api/bots/\(botId)", encodedBody: patch)
    }
}

/// What the Computer tab's screen shows (`ComputerPanel` phases, the ones a
/// paired iPad can tell): Auto, Off and Browser never create or wake a
/// computer, so they show a live frame only when one is streaming; a bot
/// pinned to a computer asks it for a picture.
public enum DesktopComputerPhase: Equatable, Sendable {
    /// A picture to draw.
    case picture
    /// "This bot's computer is off".
    case off
    /// "This bot works in the built-in browser: no desktop here".
    case browser
    /// Waiting for the pinned computer's first picture.
    case waiting

    public static func of(worksOn: DesktopWorksOn, hasPicture: Bool) -> DesktopComputerPhase {
        switch worksOn {
        case .off: return .off
        case .browser: return .browser
        case .auto: return hasPicture ? .picture : .off
        case .cloud, .vm, .local: return hasPicture ? .picture : .waiting
        }
    }

    /// Whether the tab may poll the computer for screenshots.
    public static func polls(_ worksOn: DesktopWorksOn) -> Bool {
        switch worksOn {
        case .cloud, .vm, .local: true
        case .auto, .off, .browser: false
        }
    }
}

/// `whenLabel` (src/lib/schedule-label.ts): the time for today, else the
/// short month and day.
public enum DesktopWhenLabel {
    public static func label(_ ms: Double, now: Date = Date(), calendar: Calendar = .current, locale: Locale = .current) -> String {
        let date = Date(timeIntervalSince1970: ms / 1000)
        if calendar.isDate(date, inSameDayAs: now) {
            return date.formatted(Date.FormatStyle(date: .omitted, time: .shortened, locale: locale, calendar: calendar, timeZone: calendar.timeZone))
        }
        return date.formatted(Date.FormatStyle(locale: locale, calendar: calendar, timeZone: calendar.timeZone).month(.abbreviated).day())
    }
}

/// The panel's name, label and description, edited where they show
/// (`InlineEditableText.tsx` `inlineEditCommit`): what leaving the field
/// saves. Nothing when the trimmed text did not change or a required value
/// was emptied; otherwise the trimmed text (an empty optional value clears).
public enum DesktopInlineEdit {
    public static func commit(draft: String, current: String, required: Bool) -> String? {
        let next = draft.trimmingCharacters(in: .whitespacesAndNewlines)
        if next == current.trimmingCharacters(in: .whitespacesAndNewlines) { return nil }
        if required && next.isEmpty { return nil }
        return next
    }
}

/// Edit persona > Access's Works on choices and their notes (`AccessSection.tsx`
/// with `src/lib/place.ts` and `src/lib/feature-flags.ts`).
public enum DesktopWorksOnRules {
    /// Whether this server offers a place (`placeOffered`): every place on
    /// an organization server; an OMB Cloud home has no "this computer" and
    /// no Local VM; elsewhere Cloud only while a Boat or VPS computer is
    /// switched on.
    public static func offered(_ place: DesktopWorksOn, config: ConfigStatus?, organization: Bool) -> Bool {
        switch place {
        case .auto: return true
        case .off: return false
        default: break
        }
        if organization { return true }
        if config?.cloudHome == true { return place != .local && place != .vm }
        if place == .cloud { return cloudComputersOffered(config) }
        return true
    }

    /// A Boat or a VPS computer may be chosen (`cloudComputersOffered`).
    public static func cloudComputersOffered(_ config: ConfigStatus?) -> Bool {
        config?.features?.boatComputer == true || config?.features?.vpsComputer == true
    }

    /// The choices, in the desktop's order (`WORKS_ON_MODES`): Auto, this
    /// computer, Local VM and the cloud computer, each where the server
    /// offers it. A cloud home has no Local VM. Never Off: it hid the
    /// Computer card.
    public static func choices(config: ConfigStatus?, organization: Bool) -> [DesktopWorksOn] {
        [.auto, .local, .vm, .cloud].filter { offered($0, config: config, organization: organization) }
    }

    /// The choice that shows selected: this computer, Local VM or the cloud
    /// computer when saved, Auto for anything else.
    public static func selected(_ place: DesktopWorksOn) -> DesktopWorksOn {
        place == .local || place == .cloud || place == .vm ? place : .auto
    }

    /// The server has a browser engine (`browserAvailable`).
    public static func browserAvailable(_ config: ConfigStatus?) -> Bool {
        config?.browserEngine?.kind == "engine"
    }

    /// The built-in browser switch in Experimental features.
    public static func browserFeature(_ config: ConfigStatus?) -> Bool {
        config?.features?.browser == true
    }

    /// "Works on: Browser" may be chosen (`browserSelectable`).
    public static func browserSelectable(config: ConfigStatus?, modelCanBrowse: Bool) -> Bool {
        browserAvailable(config) && browserFeature(config) && modelCanBrowse
    }

    /// Why Browser cannot be chosen (`browserDisabledReason`).
    public enum BrowserBlock: Equatable, Sendable {
        /// The engine is not installed yet (`browser.notInstalled`).
        case notInstalled
        /// The server's own words.
        case server(String)
        /// `browser.noEngine`.
        case noEngine
        /// Switched off under Experimental features.
        case featureOff
        /// The bot's model cannot use the browser.
        case model
    }

    public static func browserBlock(config: ConfigStatus?) -> BrowserBlock {
        if !browserAvailable(config) {
            let engine = config?.browserEngine
            if engine?.kind == "unavailable", engine?.installable == true { return .notInstalled }
            if engine?.kind == "unavailable", let reason = engine?.reason, !reason.isEmpty { return .server(reason) }
            return .noEngine
        }
        return browserFeature(config) ? .model : .featureOff
    }

    /// The Auto note and the cloud backend show for Auto or Cloud when a
    /// cloud computer is on offer (never on an organization server).
    public static func showsCloudBackend(worksOn: DesktopWorksOn, config: ConfigStatus?, organization: Bool) -> Bool {
        guard !organization, worksOn == .auto || worksOn == .cloud else { return false }
        return config?.cloudHome == true || cloudComputersOffered(config)
    }
}

// MARK: - The iPhone's bot panel

// The iPhone shows the same panel as the iPad and the desktop
// (`BotSettingsDialog.tsx`): the same tabs and persona sections, from the same
// `DesktopPanelTab` / `DesktopPanelSection` rules, full screen. What is the
// phone's own is below: the doors into it, the bot's actions in its top
// bar, and the Library's chips (the conversation's files by kind, and the
// bot's links as one more chip).

/// A way into the bot panel and the tab it opens on.
public enum BotPanelDoor: String, CaseIterable, Hashable, Sendable {
    /// The chat's name capsule (a long press is Threads).
    case nameCapsule
    /// The + sheet's "Bot settings".
    case plusSettings
    /// The chat's computer button.
    case computerButton
    /// The + sheet's Computer.
    case plusComputer

    public var tab: DesktopPanelTab {
        // Computer doors open Activity: the Computer card lives there (#2127).
        switch self {
        case .nameCapsule, .plusSettings, .computerButton, .plusComputer: .activity
        }
    }
}

/// The bot's own actions, in the panel's top bar menu. The desktop keeps
/// them in the sidebar row's menu (Duplicate, Primary Bot, Delete) and has
/// no per-bot template share; the phone has no sidebar under the panel, so
/// they sit together in one menu, each once.
public enum BotPanelAction: String, CaseIterable, Hashable, Sendable {
    case shareTemplate, copyId, duplicate, makePrimary, replacePrimary, delete

    /// What this pairing may do with this bot, in menu order.
    public static func available(gate: SurfaceGate, bot: Bot, viewerId: String) -> [BotPanelAction] {
        var out: [BotPanelAction] = [.shareTemplate, .copyId]
        if gate.allows(.duplicateBot) { out.append(.duplicate) }
        if gate.allows(.primaryBot) {
            switch PrimaryBotRules.menuAction(for: bot, viewerId: viewerId) {
            case .make: out.append(.makePrimary)
            case .replace: out.append(.replacePrimary)
            case nil: break
            }
        }
        // D4: an owner's or an admin's, never another person's bot
        if gate.allows(.botOwnerExtras, bot: bot) { out.append(.delete) }
        return out
    }
}

/// A chip of the Library tab: a kind of the conversation's files
/// (`FilesSection.tsx` `visibleFilters`), or the bot's links.
public enum BotLibraryChip: Hashable, Sendable {
    case files(ThreadFileFilter)
    case links

    public var fileFilter: ThreadFileFilter? {
        if case let .files(filter) = self { return filter }
        return nil
    }

    /// The chips to show: the files' kinds as the desktop shows them (two
    /// kinds or more), then Links when the bot has any. With links and a
    /// single kind of file, All stands for the files.
    public static func visible(counts: [ThreadFileFilter: Int], selected: BotLibraryChip, links: Int) -> [BotLibraryChip] {
        let kinds = ThreadFileRules.visibleFilters(counts: counts, selected: selected.fileFilter ?? .all).map(BotLibraryChip.files)
        guard links > 0 || selected == .links else { return kinds }
        return (kinds.isEmpty ? [.files(.all)] : kinds) + [.links]
    }
}

// MARK: - The bot's one "..." menu

/// One entry of the bot's one "..." menu (`BotActionsMenu.tsx`, lot 6
/// 2026-11-01): Make / Replace primary, Redo the wizard, Share (org);
/// Export the conversation and the bot (.zip); Archive, Delete, and in
/// Advanced mode the Inspector. Edit bot and Rename left the menu (the
/// Edit button and the Name field cover them). Delete left Edit bot's
/// root and lives here. "Put on the desktop" floats a window: desktop only.
/// `editBot` and `rename` stay in the enum for older callers and tests.
public enum BotActionsMenuItem: String, CaseIterable, Hashable, Sendable {
    case editBot, redoWizard, rename, share, makePrimary, replacePrimary
    case copyConversation, downloadConversation, exportZip
    case archive, delete, inspector
}

public struct BotActionsMenuPlan: Hashable, Sendable {
    /// The entries, one group per run between the desktop's dividers; the
    /// second group is the export, under its heading.
    public var groups: [[BotActionsMenuItem]]
    /// Set when Archive is shown but may not run now (the desktop's hint).
    public var archiveBlock: BotArchiveBlock?

    public var items: [BotActionsMenuItem] { groups.flatMap { $0 } }

    public func enables(_ item: BotActionsMenuItem) -> Bool {
        item != .archive || archiveBlock == nil
    }

    /// - Parameters:
    ///   - viewerId: the viewer as the server knows them; nil keeps the
    ///     Primary Bot entry out, as the sidebar's menu does.
    ///   - editable: the pairing lists at least one section of the editor
    ///     (gates Redo the wizard).
    ///   - zipExport: `showBotZipExport` (the bot's owner or an admin, not
    ///     through a sidecar).
    ///   - inspector: the Inspector is offered where the pairing shows it.
    ///   - activeBotCount: bots not archived, for Archive's "keep one".
    ///   - wizard: "Redo the wizard" (2026-10-26), for whoever may change the bot.
    ///   - editBot: the desktop's first entry, Edit bot (`BotActionsMenu.tsx`
    ///     "edit-bot"), where the bot editor is the desktop's window (the
    ///     iPad desktop shell, 2026-11-03); the phone keeps its Edit button.
    public init(gate: SurfaceGate, bot: Bot, viewerId: String?, editable: Bool, zipExport: Bool,
                inspector: Bool = false, activeBotCount: Int, wizard: Bool = false, editBot: Bool = false) {
        var first: [BotActionsMenuItem] = editBot ? [.editBot] : []
        // Lot 6: Make / Replace primary first, then Redo the wizard, then
        // Share with people. Edit bot and Rename are gone (duplicates).
        if let viewerId, gate.allows(.primaryBot) {
            switch PrimaryBotRules.menuAction(for: bot, viewerId: viewerId) {
            case .make: first.append(.makePrimary)
            case .replace: first.append(.replacePrimary)
            case nil: break
            }
        }
        if editable, wizard { first.append(.redoWizard) }
        if gate.allows(.botSharing) { first.append(.share) }
        var export: [BotActionsMenuItem] = [.copyConversation, .downloadConversation]
        if zipExport { export.append(.exportZip) }
        var last: [BotActionsMenuItem] = []
        var block: BotArchiveBlock?
        if gate.allows(.archiveBot, bot: bot) {
            last.append(.archive)
            if bot.chiefOfStaff == true { block = .primary } else if activeBotCount <= 1 { block = .lastActive }
        }
        // Delete: owner or admin extras (same gate as the sidebar row menu)
        if gate.allows(.botOwnerExtras, bot: bot) { last.append(.delete) }
        if inspector, gate.allows(.inspector, bot: bot) { last.append(.inspector) }
        groups = [first, export, last].filter { !$0.isEmpty }
        archiveBlock = block
    }
}
