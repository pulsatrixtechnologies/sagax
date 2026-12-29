// Where Duet's places open from the bar under the first screen (#8708, #8709,
// #11311). Tasks and Pages take the conversation's place, between the same
// header and the same bar of places, the way the reference's tabs do: the
// name of the place stands where the bot does, the place is lit in the bar,
// and Conversation leads back. Computer opens over everything, as a page with
// its own close, the way the reference opens its sessions.
//
// What is open is the conversation's own state (`duetPlace`,
// `showingDuetComputer`), outside `showsDuetPlaces`. That condition takes the
// bar away when a keyboard opens; a place that lived inside it closed under
// the first field the person touched there.
import CompanionCore
import SwiftUI

/// A place that takes the conversation's place.
enum DuetPlaceID: String {
    case tasks, pages
}

extension ChatView {
    private var duetPlaceMotion: Animation { reduceMotion ? .easeInOut(duration: 0.12) : .easeOut(duration: 0.2) }

    func openDuetPlace(_ place: DuetPlaceID) {
        guard duetPlace != place else { return }
        dictation.stop()
        leaveDuetFields()
        if showingPlus { showingPlus = false }
        withAnimation(duetPlaceMotion) { duetPlace = place }
    }

    /// Back to the conversation, where it was left.
    func closeDuetPlace() {
        guard duetPlace != nil else { return }
        leaveDuetFields()
        withAnimation(duetPlaceMotion) { duetPlace = nil }
    }

    func openDuetComputer() {
        dictation.stop()
        leaveDuetFields()
        showingDuetComputer = true
    }

    private func leaveDuetFields() {
        composerFocused = false
        UIApplication.shared.sendAction(#selector(UIResponder.resignFirstResponder), to: nil, from: nil, for: nil)
    }

    /// Duet's own header and its own bar of places, for a place to stand
    /// between: the header this conversation draws, with the place's name
    /// where the bot stands, and the bar this conversation draws, with that
    /// place lit. One header and one bar, whatever is on screen.
    private func duetPlaceFrame(_ home: DuetHome) -> DuetPlaceFrame {
        DuetPlaceFrame(
            top: { title in AnyView(DuetHeader(home: home, title: title, news: unreadElsewhere > 0)) },
            places: { selected, fold, back in
                AnyView(DuetPlaces(progress: fold, places: duetPlaceItems(home), selected: selected,
                                   conversation: back, customize: { customizingComposer = true }))
            }
        )
    }

    /// The place on screen, over the conversation, which stays as it was
    /// under it. In the layer the screen already has (`body`): not one more
    /// level above a row (#5159). A call takes the whole screen, the place
    /// included, and gives it back when it ends.
    @ViewBuilder
    var duetPlaceLayer: some View {
        if let place = duetPlace, let home = duetHome, desktopChat == nil, !showsDuetCall {
            let frame = duetPlaceFrame(home)
            Group {
                switch place {
                case .tasks:
                    // a task's own page is pushed over the place, header and bar included
                    NavigationStack {
                        DuetTasksPage(session: session, frame: frame, fixture: DuetTasksFixture.launch)
                    }
                    // the stack takes the whole screen and keeps the safe area for its pages,
                    // as the stack of any other screen does: the place meets the same edges
                    // as the conversation under it
                    .ignoresSafeArea()
                case .pages:
                    DuetPagesPage(
                        chat: current, threadId: threadId, frame: frame, model: DuetPlaceLaunch.pages ?? duetPages,
                        openConversation: {
                            closeDuetPlace()
                            jumpToEnd += 1
                        },
                        showInChat: { file in showDuetFileInChat(file) }
                    )
                }
            }
            .environmentObject(session)
            .transition(.opacity)
            // VoiceOver reads the place, not the conversation under it
            .accessibilityAddTraits(.isModal)
            .accessibilityAction(.escape) { closeDuetPlace() }
        }
    }

    /// The message a file came in, in the conversation it belongs to.
    private func showDuetFileInChat(_ file: ThreadFile) {
        let thread = file.threadId ?? threadId
        closeDuetPlace()
        Task {
            // a file of another conversation (work handed over): that conversation opens first
            if thread != threadId { session.openChat(threadId: thread) }
            await session.jump(to: file.messageId, inThread: thread)
        }
    }

    /// Duet's Computer place: what runs on the person's computers, over the
    /// first screen. A conversation picked there opens as any other does.
    @ViewBuilder
    var duetComputerCover: some View {
        if case let .bot(bot) = current {
            DuetComputerPage(bot: session.state.bot(bot.id) ?? bot, model: DuetPlaceLaunch.computer, close: { showingDuetComputer = false }) { _, thread in
                showingDuetComputer = false
                session.openChat(threadId: thread)
            }
            .environmentObject(session)
        }
    }
}
