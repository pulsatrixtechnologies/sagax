// The small parts of the page view (2026-10-28, the desktop's PageGlyph,
// PageRefChip and the preview frame): the page's icon, the chip over a
// message sent from an open page, the way a row opens a page over its
// conversation, and the web view a page is drawn in.
//
// The web view only ever loads this server's preview wrapper (and the frame
// under it) with this phone's bearer, or, in the demo, a document drawn on
// the phone. Scripts in isolated content worlds (the page's own scripts
// cannot see them) hand back how far down the reader is (a
// `sagax-page-scroll` message posted by the page's frame, checked again here
// as a whole number) and, for a page that declares capabilities, the frame's
// capability calls and links to its broker (#3413 lot 8, PageCapBridge),
// which answers them with this phone's session. Nothing from the page is
// ever read as an instruction.
import CompanionCore
import SwiftUI
import WebKit

// MARK: - Opening a page over its conversation

private struct OpenPagePanelKey: EnvironmentKey {
    static let defaultValue: ((OpenPageRef) -> Void)? = nil
}

extension EnvironmentValues {
    /// Set by a conversation: opens a page over it, its composer floating
    /// on top. Nil elsewhere (a row then opens the page on its own).
    var openPagePanel: ((OpenPageRef) -> Void)? {
        get { self[OpenPagePanelKey.self] }
        set { self[OpenPagePanelKey.self] = newValue }
    }
}

// MARK: - Icon and chip

/// The page's icon: a small chart on a blue-to-indigo square, the same on
/// the card, the title pill, the Library and a message about the page.
struct PageGlyph: View {
    var size: CGFloat = 20
    var corner: CGFloat?

    var body: some View {
        RoundedRectangle(cornerRadius: corner ?? size * 0.28, style: .continuous)
            .fill(LinearGradient(
                colors: [Color(red: 0.055, green: 0.647, blue: 0.914), Color(red: 0.388, green: 0.4, blue: 0.945)],
                startPoint: .topLeading, endPoint: .bottomTrailing
            ))
            .overlay(
                Image(systemName: "chart.bar.fill")
                    .font(.system(size: size * 0.5, weight: .bold))
                    .foregroundStyle(.white)
            )
            .frame(width: size, height: size)
            .accessibilityHidden(true)
    }
}

/// Over a message sent while a page was open: the page's icon and title.
/// A tap opens that page.
struct PageRefChip: View {
    let ref: PageContextRef
    let foreground: Color
    let open: () -> Void

    var body: some View {
        Button(action: open) {
            HStack(spacing: 6) {
                PageGlyph(size: 16, corner: 4)
                Text(verbatim: ref.title.isEmpty ? String(localized: "Untitled page") : ref.title)
                    .font(.system(size: 12.5, weight: .medium))
                    .lineLimit(1)
            }
            .foregroundStyle(foreground)
            .padding(.horizontal, 8)
            .padding(.vertical, 4)
            .background(foreground.opacity(0.12), in: RoundedRectangle(cornerRadius: 8, style: .continuous))
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(Text(String(localized: "Open the page \(ref.title)")))
        .accessibilityIdentifier("page-ref-\(ref.pageId)")
    }
}

// MARK: - Web view

/// What a page web view draws.
enum PageWebSource: Equatable {
    /// The server's preview wrapper, with this phone's bearer.
    case request(URLRequest)
    /// The demo's own document, drawn on the phone.
    case html(String, place: Int)
}

/// The page, in a web view with no bridge to the app but the reader's
/// place. `interactive` false draws it inert (the card's thumbnail).
struct PageWebView: UIViewRepresentable {
    let source: PageWebSource
    let apiBase: URL?
    /// Bumped to draw the same address again (Reload).
    var drawID = 0
    var interactive = true
    var dark = false
    /// The reader scrolled: the place, a whole number of pixels.
    var onPlace: ((Int) -> Void)?
    /// The person typed in the page and did not save it (D-20261210-026).
    var onTyping: ((Bool) -> Void)?
    /// The page's capability broker and the relay that posts its answers
    /// (the server's preview wrapper only, never the demo's document).
    var capabilities: PageCapabilityBroker?
    var relay: PageCapRelay?
    /// The in-place ask about a selected passage (#4099): where the page's
    /// frame says the selection is, the edit menu's entry (nil: none) and
    /// what it does, and the relay that posts back to the frame.
    var onSelection: ((PageSelectionUpdate) -> Void)?
    var askTitle: String?
    var onAsk: (() -> Void)?
    var selectionRelay: PageSelectionRelay?
    var onPreviewFailure: (() -> Void)?
    var onPreviewStart: (() -> Void)?

    static let placeWorld = "sagax-page-place"
    static let placeHandler = "sagaxPagePlace"

    func makeCoordinator() -> Coordinator {
        let coordinator = Coordinator(apiBase: apiBase, onPlace: onPlace, capabilities: capabilities, onSelection: onSelection, onAsk: onAsk)
        coordinator.onPreviewStart = onPreviewStart
        coordinator.onPreviewFailure = onPreviewFailure
        coordinator.onTyping = onTyping
        return coordinator
    }

