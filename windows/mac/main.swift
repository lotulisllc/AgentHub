// Agent Hub in a window of its own on a Mac. windows/app.mjs builds it; Info.plist holds where the hub and Node are.
import Cocoa
import WebKit

func info(_ key: String) -> String { Bundle.main.object(forInfoDictionaryKey: key) as? String ?? "" }

final class App: NSObject, NSApplicationDelegate, WKNavigationDelegate, WKUIDelegate {
    var window: NSWindow!
    var web: WKWebView!
    var address: URL?
    var starting = false

    func applicationDidFinishLaunching(_ n: Notification) {
        menu()
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .nonPersistent()
        web = WKWebView(frame: .zero, configuration: config)
        web.navigationDelegate = self
        web.uiDelegate = self
        window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 1320, height: 840), styleMask: [.titled, .closable, .miniaturizable, .resizable], backing: .buffered, defer: false)
        window.title = info("HubName").isEmpty ? "Agent Hub" : "Agent Hub: " + info("HubName")
        window.minSize = NSSize(width: 420, height: 360)
        window.contentView = web
        window.center()
        window.setFrameAutosaveName("main")
        window.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)
        connect()
    }
    func applicationShouldTerminateAfterLastWindowClosed(_ a: NSApplication) -> Bool { true }

    func message(_ text: String) {
        let safe = text.replacingOccurrences(of: "&", with: "&amp;").replacingOccurrences(of: "<", with: "&lt;")
        web.loadHTMLString("<meta name=color-scheme content='light dark'><body style='font:15px system-ui;padding:40px;white-space:pre-wrap'>\(safe)</body>", baseURL: nil)
    }
    /// Starts the hub if it is not running, then shows its page.
    @objc func connect() {
        if starting { return }
        starting = true
        message("Starting Agent Hub")
        DispatchQueue.global().async {
            let p = Process(), out = Pipe(), err = Pipe()
            let node = [info("HubNode"), "/usr/local/bin/node", "/opt/homebrew/bin/node"].first { FileManager.default.isExecutableFile(atPath: $0) }
            var said = "", wrong = "Node was not found. Run agent-hub app in Terminal again."
            if let node = node {
                p.executableURL = URL(fileURLWithPath: node)
                p.arguments = [info("HubTop") + "/bin/agent-hub.mjs"] + (info("HubName").isEmpty ? [] : ["--hub", info("HubName")]) + ["--no-open"]
                var env = ProcessInfo.processInfo.environment
                env["PATH"] = info("HubPath")
                for k in ["AGENT_HUB_NAME", "AGENT_HUB_CONFIG", "AGENT_HUB_PORT"] { env.removeValue(forKey: k) }
                if !info("HubConfig").isEmpty { env["AGENT_HUB_CONFIG"] = info("HubConfig") }
                if !info("HubPort").isEmpty { env["AGENT_HUB_PORT"] = info("HubPort") }
                p.environment = env
                p.standardOutput = out
                p.standardError = err
                do {
                    try p.run()
                    p.waitUntilExit()
                    said = String(decoding: out.fileHandleForReading.availableData, as: UTF8.self)
                    wrong = String(decoding: err.fileHandleForReading.availableData, as: UTF8.self)
                } catch { wrong = error.localizedDescription }
            }
            DispatchQueue.main.async {
                self.starting = false
                if let r = said.range(of: "http://localhost:[0-9]+", options: .regularExpression), let url = URL(string: String(said[r])) {
                    self.address = url
                    self.web.load(URLRequest(url: url))
                } else { self.message("Agent Hub could not be started.\n\n" + wrong) }
            }
        }
    }
    // Only the hub's own page opens here; any other address goes to the browser.
    func webView(_ w: WKWebView, decidePolicyFor a: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        guard let url = a.request.url, let scheme = url.scheme, scheme == "http" || scheme == "https" else { return decisionHandler(a.request.url?.scheme == "about" ? .allow : .cancel) }
        if a.targetFrame != nil, url.host == address?.host, url.port == address?.port { return decisionHandler(.allow) }
        if a.navigationType == .linkActivated { NSWorkspace.shared.open(url) }
        decisionHandler(.cancel)
    }
    func webView(_ w: WKWebView, createWebViewWith c: WKWebViewConfiguration, for a: WKNavigationAction, windowFeatures f: WKWindowFeatures) -> WKWebView? { nil }
    func webView(_ w: WKWebView, didFailProvisionalNavigation n: WKNavigation!, withError e: Error) { if (e as NSError).code != 102 { message("The hub does not answer.\n\n\(e.localizedDescription)\n\nPress Cmd+R to try again.") } }
    func webViewWebContentProcessDidTerminate(_ w: WKWebView) { connect() }

    func menu() {
        let bar = NSMenu()
        func add(_ title: String, _ items: [(String, Selector, String)?]) {
            let holder = NSMenuItem(), m = NSMenu(title: title)
            for i in items { if let i = i { m.addItem(withTitle: i.0, action: i.1, keyEquivalent: i.2) } else { m.addItem(.separator()) } }
            holder.submenu = m
            bar.addItem(holder)
        }
        add("Agent Hub", [("About Agent Hub", #selector(NSApplication.orderFrontStandardAboutPanel(_:)), ""), nil, ("Hide Agent Hub", #selector(NSApplication.hide(_:)), "h"), nil, ("Quit Agent Hub", #selector(NSApplication.terminate(_:)), "q")])
        add("Edit", [("Undo", Selector(("undo:")), "z"), ("Redo", Selector(("redo:")), "Z"), nil, ("Cut", #selector(NSText.cut(_:)), "x"), ("Copy", #selector(NSText.copy(_:)), "c"), ("Paste", #selector(NSText.paste(_:)), "v"), ("Select All", #selector(NSText.selectAll(_:)), "a")])
        add("View", [("Reload", #selector(connect), "r"), ("Enter Full Screen", #selector(NSWindow.toggleFullScreen(_:)), "")])
        add("Window", [("Minimize", #selector(NSWindow.performMiniaturize(_:)), "m"), ("Close", #selector(NSWindow.performClose(_:)), "w")])
        NSApp.mainMenu = bar
    }
}
let app = NSApplication.shared, delegate = App()
app.delegate = delegate
app.setActivationPolicy(.regular)
app.run()
