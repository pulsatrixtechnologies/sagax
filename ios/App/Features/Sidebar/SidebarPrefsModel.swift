// The sidebar preferences on the phone (matrix package WP6: SB2, SB7, SB8,
// SB10, SB25): one store for the home, its menus and Settings > Appearance.
//
// It does what src/lib/user-preferences-sync.ts does for the desktop page:
// on an organization server the person's record (GET /api/me/preferences)
// wins when it is read, the first time it is empty this phone offers what it
// had (the migration of the local copy), and every change is saved back at
// once (PATCH of only the keys it changed:
// `CompanionClient.saveSidebarPreferences`). A save on any of the person's
// devices comes back to every one as a `preferences` frame on the live
// stream (`receive`), so a section deleted on the desktop leaves the phone
// within seconds and the other way round. Anywhere else the route answers
// 404 and the values stay on this phone, per pairing, as they stay in one
// browser's localStorage. A save that fails is retried at the next read,
// the local value winning for those keys.
import CompanionCore
import SwiftUI

@MainActor
final class SidebarPrefsModel: ObservableObject {
    static let shared = SidebarPrefsModel()

    @Published private(set) var prefs = SidebarPrefs()
    /// The server keeps them (organization server): the sections are the
    /// person's own.
    @Published private(set) var synced = false
    /// A refused personal-section edit, for the home's alert.
    @Published var editError: String?

    private var connectionID: String?
    /// Keys changed here and not yet on the server.
    private var pending = Set<String>()
    private var pushing = false
    private var pushAgain = false

    private static func storageKey(_ connectionID: String) -> String { "companion.sidebarPrefs.\(connectionID)" }

    // MARK: Reads

    /// The thread lists and controls (Settings > Appearance > Threads). Off
    /// by default, as on the desktop (`SHOW_THREADS_DEFAULT`, "Single stream
    /// is the default"): one conversation per bot until the person turns
    /// threads on, on any of their devices (`omb-show-threads` is synced).
    var showThreads: Bool {
#if DEBUG
        let arguments = ProcessInfo.processInfo.arguments
        // UI tests: the desktop's default (threads hidden) on a fixture
        if arguments.contains("-threads-hidden") { return false }
        // the offline preview fixtures were written with threads shown
        if prefs.showThreads == nil, arguments.contains("-store-preview") { return true }
#endif
        return prefs.showThreads ?? SidebarPrefs.showThreadsDefault
    }

    /// Settings > Appearance > Threads location (#210): per device, never
    /// synced, the desktop's own key.
    @Published private(set) var threadsLocation = ThreadsLocation.parse(UserDefaults.standard.string(forKey: ThreadsLocation.storageKey))

    /// Every thread element on iPhone and iPad, from the switch and the
    /// location: the one place the views ask (`ThreadSurface`). Published
    /// values only, so a change on this phone or a `preferences` frame from
    /// the desktop redraws every view that reads it, without a relaunch.
    var threads: ThreadSurfaces { ThreadSurfaces(showThreads: showThreads, location: threadsLocation) }

    /// Where a bot's threads show: under its row, or in the chat header.
    var threadsPlacement: ThreadsPlacement { threads.placement }

    func setThreadsLocation(_ location: ThreadsLocation) {
        threadsLocation = location
        UserDefaults.standard.set(location.rawValue, forKey: ThreadsLocation.storageKey)
    }

    /// The person's own sections on an organization server, nil elsewhere.
    var personal: PersonalSections? { synced ? (prefs.personalSections ?? .empty) : nil }

    func viewerID(_ session: Session) -> String {
        if let principal = session.account?.principalId?.trimmingCharacters(in: .whitespaces), !principal.isEmpty {
            return principal.lowercased()
        }
        return session.account?.email?.trimmingCharacters(in: .whitespaces).lowercased() ?? "local-owner"
    }

    func layout(_ session: Session) -> SidebarLayout {
        let state = session.state
        let key = LayoutKey(
            bots: state.bots, rooms: state.rooms, sectionOrder: state.sectionOrder,
            prefs: prefs, personal: personal, viewerId: viewerID(session)
        )
        // A token or a cursor publish leaves every input as it was (the
        // arrays share their buffers, so the compare is O(1)): the sidebar
        // reuses the last layout instead of re-filtering the roster (#3029).
        if let memo = layoutMemo, memo.key == key { return memo.layout }
        let layout = state.sidebarLayout(prefs: key.prefs, personal: key.personal, viewerId: key.viewerId)
        layoutMemo = (key, layout)
        return layout
    }