    func makeUIView(context: Context) -> WKWebView {
        let config = WKWebViewConfiguration()
        config.defaultWebpagePreferences.allowsContentJavaScript = true
        config.websiteDataStore = .default()
        config.allowsInlineMediaPlayback = true
        config.mediaTypesRequiringUserActionForPlayback = .all
        if onPlace != nil {
            // An isolated world: the page's scripts never see this handler.
            let world = WKContentWorld.world(name: Self.placeWorld)
            let controller = config.userContentController
            controller.add(WeakPlaceHandler(context.coordinator), contentWorld: world, name: Self.placeHandler)
            controller.addUserScript(WKUserScript(source: Self.placeScript, injectionTime: .atDocumentStart, forMainFrameOnly: true, in: world))
        }
        if capabilities != nil, case .request = source {
            // its own isolated world: the page's scripts never see the broker's handler
            let world = WKContentWorld.world(name: PageCapBridge.world)
            let controller = config.userContentController
            controller.add(WeakCapsHandler(context.coordinator), contentWorld: world, name: PageCapBridge.handler)
            controller.addUserScript(WKUserScript(source: PageCapBridge.script, injectionTime: .atDocumentStart, forMainFrameOnly: true, in: world))
        }
        let view = PageAskWebView(frame: .zero, configuration: config)
        view.askTitle = askTitle
        view.onAsk = { [weak coordinator = context.coordinator] in coordinator?.onAsk?() }
        selectionRelay?.webView = view
        relay?.webView = view
        view.navigationDelegate = context.coordinator
        view.uiDelegate = context.coordinator
        view.isOpaque = false
        view.backgroundColor = .clear
        view.scrollView.backgroundColor = .clear
        view.allowsLinkPreview = false
        view.scrollView.contentInsetAdjustmentBehavior = .never
        apply(view)
        // a card's still thumbnail shows once it is drawn: the frame inside
        // the page is white until then, a hole in a sand card
        if !interactive { view.alpha = 0 }
        context.coordinator.load(source, drawID: drawID, into: view)
        return view
    }

    func updateUIView(_ view: WKWebView, context: Context) {
        context.coordinator.onPlace = onPlace
        context.coordinator.onPreviewStart = onPreviewStart
        context.coordinator.onPreviewFailure = onPreviewFailure
        context.coordinator.onTyping = onTyping
        context.coordinator.onSelection = onSelection
        context.coordinator.onAsk = onAsk
        if let view = view as? PageAskWebView { view.askTitle = askTitle }
        selectionRelay?.webView = view
        if context.coordinator.capabilities !== capabilities {
            context.coordinator.capabilities = capabilities
            capabilities?.start()
        }
        relay?.webView = view
        apply(view)
        context.coordinator.load(source, drawID: drawID, into: view)
    }

    static func dismantleUIView(_ view: WKWebView, coordinator: Coordinator) {
        view.configuration.userContentController.removeAllScriptMessageHandlers()
        view.navigationDelegate = nil
        view.stopLoading()
    }

    private func apply(_ view: WKWebView) {
        view.isUserInteractionEnabled = interactive
        view.scrollView.isScrollEnabled = interactive
        view.overrideUserInterfaceStyle = dark ? .dark : .light
        view.underPageBackgroundColor = .clear
    }

    /// Runs in the isolated world of the wrapper (main frame only): a
    /// `sagax-page-scroll` posted by the wrapper's own page frame, as three
    /// plain fields. In the demo (no frame) the document's own scroll.
    static let placeScript = """
    (function(){"use strict";
    var h=window.webkit&&window.webkit.messageHandlers&&window.webkit.messageHandlers.\(placeHandler);if(!h)return;
    window.__sagaxSelPost=function(m){var f=window.frames&&window.frames[0];if(f)f.postMessage(m,"*")};
    window.addEventListener("message",function(e){try{
    var f=window.frames&&window.frames[0];if(!f||e.source!==f)return;var d=e.data;
    if(d&&typeof d==="object"&&d.type==="sagax-page-selection"&&d.v===1){h.postMessage(d);return}
    if(d&&typeof d==="object"&&d.type==="sagax-page-typing"&&d.v===1&&typeof d.typing==="boolean"){h.postMessage({type:"sagax-page-typing",v:1,typing:d.typing});return}
    if(!d||typeof d!=="object"||d.type!=="sagax-page-scroll"||d.v!==1||typeof d.y!=="number")return;
    h.postMessage({type:"sagax-page-scroll",v:1,y:d.y});}catch(x){}});
    if(location.protocol==="about:"){var t=0;window.addEventListener("scroll",function(){clearTimeout(t);t=setTimeout(function(){
    h.postMessage({type:"sagax-page-scroll",v:1,y:Math.max(0,Math.round(window.scrollY))});},120);},{passive:true});}
    })();
    """

