// The chat's top bar (reference 02): back, the name capsule and its menu,
// and the computer button. Split out of ChatView.swift so the iPhone and the
// iPad desktop layout share it.
import SwiftUI
import CompanionCore
import UIKit

extension ChatView {
    var mascotState: MausState { MausState.forChat(current, in: session) }

    @ViewBuilder
    var headerBar: some View {
        if let duetHome { duetHeader(duetHome) } else { standardHeaderBar }
    }

    private var standardHeaderBar: some View {
        ZStack {
            HStack(spacing: 0) {
                // chevron ink 8.7 x 15.3 pt, optically centred at x 39.7
                GlassCircleButton(
                    systemImage: "chevron.left", accessibilityLabel: "Back",
                    glyphSize: 18, glyphOffset: CGSize(width: 0.85, height: -0.25)
                ) { dismiss() }
                    .chatGlassRim(Circle())
                    .overlay(alignment: .topTrailing) {
                        if unreadElsewhere > 0 {
                            Text(verbatim: "\(unreadElsewhere)")
                                .font(.system(size: 11, weight: .semibold))
                                .foregroundStyle(Theme.accentInk)
                                .padding(.horizontal, 5)
                                .frame(minWidth: 18, minHeight: 18)
                                .background(Theme.unreadDot, in: Capsule())
                                .offset(x: 4, y: -4)
                                .allowsHitTesting(false)
                                .accessibilityLabel(Text(String(localized: "\(unreadElsewhere) unread elsewhere")))
                        }
                    }
                Spacer(minLength: 8)
                // Settings > Experimental's development context pods, while
                // the conversation looks like development work
                if devPodsAvailable {
                    DevPodsHeaderButton(active: showingDevPods) { openDevPods() }
                        .padding(.trailing, 8)
                        .transition(.opacity)
                }
                if let threads = headerThreadCount {
                    threadsButton(count: threads)
                        .padding(.trailing, 8)
                }
                if sidebarPrefs.uiLayout.grokShows("chatMenu") { chatMoreButton }
            }
            ChatNameCapsule(chat: current, state: mascotState, animated: !callPillShown) { openProfile() }
                .environment(\.pauseAvatarPictures, callPillShown)
                // narrower beside the dev pods or threads button, so they never meet
                .frame(maxWidth: devPodsAvailable || headerThreadCount != nil ? 170 : 230)
                // a menu of one action is none: a plain tap already does it
                .contextMenu { if nameCapsuleHasMenu { nameCapsuleMenu } }
                .overlay {
                    // a conversation with nothing to open: the name opens
                    // the same actions as the composer's +
                    if nameOpensActions {
                        Menu { plusActionList } label: { Color.clear.contentShape(Capsule()) }
                            .menuOrder(.fixed)
                            .accessibilityLabel(Text(PeopleDirectory.shared.name(current, session: session)))
                            .accessibilityIdentifier("chat-name-actions")
                    }
                }
                .accessibilityLabel(Text(PeopleDirectory.shared.name(current, session: session)))
                // The thread is no longer drawn in the header; VoiceOver
                // (and the UI tests) still hear which one is open.
                .accessibilityValue(Text(current.supportsTasks ? current.threadTitle : current.subtitle))
                .accessibilityHint(Text(current.isBot
                    ? String(localized: "Opens the profile. Touch and hold for threads.")
                    : String(localized: "Opens the conversation options.")))
                .accessibilityIdentifier("chat-name")
        }
        .padding(.horizontal, Theme.Metric.screenEdge)
        .padding(.top, Theme.isGrok ? GrokLook.headerTop : 6)
        .clearsWindowControls()
        .frame(maxWidth: CompanionLayout.headerWidth)
        .frame(maxWidth: .infinity)
    }