    private struct LayoutKey: Equatable {
        var bots: [Bot]
        var rooms: [Room]
        var sectionOrder: [String]
        var prefs: SidebarPrefs
        var personal: PersonalSections?
        var viewerId: String
    }

    private var layoutMemo: (key: LayoutKey, layout: SidebarLayout)?

    func isCollapsed(_ id: String) -> Bool { prefs.collapsed.contains(id) }

    // MARK: Loading

    /// Switches to the pairing's own values (what this phone stored for it).
    func attach(_ session: Session) {
        let id = session.connection?.id
        guard id != connectionID else { return }
        connectionID = id
        pending = []
        synced = false
        prefs = SidebarPrefs()
        guard let id else { return }
        if let raw = UserDefaults.standard.string(forKey: Self.storageKey(id)),
           let values = try? JSONDecoder().decode([String: String].self, from: Data(raw.utf8)) {
            prefs = SidebarPrefs(values: values)
        }
        if prefs.values[SidebarPrefKey.collapsedSections] == nil {
            migrateLegacyCollapsed()
        }
        applyPersonValues()
    }

    /// Reads the person's record when the server keeps one.
    func load(_ session: Session) async {
        attach(session)
        guard let client = session.settingsClient, let id = connectionID else { return }
        let record: UserPreferences?
        do {
            record = try await client.sidebarPreferenceRecord()
        } catch {
            return // offline: what this phone has stands
        }
        guard id == connectionID else { return }
        guard let record else {
            synced = false
            await readComputerHdMascots(client)
            return
        }
        synced = true
        if record.stored {
            prefs = prefs.receiving(record.preferences, pending: pending)
        } else {
            // the first time: what this phone already had
            pending.formUnion(prefs.values.keys)
        }
        persist()
        offerLanguage(session)
        applyPersonValues()
        seedIfNeeded(session)
        await push(session)
    }

    /// The person's record as another device (or this one) just saved it:
    /// the `preferences` frame of the live stream.
    func receive(_ session: Session, _ record: UserPreferences) {
        guard synced, session.connection?.id == connectionID else { return }
        let next = prefs.receiving(record.preferences, pending: pending)
        guard next != prefs else { return }
        prefs = next
        persist()
        applyPersonValues()
    }

    // MARK: Writes

    func update(_ session: Session, _ edit: (inout SidebarPrefs) -> Void) {
        attach(session)
        var next = prefs
        edit(&next)
        let changed = next.changedKeys(from: prefs)
        guard !changed.isEmpty else { return }
        prefs = next
        persist()
        guard synced else { return }
        pending.formUnion(changed)
        Task { await push(session) }
    }

    private func push(_ session: Session) async {
        guard synced, !pending.isEmpty, let client = session.settingsClient else { return }
        if pushing {
            pushAgain = true
            return
        }
        pushing = true
        defer { pushing = false }
        repeat {
            pushAgain = false
            let keys = pending
            let sent = keys.reduce(into: [String: String?]()) { $0[$1] = prefs.values[$1] }
            do {
                try await client.saveSidebarPreferences(sent)
                for key in keys where prefs.values[key] == sent[key] ?? nil { pending.remove(key) }
            } catch {
                return // kept: the next read sends them again
            }
        } while pushAgain && !pending.isEmpty
    }

    private func persist() {
        guard let id = connectionID, let data = try? JSONEncoder().encode(prefs.values) else { return }
        UserDefaults.standard.set(String(decoding: data, as: UTF8.self), forKey: Self.storageKey(id))
    }

    /// The home folded sections by name before they followed the person.
    private func migrateLegacyCollapsed() {
        let legacy = CollapsedSections.decode(UserDefaults.standard.string(forKey: CollapsedSections.key) ?? "[]")
        let ids = legacy.sorted().compactMap(HomeSectionKey.sectionID(forLegacy:))
        if !ids.isEmpty { prefs.setCollapsed(ids) }
    }

    // MARK: Organization server: the person's own sections