    final class Coordinator: NSObject, WKNavigationDelegate, WKUIDelegate {
        let apiBase: URL?
        var onPlace: ((Int) -> Void)?
        var onTyping: ((Bool) -> Void)?
        var onSelection: ((PageSelectionUpdate) -> Void)?
        var onAsk: (() -> Void)?
        var capabilities: PageCapabilityBroker?
        var onPreviewFailure: (() -> Void)?
        var onPreviewStart: (() -> Void)?
        private var loaded: PageWebSource?
        private var loadedDraw = -1
        private var htmlPlace = 0

        init(apiBase: URL?, onPlace: ((Int) -> Void)?, capabilities: PageCapabilityBroker?, onSelection: ((PageSelectionUpdate) -> Void)?, onAsk: (() -> Void)?) {
            self.apiBase = apiBase
            self.onPlace = onPlace
            self.capabilities = capabilities
            self.onSelection = onSelection
            self.onAsk = onAsk
        }

        func load(_ source: PageWebSource, drawID: Int, into view: WKWebView) {
            guard loaded != source || loadedDraw != drawID else { return }
            loaded = source
            loadedDraw = drawID
            switch source {
            case let .request(request):
                view.load(request)
            case let .html(html, place):
                htmlPlace = place
                view.loadHTMLString(html, baseURL: nil)
            }
        }

        func receive(_ body: Any) {
            // the page's selection, for the in-place ask
            if let update = PageViewRules.parseSelection(body) {
                onSelection?(update)
                return
            }
            if let typing = PageViewRules.parseTyping(body) {
                onTyping?(typing)
                return
            }
            guard let y = PageViewRules.parseScroll(body) else { return }
            onPlace?(y)
        }

        /// A capability call, a hello or a link from the page's frame.
        func receiveCapability(_ body: Any) {
            guard let broker = capabilities, let (message, fromClick) = PageCapBridge.parse(body) else { return }
            Task { @MainActor in
                if PageCapRules.openMessage(message) != nil {
                    await broker.receiveOpen(message)
                } else {
                    await broker.receive(message, fromClick: fromClick)
                }
            }
        }

        private func show(_ webView: WKWebView) {
            guard webView.alpha < 1 else { return }
            onPreviewStart?()
            UIView.animate(withDuration: UIAccessibility.isReduceMotionEnabled ? 0 : 0.2) { webView.alpha = 1 }
        }

        // A slow subresource can postpone didFinish long after the document is visible.
        func webView(_ webView: WKWebView, didCommit navigation: WKNavigation!) {
            show(webView)
        }

        func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
            failed(error)
        }

        func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
            failed(error)
        }

        private func failed(_ error: Error) {
            // A replacement load (for example a theme change) cancels the previous one.
            let reason = error as NSError
            if reason.domain == NSURLErrorDomain && reason.code == NSURLErrorCancelled { return }
            onPreviewFailure?()
        }

        func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
            onPreviewFailure?()
        }

        func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
            show(webView)
            // the broker listens: the frame's queued calls go now
            if case .request = loaded { capabilities?.start() }
            // the demo's document keeps its place itself (no frame script)
            if case .html = loaded, htmlPlace > 0 {
                webView.evaluateJavaScript("window.scrollTo(0,\(htmlPlace))", in: nil, in: .world(name: PageWebView.placeWorld))
            }
        }

        func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction, decisionHandler: @escaping @MainActor @Sendable (WKNavigationActionPolicy) -> Void) {
            guard let url = navigationAction.request.url else { return decisionHandler(.cancel) }
            if case .html = loaded {
                // the demo's document only: no other address
                return decisionHandler(url.scheme == "about" ? .allow : .cancel)
            }
            guard let apiBase else { return decisionHandler(.cancel) }
            if PagePreview.allows(url, apiBase: apiBase) { return decisionHandler(.allow) }
            // The authenticated wrapper's CSP chooses the separate pages origin.
            // A link, new window or main-frame navigation never uses this
            // exception, and a frame already on a host stays on it (#8510).
            if navigationAction.targetFrame?.isMainFrame == false,
               case let .request(request) = loaded, let wrapper = request.url,
               PagePreview.allowsFrame(url, of: wrapper, currentHost: navigationAction.targetFrame?.request.url?.host) {
                return decisionHandler(.allow)
            }
            decisionHandler(.cancel)
        }

        /// No window the page opens (target=_blank, window.open).
        func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration, for navigationAction: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
            nil
        }
    }

    /// The capability handler, weak like the place handler.
    private final class WeakCapsHandler: NSObject, WKScriptMessageHandler {
        weak var coordinator: Coordinator?
        init(_ coordinator: Coordinator) { self.coordinator = coordinator }
        func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
            coordinator?.receiveCapability(message.body)
        }
    }

    /// The controller keeps its handler: this one does not keep the view's
    /// coordinator alive.
    private final class WeakPlaceHandler: NSObject, WKScriptMessageHandler {
        weak var coordinator: Coordinator?
        init(_ coordinator: Coordinator) { self.coordinator = coordinator }
        func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
            coordinator?.receive(message.body)
        }
    }
}