    /// The "..." at the top right (the reference design iOS 1.14): the profile, the
    /// computer (it had its own button before), the threads the name's
    /// long press offers, then sharing and the bot's id.
    /// A bot's threads, one touch away from its chat while Show threads is
    /// on, whatever the location (owner 2026-10-19: a new thread, one the bot
    /// opened in parallel, was announced but could not be reached). Threads
    /// off (TestFlight 79, 2026-10-26): no button, the single stream is
    /// all there is. Nil below two threads.
    var headerThreadCount: Int? {
        guard case let .bot(bot) = current, threadPrefs.threads.allows(.headerButton) else { return nil }
        let live = session.state.bot(bot.id) ?? bot
        let count = live.threadGroups(queuedThreadIds: session.state.queuedThreadIds).reduce(0) { $0 + $1.tasks.count }
        return threadPrefs.threads.headerButtonCount(threadCount: count)
    }

    /// Sibling threads that want a look: working, waiting on the person,
    /// unread, queued. Drawn as a dot on the threads button.
    var threadsNeedingAttention: Int {
        guard case let .bot(bot) = current else { return 0 }
        let live = session.state.bot(bot.id) ?? bot
        let queued = session.state.queuedThreadIds
        return (live.tasks ?? []).filter { task in
            task.threadId != threadId && !task.isHiddenFromPerson && (task.unread == true || task.busy == true
                || task.activity == "working" || task.activity == "waiting-on-you" || queued.contains(task.threadId))
        }.count
    }

    /// The threads button: the thread list (TaskManagerView), where one
    /// touch switches this chat.
    func threadsButton(count: Int) -> some View {
        let attention = threadsNeedingAttention
        return Button {
            Haptics.selection()
            showingTasks = true
        } label: {
            Image(systemName: "square.stack")
                .font(.system(size: 16, weight: .semibold))
                .foregroundStyle(Theme.textPrimary)
                .frame(width: Theme.Metric.glassLarge, height: Theme.Metric.glassLarge)
                .contentShape(Circle())
        }
        .buttonStyle(.plain)
        .themeGlass(Circle())
        .chatGlassRim(Circle())
        .overlay(alignment: .topTrailing) {
            if attention > 0 {
                Circle()
                    .fill(Theme.unreadDot)
                    .frame(width: 10, height: 10)
                    .offset(x: -2, y: 2)
                    .allowsHitTesting(false)
            }
        }
        .accessibilityLabel(Text("All threads"))
        .accessibilityValue(Text(attention > 0
            ? String(localized: "\(count) threads, \(attention) with news")
            : String(localized: "\(count) threads")))
        .accessibilityIdentifier("chat-threads")
    }

    var chatMoreButton: some View {
        Menu {
            chatMoreItems
        } label: {
            Image(systemName: "ellipsis")
                .font(.system(size: 17, weight: .semibold))
                .foregroundStyle(Theme.textPrimary)
                .frame(width: Theme.Metric.glassLarge, height: Theme.Metric.glassLarge)
                .contentShape(Circle())
        }
        .buttonStyle(.plain)
        .themeGlass(Circle())
        .chatGlassRim(Circle())
        .simultaneousGesture(TapGesture().onEnded { Haptics.selection() })
        .accessibilityLabel(Text("More"))
        .accessibilityIdentifier("chat-more")
    }

    @ViewBuilder
    var chatMoreItems: some View {
        // Lot 6: View profile, Find in chat, Watch computer, then threads;
        // Share transcript, Share as Template, Copy ID, Delete.
        if case .bot = current {
            Button { openProfile() } label: {
                Label(String(localized: "View profile"), systemImage: "person.crop.circle")
            }
            .accessibilityIdentifier("chat-more.profile")
            if session.surfaceGate.allows(.findInConversation) {
                Button { openFind() } label: {
                    Label(String(localized: "Find in chat"), systemImage: "magnifyingglass")
                }
                .accessibilityIdentifier("chat-more.find")
            }
            Button { openPanel(.computerButton) } label: {
                Label(String(localized: "Watch computer"), systemImage: "display")
            }
            .accessibilityIdentifier("header-computer")
        }
        nameCapsuleMenu
        Divider()
        Button {
            Task {
                if let url = await session.export(threadId: current.threadId, format: "markdown") {
                    shareFile = ShareFile(url: url)
                }
            }
        } label: {
            Label(String(localized: "Share transcript"), systemImage: "square.and.arrow.up")
        }
        .accessibilityIdentifier("chat-more.share")
        if case let .bot(bot) = current {
            Button { sharingTemplate = bot } label: {
                Label(String(localized: "Share as Template"), systemImage: "link")
            }
            .accessibilityIdentifier("chat-more.share-template")
            Button {
                UIPasteboard.general.string = bot.id
                Haptics.selection()
            } label: {
                Label(String(localized: "Copy ID"), systemImage: "doc.on.clipboard")
            }
            .accessibilityIdentifier("chat-more.copy-id")
            if session.surfaceGate.allows(.botOwnerExtras, bot: bot) {
                Divider()
                Button(role: .destructive) { confirmingDeleteBot = true } label: {
                    Label(String(localized: "Delete bot…"), systemImage: "trash")
                }
                .accessibilityIdentifier("chat-more.delete")
            }
        }
    }