    /// The first value for a person who never had one (Sidebar.tsx seeds it
    /// once the roster has arrived).
    func seedIfNeeded(_ session: Session) {
        guard synced, prefs.personalSections == nil,
              !session.state.bots.isEmpty || !session.state.rooms.isEmpty else { return }
        let seeded = PersonalSections.seed(
            bots: session.state.bots, rooms: session.state.rooms,
            sections: session.state.sectionOrder, viewerId: viewerID(session)
        )
        update(session) { $0.setPersonalSections(seeded) }
    }

    /// Applies a section edit; the sentence to show when it was refused.
    @discardableResult
    func editPersonal(_ session: Session, _ edit: (PersonalSections) -> Result<PersonalSections, PersonalSectionError>) -> String? {
        switch edit(personal ?? .empty) {
        case let .success(next):
            update(session) { $0.setPersonalSections(next) }
            return nil
        case let .failure(error):
            return error.message
        }
    }

    func renamePersonal(_ session: Session, _ name: String, to newName: String) -> String? {
        let failed = editPersonal(session) { $0.renaming(name, to: newName) }
        if failed == nil {
            let trimmed = newName.trimmingCharacters(in: .whitespacesAndNewlines)
            update(session) { $0.renameSectionID(from: name, to: trimmed) }
        }
        return failed
    }

    func deletePersonal(_ session: Session, _ name: String) {
        guard let personal else { return }
        update(session) { $0.setPersonalSections(personal.deleting(name)) }
    }

    /// Files a bot or a group in one of the person's sections ("" puts it
    /// back in Unassigned).
    func assignPersonal(_ session: Session, key: String, to name: String) -> String? {
        let known = Set(session.state.bots.map { PersonalSections.itemKey(bot: $0.id) }
            + session.state.rooms.map { PersonalSections.itemKey(group: $0.id) })
        return editPersonal(session) { $0.assigning(key, to: name, known: known) }
    }

    // MARK: Folding and order

    func toggleCollapsed(_ session: Session, _ id: String) {
        update(session) { $0.setCollapsed(SidebarSectionID.toggle($0.collapsed, id)) }
    }

    func setAllCollapsed(_ session: Session, _ ids: [String]) {
        update(session) { $0.setCollapsed(ids) }
    }

    /// A whole new section order (the iPad sidebar's drag, DD1).
    func setSectionOrder(_ session: Session, _ ids: [String]) {
        update(session) { $0.setSectionOrder(ids) }
    }

    func moveSection(_ session: Session, _ name: String, by direction: Int) {
        guard let next = layout(session).order(moving: name, by: direction, saved: prefs.sectionOrder) else { return }
        update(session) { $0.setSectionOrder(next) }
    }

    // MARK: Hidden

    func hide(_ session: Session, _ kind: HiddenKind, _ id: String) {
        update(session) { $0.setHidden($0.hidden.hiding(kind, id, at: (Date().timeIntervalSince1970 * 1000).rounded())) }
    }

    func hide(_ session: Session, room: Room) {
        let key = SidebarHidden.groupKey(room, viewerId: viewerID(session))
        if key.hasPrefix("person:") {
            hide(session, .person, String(key.dropFirst("person:".count)))
        } else {
            hide(session, .group, room.id)
        }
    }

    func show(_ session: Session, _ keys: [String]) {
        update(session) { $0.setHidden($0.hidden.showing(keys)) }
    }

    func setUnhide(_ session: Session, people: Bool? = nil, bots: Bool? = nil) {
        update(session) {
            var hidden = $0.hidden
            if let people { hidden.unhidePeople = people }
            if let bots { hidden.unhideBots = bots }
            $0.setHidden(hidden)
        }
    }

    /// Opening a closed conversation with a person reopens it (#219).
    func reopenIfClosed(_ session: Session, room: Room) {
        guard let next = prefs.hidden.reopening(room, viewerId: viewerID(session)) else { return }
        update(session) { $0.setHidden(next) }
    }

    /// A new message brings a hidden entry back, per the person's setting.
    func unhideNewMessages(_ session: Session) {
        let hidden = prefs.hidden
        guard !hidden.items.isEmpty else { return }
        let keys = hidden.entriesToUnhide(state: session.state, viewerId: viewerID(session))
        if !keys.isEmpty { show(session, keys) }
    }

    func setShowThreads(_ session: Session, _ on: Bool) {
        update(session) { $0.setShowThreads(on) }
    }

