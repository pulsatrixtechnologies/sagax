// The reference layout on the iPhone and the iPad (#9671): the ordinary home
// and conversation, dressed and placed as that app does. It is a skin family
// (`SkinFamilyID.grok`), like Duet: a view asks `Theme.isGrok` for a measure
// and never copies a component. Measures: that app on a 402 pt wide iPhone.
import CompanionCore
import SwiftUI
import VisionKit

enum GrokLook {
    /// The message bar: one row, 49 pt, 30 pt in from the screen's edges.
    static let field: CGFloat = 49
    static let composerMargin: CGFloat = 30
    /// The bar's rounds (+, microphone, voice or send), and the room around them.
    static let round: CGFloat = 34
    static let inset: CGFloat = 7.5
    static let gap: CGFloat = 8
    /// The Primary Bot's name on the home: as wide as its face.
    static let leadLabel: CGFloat = 108
    /// The top buttons touch the safe area; a phone with no home indicator
    /// has its status bar right above them and keeps a gap.
    @MainActor static var headerTop: CGFloat { UIScreen.main.bounds.height < 700 ? 6 : 0 }
    /// The + card.
    static let cardWidth: CGFloat = 276
    static let cardRow: CGFloat = 52
    static let cardRadius: CGFloat = 32

    /// "Name · role" for a bot, the name alone for a person or a group.
    static func title(_ chat: Chat, name: String) -> String {
        guard case let .bot(bot) = chat else { return name }
        return HomeNameLine.joined(name: name, role: bot.displayRole)
    }
}

/// A round of the message bar: the glyph on its own quiet disc.
struct GrokRound: ViewModifier {
    @Environment(\.themePalette) private var palette
    let on: Bool

    func body(content: Content) -> some View {
        if on {
            content
                .frame(width: GrokLook.round, height: GrokLook.round)
                .background(palette.pill.color, in: Circle())
        } else {
            content
        }
    }
}

extension View {
    /// The round buttons of the home take the conversation's edge in this
    /// look: on its near-white page the glass alone has none above and below.
    @ViewBuilder
    func grokRim<S: InsettableShape>(_ shape: S) -> some View {
        if Theme.isGrok { chatGlassRim(shape) } else { self }
    }
}

extension ChatView {
    func toggleGrokPlus() {
        dictation.stop()
        composerFocused = false
        withAnimation(.snappy(duration: 0.28)) { showingPlus.toggle() }
    }

    /// The + on its disc: opens the card (`grokPlusSheet`).
    var grokPlusButton: some View {
        Button(action: toggleGrokPlus) {
            Image(systemName: "plus")
                .font(.system(size: 18, weight: .regular))
                .foregroundStyle(Theme.composerMic)
                .rotationEffect(.degrees(showingPlus ? 45 : 0))
                .modifier(GrokRound(on: true))
                .frame(height: GrokLook.field)
                .contentShape(Rectangle())
        }
        .contextMenu { customizeComposerButton }
    }

    /// The + card, over the message bar it grows from: what goes with a
    /// message, each on its coloured disc, then a quiet row that holds every
    /// other action of the +.
    @ViewBuilder
    var grokPlusSheet: some View {
        // the scanner opens once the card is gone: it hangs beside it
        if Theme.isGrok {
            Color.clear
                .frame(width: 0, height: 0)
                .themedFullScreenCover(isPresented: $showingScanner) {
                    CardCamera(pages: AttachmentPolicy.maximumItems) { pages in
                        showingScanner = false
                        pages.forEach(importCameraPhoto)
                    }
                    .ignoresSafeArea()
                }
        }
        if showingPlus, Theme.isGrok {
            ZStack(alignment: .bottomLeading) {
                Color.black.opacity(0.001)
                    .ignoresSafeArea()
                    .onTapGesture { closeGrokPlus() }
                    .accessibilityLabel(Text("Close"))
                    .accessibilityAddTraits(.isButton)

                ViewThatFits(in: .vertical) {
                    grokPlusList
                    ScrollView(showsIndicators: false) { grokPlusList }
                }
                .frame(width: GrokLook.cardWidth)
                .background(Theme.menuGlass.opacity(0.82), in: RoundedRectangle(cornerRadius: GrokLook.cardRadius, style: .continuous))
                // the edge is in the glass: the system's menu takes the card's
                // glass as it opens, and an edge drawn over it stayed behind
                .chatGlassRim(RoundedRectangle(cornerRadius: GrokLook.cardRadius, style: .continuous))
                .themeGlass(RoundedRectangle(cornerRadius: GrokLook.cardRadius, style: .continuous), interactive: false)
                .padding(.top, 70)
                .padding(.leading, desktopChat == nil ? composerSide : 16)
                .padding(.bottom, desktopChat == nil ? composerBottomSpace : DesktopChatMetrics.composerBottomSpace)
                .transition(.scale(scale: 0.3, anchor: .bottomLeading).combined(with: .opacity))
            }
            .frame(maxWidth: desktopChat == nil ? CompanionLayout.composerMaxWidth : DesktopShellRules.chatColumn + 32)
            .frame(maxWidth: .infinity)
            // the message bar is measured from the screen's edge, not from the safe area
            .ignoresSafeArea(.container, edges: .bottom)
            .onAppear { refreshPasteAvailability() }
        }
    }