    /// Touch and hold the name: threads and the profile.
    @ViewBuilder
    var nameCapsuleMenu: some View {
        // A bot's threads live here while Threads location is the chat
        // header (#143, #210); in sidebar mode they are under its home row
        // and the header offers none. Rooms are unchanged.
        if current.supportsTasks, threadPrefs.threads.nameMenuThreads(isBot: current.isBot) {
            Button { showingTasks = true } label: {
                Label(String(localized: "Threads"), systemImage: "square.stack")
            }
            if case let .bot(bot) = current {
                Button {
                    Task {
                        let choice = NewThreadChoice.ordinary(orgDefaultConfidential: session.confidentialThreadsByDefault)
                        if let created = await session.createTask(for: bot, title: nil, confidential: choice.confidential) {
                            selectedThreadId = created.threadId
                        }
                    }
                } label: {
                    Label(String(localized: "New thread"), systemImage: "plus.square.on.square")
                }
                Button {
                    Task {
                        if let created = await session.createTask(for: bot, title: nil, confidential: true) {
                            selectedThreadId = created.threadId
                        }
                    }
                } label: {
                    Label(String(localized: "New confidential thread"), systemImage: ConfidentialBanner.symbol)
                }
                .accessibilityIdentifier("new-confidential-thread")
            } else if case let .room(room) = current, room.peopleDm == true {
                // a person's conversation starts threads like a bot (#262)
                Button {
                    Task { _ = await session.createTask(for: room, title: nil) }
                } label: {
                    Label(String(localized: "New thread"), systemImage: "plus.square.on.square")
                }
            }
        }
        if case let .room(room) = current, room.peopleDm == true {
            // WP15 (RM21): a conversation with a person opens their sheet
            if let peer = PeopleDirectory.shared.peer(room, session: session) {
                Button { PeopleDirectory.shared.showPerson(peer.id, fromRoomId: room.id) } label: {
                    Label(String(localized: "View profile"), systemImage: "person.crop.circle")
                }
            }
        } else if case let .room(room) = current, room.dm != true {
            Button { showingRoomInfo = true } label: {
                Label(String(localized: "Group info"), systemImage: "info.circle")
            }
        }
    }

    /// Lot 6: title of the chat-menu Delete confirmation.
    var deleteBotConfirmTitle: String {
        if case let .bot(bot) = current {
            return String(localized: "Delete \(bot.name)?")
        }
        return String(localized: "Delete bot?")
    }

    /// Lot 6: Delete from the chat "..." menu; leave the chat after success.
    func deleteBotFromChat() async {
        guard case let .bot(bot) = current else { return }
        if await session.deleteBot(bot) {
            dismiss()
        }
    }

    /// The name capsule's long press holds the threads and the profile; it
    /// has at least two entries only while the threads are listed there.
    var nameCapsuleHasMenu: Bool {
        current.supportsTasks && threadPrefs.threads.nameMenuThreads(isBot: current.isBot)
    }