    // MARK: The person's other preferences (PersonPreferences.swift)

    /// The language picked on this phone (Settings > Language) becomes the
    /// person's: the server words pushes, rule texts and its own replies in
    /// it, and the desktop follows (src/lib/language-preference.ts).
    func setLanguage(_ session: Session, _ choice: String) {
        let code = PersonLanguage.stored(fromApp: choice)
        guard prefs.languageCode != code else { return }
        update(session) { $0.setLanguageCode(code) }
    }

    /// A record without a language takes the one this phone already chose.
    private func offerLanguage(_ session: Session) {
        guard synced, prefs.languageCode == nil else { return }
        let choice = UserDefaults.standard.string(forKey: PrefKey.language) ?? AppLanguage.system.rawValue
        guard choice != AppLanguage.system.rawValue else { return }
        update(session) { $0.setLanguageCode(PersonLanguage.stored(fromApp: choice)) }
    }

    /// The record's values that live outside this model: the app language
    /// and the theme's bot accent (ThemeStore reads `prefs` directly).
    private func applyPersonValues() {
        NotificationSounds.applyChoice(prefs.notificationSound)
        // the language follows the person only where the server keeps it
        guard synced else { return }
        if let code = prefs.languageCode,
           let choice = PersonLanguage.app(fromStored: code, available: AppLanguage.allCases.filter { $0 != .system }.map(\.rawValue)),
           UserDefaults.standard.string(forKey: PrefKey.language) ?? AppLanguage.system.rawValue != choice {
            UserDefaults.standard.set(choice, forKey: PrefKey.language)
        }
    }

    var botAccent: Bool { prefs.botAccent }
    func setBotAccent(_ session: Session, _ on: Bool) { update(session) { $0.setBotAccent(on) } }

    var botBubble: Bool { prefs.botBubble }
    func setBotBubble(_ session: Session, _ on: Bool) { update(session) { $0.setBotBubble(on) } }

    func showsAvatarFailure(_ chat: Chat, in session: Session) -> Bool {
        guard prefs.keepAvatarOnFailure, case let .bot(bot) = chat else { return false }
        return lastVisibleStepFailed(session.visibleTranscript(forThread: bot.threadId), unread: bot.unread)
    }

    var botReplyBubbles: Bool { prefs.botReplyBubbles }
    func setBotReplyBubbles(_ session: Session, _ on: Bool) { update(session) { $0.setBotReplyBubbles(on) } }
    var streamReplies: Bool { prefs.streamReplies }
    func setStreamReplies(_ session: Session, _ on: Bool) { update(session) { $0.setStreamReplies(on) } }

    var hdMascots: Bool { prefs.hdMascots }
    func setHdMascots(_ session: Session, _ on: Bool) {
        update(session) { $0.setHdMascots(on) }
        // a personal computer keeps it with its look (/api/me/appearance); an organization server got it above
        guard !synced, let client = session.settingsClient else { return }
        Task { await client.saveHdMascotsPreference(on) }
    }

    /// A personal computer's HD mascots switch, worn here (its desktop
    /// shares it through /api/me/appearance). Absent: this phone's stands.
    func readComputerHdMascots(_ session: Session) async {
        guard !synced, let client = session.settingsClient else { return }
        await readComputerHdMascots(client)
    }

    private func readComputerHdMascots(_ client: CompanionClient) async {
        let id = connectionID
        guard let value = await client.hdMascotsPreference(), id == connectionID, !synced else { return }
        var next = prefs
        next.setHdMascots(HdMascots.enabled(value))
        guard next != prefs else { return }
        prefs = next
        persist()
    }

    var uiLayout: UILayout { prefs.uiLayout }
    var showPanelPermissions: Bool { prefs.values[PersonPrefKey.showPanelPermissions] == "1" }

    func setShowPanelPermissions(_ session: Session, _ on: Bool) {
        update(session) { $0.values[PersonPrefKey.showPanelPermissions] = on ? "1" : "0" }
    }

    func changeUILayout(_ session: Session, _ edit: (inout UILayout) -> Void) {
        update(session) { prefs in
            var layout = prefs.uiLayout
            let before = layout.encoded
            edit(&layout)
            if layout.encoded != before { prefs.setUILayout(layout) }
        }
    }

