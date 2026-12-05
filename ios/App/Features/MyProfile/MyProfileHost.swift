import CompanionCore
import SwiftUI
import UIKit

struct MyProfileHost: View {
    @EnvironmentObject private var session: Session
    @Environment(\.themePalette) private var palette
    @State private var view: MyProfileView
    private let phone: Bool
    private let close: () -> Void
    private let openChat: (Chat) -> Void

    init(initialView: MyProfileView = .profile, phone: Bool = false, close: @escaping () -> Void, openChat: @escaping (Chat) -> Void) {
        _view = State(initialValue: initialView)
        self.phone = phone
        self.close = close
        self.openChat = openChat
    }

    var body: some View {
        if phone {
            NavigationStack {
                page.toolbar(.hidden, for: .navigationBar)
            }
            .environment(\.desktopTheme, DesktopTheme.of(palette))
        } else {
            page
        }
    }

    private var page: some View {
        MyProfileFrame(
            view: view,
            name: session.account?.name ?? session.account?.email ?? session.connection?.name ?? String(localized: "You"),
            photo: session.accountPhoto,
            open: { view = $0 },
            close: close
        ) {
            MyProfileRouter(view: view, phone: phone, open: { view = $0 }, openChat: openChat)
        }
    }
}

/// The navigation contract shared by the live profile and the parity gallery.
struct MyProfileFrame<Content: View>: View {
    @Environment(\.desktopTheme) private var theme
    let view: MyProfileView
    let name: String
    let photo: UIImage?
    let open: (MyProfileView) -> Void
    let close: () -> Void
    var innerBack: () -> Bool = { false }
    @ViewBuilder let content: () -> Content

    var body: some View {
        VStack(spacing: 0) {
            ProfileTopBar(
                name: name, photo: photo, backToProfile: view.parent == .profile,
                back: view.parent == nil ? nil : goBack, profile: { open(.profile) }, close: close
            )
            content()
                .frame(maxWidth: .infinity, maxHeight: .infinity)
        }
        .background(theme.app.ignoresSafeArea())
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("my-profile.\(view.rawValue)")
        .background {
            Button("Back", action: goBack)
                .keyboardShortcut(.escape, modifiers: [])
                .frame(width: 0, height: 0)
                .accessibilityHidden(true)
        }
    }
    private func goBack() {
        guard !innerBack() else { return }
        if let parent = view.parent { open(parent) } else { close() }
    }
}