    /// A conversation between two bots without threads: nothing to open from
    /// its name but the actions.
    var nameOpensActions: Bool {
        guard case let .room(room) = current, room.dm == true else { return false }
        if room.peopleDm == true, PeopleDirectory.shared.peer(room, session: session) != nil { return false }
        return !(current.supportsTasks && threadPrefs.threads.allows(.roomThreads))
    }

    /// The name capsule opens the profile (rooms: their threads or the +
    /// menu). `ChatProfileRoute` decides what the profile is and how it is
    /// presented.
    func openProfile() {
        // iPad desktop shell: the bot's profile is the docked panel.
        // The pill toggles it (BotHeaderPill.tsx), its chevron turning.
        if let desktopChat, case .bot = current {
            if desktopChat.panelOpen { desktopChat.togglePanel() } else { desktopChat.showPanel(.activity) }
            return
        }
        guard case .bot = current else {
            // A conversation with a person opens their sheet (RM21), the
            // way the desktop's header name does.
            if case let .room(room) = current, room.peopleDm == true,
               let peer = PeopleDirectory.shared.peer(room, session: session) {
                PeopleDirectory.shared.showPerson(peer.id, fromRoomId: room.id)
            // A team room opens its Room info (RM6); Threads is a row there.
            } else if case let .room(room) = current, room.dm != true {
                showingRoomInfo = true
            } else if current.supportsTasks, threadPrefs.threads.allows(.roomThreads) {
                showingTasks = true
            }
            return
        }
        openPanel(.nameCapsule)
    }

    /// The bot panel on the door's tab: full screen on the phone, the docked
    /// panel in the iPad's desktop shell.
    func openPanel(_ door: BotPanelDoor) {
        guard case .bot = current else { return }
        if let desktopChat {
            desktopChat.showPanel(door.tab)
            return
        }
        panelTab = door.tab
        showingPanel = true
    }

    /// Widget `code` / `remote_sessions`: open Computer once this chat is up.
    func takePendingPanelDoor(_ door: BotPanelDoor?) {
        guard let door, case .bot = current else { return }
        session.consumePendingPanelDoor()
        openPanel(door)
    }

    /// Voice mode: a live call with this bot or room (the desktop's call
    /// button in the composer). Pressed again on a call, it hangs up.
    func startVoiceMode() {
        dictation.stop()
        composerFocused = false
        let chat = current
        if call.isOnCall(chat) {
            call.end()
            return
        }
        Haptics.impact(.medium)
        Task { await call.start(chat, session: session) }
    }

    /// A page can hide the conversation without removing it from SwiftUI.
    var callCovered: Bool {
        openPage != nil || showingPanel || showingComputer || showingCamera || filePreview != nil
            || showingEngineSettings || showingPhotoPicker || showingFileImporter || showingScanner
            || showingRoomInfo || showingTasks || showingModelMenu || duetHome?.covered() == true
            || recordSheet != nil || shareFile != nil || sharingTemplate != nil || besideThread != nil
            || (desktopChat == nil && (showingPlus || showingDevPods))
    }

    var callPillShown: Bool {
        call.isOnCall(current)
    }

    /// Who the bar calls: the bot, or the room with its members.
    private var callSubject: CallBarSubject {
        switch current {
        case let .bot(bot): .bot(bot)
        case let .room(room): .room(room, members: room.memberIds.compactMap { session.state.bot($0) })
        }
    }

    /// A call, with a bot or a room: the floating bar under the name, as on
    /// the desktop's bot call. It takes only its own row; the conversation
    /// stays on screen and its card (settings, transcript) lies over the thread.
    @ViewBuilder
    var callBar: some View {
        if callPillShown {
            CallDrawing(call: call, meter: call.meter, covered: callCovered) { mode in
                CallBar(subject: callSubject, mode: mode, call: call, panel: $callPanel)
            }
            .padding(.horizontal, CallBarMetrics.gutter)
            .padding(.top, barHeight + confidentialBandInset + (pinnedPreview == nil ? 0 : Self.pinnedBannerHeight) + CallBarMetrics.top)
            .frame(maxWidth: .infinity)
            .transition(.opacity.combined(with: .scale(scale: 0.96, anchor: .top)))
        }
    }

}