    var showSuggestions: Bool { prefs.showSuggestions }
    func setShowSuggestions(_ session: Session, _ on: Bool) { update(session) { $0.setShowSuggestions(on) } }

    /// The bot panel's head, centred or on the leading edge (`sagax.botPanelHeadAlign.v1`).
    var botPanelHeadAlign: BotPanelHeadAlign { prefs.botPanelHeadAlign }
    func setBotPanelHeadAlign(_ session: Session, _ align: BotPanelHeadAlign) { update(session) { $0.setBotPanelHeadAlign(align) } }

    var duetThread: Bool {
        guard UIDevice.current.userInterfaceIdiom == .phone else { return false }
        #if DEBUG
        if ProcessInfo.processInfo.arguments.contains("-store-preview"),
           let layout = UserDefaults.standard.string(forKey: PersonPrefKey.interfaceLayout) {
            return layout == "duet"
        }
        #endif
        return prefs.values[PersonPrefKey.interfaceLayout] == "duet"
    }

    var readReceipts: Bool { prefs.readReceipts }
    func setReadReceipts(_ session: Session, _ on: Bool) { update(session) { $0.setReadReceipts(on) } }

    var notificationSound: NotificationSoundChoice { prefs.notificationSound }
    func setNotificationSound(_ session: Session, _ choice: NotificationSoundChoice) {
        update(session) { $0.setNotificationSound(choice) }
        NotificationSounds.applyChoice(choice)
    }

    func routineScope(_ session: Session) -> RoutineScopePrefs {
        prefs.routineScope(for: session.account?.principalId)
    }

    func setRoutineScope(_ session: Session, _ scope: RoutineScopePrefs) {
        guard routineScope(session) != scope else { return }
        update(session) { $0.setRoutineScope(scope, for: session.account?.principalId) }
    }

    // MARK: Team map

    /// The Team map's bot order follows the person on an organization
    /// server (TeamCanvas.tsx keeps it in the same record); elsewhere it
    /// stays on this phone (TeamMapModel).
    var teamBotOrders: [String: [String]]? { synced ? prefs.teamBotOrders : nil }

    func setTeamBotOrders(_ session: Session, _ orders: [String: [String]]) {
        update(session) { $0.setTeamBotOrders(orders) }
    }
}

extension Session {
    /// Changes when a message or an unread mark arrives, or the roster's
    /// membership changes: when a hidden entry may come back.
    var rosterSignature: [String] {
        state.bots.map { "\($0.id):\($0.unread):\(state.messages[$0.threadId]?.last?.at ?? 0):\($0.tasks?.compactMap(\.updatedAt).max() ?? 0)" }
            + state.rooms.map { "\($0.id):\($0.unread):\(state.messages[$0.threadId]?.last?.at ?? 0)" }
    }
}

extension PersonalSectionError {
    /// The desktop sidebar's sentences (`sectionEditMessage`).
    var message: String {
        switch self {
        case .reserved: String(localized: "Unassigned already holds what is in no section. Choose another name.")
        case .exists: String(localized: "You already have a section with that name.")
        case .full: String(localized: "Your sections hold too much to save. Empty one first.")
        case .badName, .missing: String(localized: "Section name")
        }
    }
}

/// The home's section keys and the desktop's section ids. The phone splits
/// the desktop's Unassigned into Bots and Group Chats: both fold together.
enum HomeSectionKey {
    static let attention = "__attention"
    static let bots = "__bots"
    static let groups = "__groups"
    static let botChats = "__botchats"

    /// The desktop id a home section folds under; nil for the phone's own
    /// (Needs attention), which stays on this phone.
    static func sectionID(for key: String) -> String? {
        switch key {
        case attention: nil
        case bots, groups: SidebarSectionID.general
        case botChats: SidebarSectionID.botChats
        default: SidebarSectionID.user(key)
        }
    }

    static func sectionID(forLegacy key: String) -> String? { sectionID(for: key) }
}

private struct SidebarShowsThreadsKey: EnvironmentKey {
    static let defaultValue = true
}

extension EnvironmentValues {
    /// The thread lists and thread controls under every bot row: Settings >
    /// Appearance > Threads on, with Threads location "In the sidebar".
    var sidebarShowsThreads: Bool {
        get { self[SidebarShowsThreadsKey.self] }
        set { self[SidebarShowsThreadsKey.self] = newValue }
    }
}