    func closeGrokPlus() { withAnimation(.snappy(duration: 0.24)) { showingPlus = false } }

    /// The camera's rows need a camera; the captures ask for them on a simulator.
    private var grokHasCamera: Bool {
        UIImagePickerController.isSourceTypeAvailable(.camera) || grokShowsCameraRows
    }

    private var grokShowsCameraRows: Bool {
        #if DEBUG
        ProcessInfo.processInfo.arguments.contains("-composer-camera-preview")
        #else
        false
        #endif
    }

    private var grokPlusList: some View {
        let full = plusActions.first { $0.id == "photos" }?.disabled ?? true
        return VStack(alignment: .leading, spacing: 0) {
            ForEach(sidebarPrefs.uiLayout.visible(.grokCard), id: \.self) { grokPlusRow($0, disabled: full) }
            Menu {
                plusMoreList { closeGrokPlus() }
            } label: {
                HStack(spacing: 0) {
                    Image(systemName: "ellipsis")
                        .font(.system(size: 16, weight: .medium))
                        .frame(width: GrokLook.round, height: 40)
                        .padding(.leading, 17)
                    Text("More").font(Theme.font(14)).padding(.leading, 14)
                    Spacer(minLength: 12)
                }
                .foregroundStyle(Theme.textSecondary)
                .contentShape(Rectangle())
            }
            .menuOrder(.fixed)
            .buttonStyle(.plain)
            .accessibilityIdentifier("plus-more")
        }
        .padding(.top, 12)
        .padding(.bottom, 8)
    }

    @ViewBuilder
    private func grokPlusRow(_ id: String, disabled: Bool) -> some View {
        switch id {
        case "photos":
            grokPlusRow("photo.fill", Color(hex: 0x3F9A48), "Photo or video", id: "plus-photos", disabled: disabled) { showingPhotoPicker = true }
        case "camera":
            if grokHasCamera {
                grokPlusRow("camera.fill", Color(hex: 0x77777C), "Take Photo", id: "plus-camera", disabled: disabled) { showingCamera = true }
            }
        case "scan":
            if VNDocumentCameraViewController.isSupported || grokShowsCameraRows {
                grokPlusRow("doc.text.fill", Color(hex: 0xB07A00), "Scan document", id: "plus-scan", disabled: disabled) { showingScanner = true }
            }
        default:
            grokPlusRow("folder.fill", Color(hex: 0x3478F6), "Choose File", id: "plus-files", disabled: disabled) { showingFileImporter = true }
        }
    }

    private func grokPlusRow(_ symbol: String, _ disc: Color, _ title: LocalizedStringKey, id: String, disabled: Bool,
                             action: @escaping () -> Void) -> some View {
        Button {
            Haptics.selection()
            closeGrokPlus()
            action()
        } label: {
            HStack(spacing: 0) {
                Image(systemName: symbol)
                    .font(.system(size: 16, weight: .medium))
                    .foregroundStyle(.white)
                    .frame(width: GrokLook.round, height: GrokLook.round)
                    .background(disc, in: Circle())
                    .padding(.leading, 17)
                Text(title)
                    .font(Theme.font(14))
                    .foregroundStyle(Theme.textPrimary)
                    .lineLimit(1)
                    .minimumScaleFactor(0.85)
                    .padding(.leading, 14)
                Spacer(minLength: 12)
            }
            .frame(minHeight: GrokLook.cardRow)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .disabled(disabled)
        .opacity(disabled ? 0.45 : 1)
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(.isButton)
        .accessibilityIdentifier(id)
    }
}
