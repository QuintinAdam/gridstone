// LEGACY / EXPERIMENTAL: Superseded by @gridstone/desktop (Electron).
// Retained only as a historical native macOS shell prototype.
import AppKit
import Darwin
import Foundation
import UserNotifications
import WebKit

private let kBasaltColor = NSColor(
  srgbRed: 0x0D / 255.0,
  green: 0x0F / 255.0,
  blue: 0x12 / 255.0,
  alpha: 1.0
)

private struct DaemonInfo {
  let pid: pid_t?
  let host: String
  let port: Int
  let url: URL
  let token: String
  let supervised: Bool
}

private struct ReadyPayload: Decodable {
  let port: Int
  let url: String
  let token: String?
}

@main
final class GridstoneAppDelegate: NSObject, NSApplicationDelegate, NSWindowDelegate,
  WKNavigationDelegate, WKUIDelegate
{
  private var window: NSWindow!
  private var webView: WKWebView!
  private var statusItem: NSStatusItem!
  private var statusMenu: NSMenu!
  private var pendingMenuItem: NSMenuItem!
  private var daemonStatusMenuItem: NSMenuItem!

  private var daemonInfo: DaemonInfo?
  private var daemonProcess: Process?
  private var stdoutBuffer = ""
  private var readyReceived = false

  private var sessionCookieHeader: String?
  private var wsTask: URLSessionWebSocketTask?
  private var wsReconnectWorkItem: DispatchWorkItem?
  private var isTerminating = false
  private var pendingCount = 0
  private var seenPermissionIds = Set<String>()
  private var notificationsEnabled = false

  private lazy var urlSession: URLSession = {
    let config = URLSessionConfiguration.ephemeral
    config.timeoutIntervalForRequest = 10
    config.httpCookieStorage = HTTPCookieStorage.shared
    return URLSession(configuration: config)
  }()

  static func main() {
    let app = NSApplication.shared
    let delegate = GridstoneAppDelegate()
    app.delegate = delegate
    app.setActivationPolicy(.regular)
    app.run()
  }

  func applicationDidFinishLaunching(_ notification: Notification) {
    setupMenus()
    setupStatusItem()
    setupWindow()
    configureNotificationsIfBundled()
    attachOrStartDaemon()
  }

  func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool) -> Bool {
    if !flag {
      showMainWindow()
    }
    return true
  }

  func applicationWillTerminate(_ notification: Notification) {
    isTerminating = true
    wsReconnectWorkItem?.cancel()
    wsTask?.cancel(with: .goingAway, reason: nil)
    stopSupervisedDaemon()
  }

  func windowShouldClose(_ sender: NSWindow) -> Bool {
    sender.orderOut(nil)
    return false
  }

  // MARK: - Menus & Status Item

  private func setupMenus() {
    let mainMenu = NSMenu()

    let appMenuItem = NSMenuItem()
    let appMenu = NSMenu()
    appMenu.addItem(withTitle: "Show Gridstone", action: #selector(showMainWindowAction), keyEquivalent: "")
    appMenu.addItem(.separator())
    appMenu.addItem(withTitle: "Command Palette", action: #selector(openCommandPalette), keyEquivalent: "k")
    appMenu.addItem(withTitle: "Reload", action: #selector(reloadWebView), keyEquivalent: "r")
    appMenu.addItem(.separator())
    appMenu.addItem(withTitle: "Close Window", action: #selector(closeMainWindow), keyEquivalent: "w")
    appMenu.addItem(withTitle: "Quit Gridstone", action: #selector(quitApp), keyEquivalent: "q")
    appMenuItem.submenu = appMenu
    mainMenu.addItem(appMenuItem)

    let editMenuItem = NSMenuItem()
    let editMenu = NSMenu(title: "Edit")
    editMenu.addItem(withTitle: "Undo", action: Selector(("undo:")), keyEquivalent: "z")
    editMenu.addItem(withTitle: "Redo", action: Selector(("redo:")), keyEquivalent: "Z")
    editMenu.addItem(.separator())
    editMenu.addItem(withTitle: "Cut", action: #selector(NSText.cut(_:)), keyEquivalent: "x")
    editMenu.addItem(withTitle: "Copy", action: #selector(NSText.copy(_:)), keyEquivalent: "c")
    editMenu.addItem(withTitle: "Paste", action: #selector(NSText.paste(_:)), keyEquivalent: "v")
    editMenu.addItem(withTitle: "Select All", action: #selector(NSText.selectAll(_:)), keyEquivalent: "a")
    editMenuItem.submenu = editMenu
    mainMenu.addItem(editMenuItem)

    NSApp.mainMenu = mainMenu
  }

  private func setupStatusItem() {
    statusItem = NSStatusBar.system.statusItem(withLength: NSStatusItem.variableLength)
    if let button = statusItem.button {
      button.image = drawIsometricHexIcon(size: NSSize(width: 18, height: 18))
      button.imagePosition = .imageLeading
      button.title = ""
      button.toolTip = "Gridstone"
    }

    statusMenu = NSMenu()
    daemonStatusMenuItem = NSMenuItem(title: "Daemon: Starting…", action: nil, keyEquivalent: "")
    daemonStatusMenuItem.isEnabled = false
    statusMenu.addItem(daemonStatusMenuItem)

    pendingMenuItem = NSMenuItem(title: "Needs You: 0", action: #selector(showMainWindowAction), keyEquivalent: "")
    statusMenu.addItem(pendingMenuItem)
    statusMenu.addItem(.separator())

    statusMenu.addItem(withTitle: "Open Gridstone", action: #selector(showMainWindowAction), keyEquivalent: "")
    statusMenu.addItem(withTitle: "Command Palette (⌘K)", action: #selector(openCommandPalette), keyEquivalent: "")
    statusMenu.addItem(withTitle: "Reload (⌘R)", action: #selector(reloadWebView), keyEquivalent: "")
    statusMenu.addItem(.separator())
    statusMenu.addItem(withTitle: "Quit Gridstone (⌘Q)", action: #selector(quitApp), keyEquivalent: "")

    statusItem.menu = statusMenu
  }

  /// Draws a crisp monochrome template isometric hexagon with an internal 3×3 grid.
  private func drawIsometricHexIcon(size: NSSize) -> NSImage {
    let image = NSImage(size: size, flipped: false) { rect in
      NSColor.black.setStroke()
      let cx = rect.midX
      let cy = rect.midY
      let r = min(rect.width, rect.height) * 0.42

      func pt(_ angleDeg: CGFloat, _ radius: CGFloat) -> NSPoint {
        let rad = angleDeg * .pi / 180.0
        return NSPoint(x: cx + cos(rad) * radius, y: cy + sin(rad) * radius)
      }

      // Outer hexagon
      let hex = NSBezierPath()
      hex.lineWidth = 1.35
      hex.lineJoinStyle = .miter
      for i in 0..<6 {
        let p = pt(CGFloat(90 + i * 60), r)
        if i == 0 {
          hex.move(to: p)
        } else {
          hex.line(to: p)
        }
      }
      hex.close()
      hex.stroke()

      // Inner 3×3 isometric grid (three face axes + inner dividers)
      let top = pt(90, r)
      let topRight = pt(30, r)
      let botRight = pt(330, r)
      let bottom = pt(270, r)
      let botLeft = pt(210, r)
      let topLeft = pt(150, r)
      let center = NSPoint(x: cx, y: cy)

      let axes = NSBezierPath()
      axes.lineWidth = 0.9
      axes.move(to: center)
      axes.line(to: topRight)
      axes.move(to: center)
      axes.line(to: topLeft)
      axes.move(to: center)
      axes.line(to: bottom)
      axes.stroke()

      func lerp(_ a: NSPoint, _ b: NSPoint, _ t: CGFloat) -> NSPoint {
        NSPoint(x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t)
      }

      let grid = NSBezierPath()
      grid.lineWidth = 0.75
      for frac in [CGFloat(1.0 / 3.0), CGFloat(2.0 / 3.0)] {
        // Top face lines
        grid.move(to: lerp(topLeft, top, frac))
        grid.line(to: lerp(center, topRight, frac))
        grid.move(to: lerp(topRight, top, frac))
        grid.line(to: lerp(center, topLeft, frac))
        // Right face divider
        grid.move(to: lerp(center, topRight, frac))
        grid.line(to: lerp(bottom, botRight, frac))
        // Left face divider
        grid.move(to: lerp(center, topLeft, frac))
        grid.line(to: lerp(bottom, botLeft, frac))
      }
      grid.stroke()
      return true
    }
    image.isTemplate = true
    return image
  }

  private func updatePendingBadge(_ count: Int) {
    DispatchQueue.main.async {
      self.pendingCount = max(0, count)
      if let button = self.statusItem.button {
        button.title = self.pendingCount > 0 ? " \(self.pendingCount)" : ""
      }
      self.pendingMenuItem.title =
        self.pendingCount > 0 ? "Needs You: \(self.pendingCount)" : "Needs You: 0"
    }
  }

  // MARK: - Window & WKWebView

  private func setupWindow() {
    let config = WKWebViewConfiguration()
    config.websiteDataStore = .default()
    #if DEBUG
    config.preferences.setValue(true, forKey: "developerExtrasEnabled")
    #endif

    webView = WKWebView(frame: NSRect(x: 0, y: 0, width: 1280, height: 820), configuration: config)
    webView.navigationDelegate = self
    webView.uiDelegate = self
    webView.setValue(false, forKey: "drawsBackground")
    if #available(macOS 12.0, *) {
      webView.underPageBackgroundColor = kBasaltColor
    }

    let style: NSWindow.StyleMask = [.titled, .closable, .miniaturizable, .resizable]
    window = NSWindow(
      contentRect: NSRect(x: 0, y: 0, width: 1280, height: 820),
      styleMask: style,
      backing: .buffered,
      defer: false
    )
    window.title = "Gridstone"
    window.minSize = NSSize(width: 900, height: 600)
    window.backgroundColor = kBasaltColor
    window.isOpaque = true
    window.titlebarAppearsTransparent = true
    window.appearance = NSAppearance(named: .darkAqua)
    window.contentView = webView
    window.delegate = self
    window.center()

    loadPlaceholderHtml(message: "Connecting to Gridstone daemon…")
    window.makeKeyAndOrderFront(nil)
    NSApp.activate(ignoringOtherApps: true)
  }

  private func loadPlaceholderHtml(message: String) {
    let escaped = message
      .replacingOccurrences(of: "&", with: "&amp;")
      .replacingOccurrences(of: "<", with: "&lt;")
      .replacingOccurrences(of: ">", with: "&gt;")
    let html = """
      <!doctype html>
      <html>
      <head><meta charset="utf-8"><style>
        html,body{margin:0;height:100%;background:#0D0F12;color:#EDE6D6;
        font-family:-apple-system,BlinkMacSystemFont,sans-serif;
        display:flex;align-items:center;justify-content:center;letter-spacing:.02em}
        .card{border:1px solid #2A313D;background:#14171C;padding:24px 32px;border-radius:10px;text-align:center}
        .title{color:#C89B3C;font-weight:700;font-size:15px;letter-spacing:.12em;margin-bottom:8px}
        .msg{color:#A9A295;font-size:13px}
      </style></head>
      <body><div class="card"><div class="title">GRIDSTONE</div><div class="msg">\(escaped)</div></div></body>
      </html>
      """
    webView.loadHTMLString(html, baseURL: nil)
  }

  // MARK: - Notifications (safe outside .app bundle)

  private func configureNotificationsIfBundled() {
    guard Bundle.main.bundleURL.pathExtension == "app" else {
      return
    }
    let center = UNUserNotificationCenter.current()
    center.requestAuthorization(options: [.alert, .sound, .badge]) { granted, _ in
      self.notificationsEnabled = granted
    }
  }

  private func postPermissionNotification(title: String, body: String, identifier: String) {
    guard notificationsEnabled, Bundle.main.bundleURL.pathExtension == "app" else {
      return
    }
    let content = UNMutableNotificationContent()
    content.title = title
    content.body = body
    content.sound = .default
    let request = UNNotificationRequest(identifier: identifier, content: content, trigger: nil)
    UNUserNotificationCenter.current().add(request, withCompletionHandler: nil)
  }

  // MARK: - Daemon Supervision

  private func gridstoneHomeURL() -> URL {
    if let envHome = ProcessInfo.processInfo.environment["GRIDSTONE_HOME"], !envHome.isEmpty {
      return URL(fileURLWithPath: envHome, isDirectory: true)
    }
    return FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent(".gridstone", isDirectory: true)
  }

  private func isStrictLoopbackHTTPURL(_ url: URL) -> Bool {
    guard let scheme = url.scheme?.lowercased(), scheme == "http" || scheme == "https" else {
      return false
    }
    guard let host = url.host?.lowercased() else {
      return false
    }
    return host == "127.0.0.1" || host == "localhost" || host == "::1" || host == "[::1]"
  }

  private func readExistingLock() -> DaemonInfo? {
    let lockURL = gridstoneHomeURL().appendingPathComponent("daemon.lock")
    guard let data = try? Data(contentsOf: lockURL),
      let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any]
    else {
      return nil
    }
    let pid = (json["pid"] as? NSNumber)?.int32Value ?? 0
    guard pid > 0, Darwin.kill(pid, 0) == 0 else {
      return nil
    }
    let host = (json["host"] as? String) ?? "127.0.0.1"
    let port = (json["port"] as? NSNumber)?.intValue ?? 4370
    let token = (json["token"] as? String) ?? (json["localToken"] as? String) ?? ""
    let urlString = (json["url"] as? String) ?? "http://\(host):\(port)"
    guard let url = URL(string: urlString), isStrictLoopbackHTTPURL(url), !token.isEmpty else {
      return nil
    }
    return DaemonInfo(pid: pid, host: host, port: port, url: url, token: token, supervised: false)
  }

  private func attachOrStartDaemon() {
    if let existing = readExistingLock() {
      verifyDaemonAlive(existing) { alive in
        DispatchQueue.main.async {
          if alive {
            self.onDaemonReady(existing)
          } else {
            self.spawnManagedDaemon()
          }
        }
      }
      return
    }
    spawnManagedDaemon()
  }

  private func verifyDaemonAlive(_ info: DaemonInfo, completion: @escaping (Bool) -> Void) {
    var req = URLRequest(url: info.url)
    req.timeoutInterval = 1.5
    urlSession.dataTask(with: req) { _, response, _ in
      completion(response != nil)
    }.resume()
  }

  private func resolveGridstoneExecutable() -> (executable: String, arguments: [String])? {
    let fm = FileManager.default
    var candidates = [
      "/opt/homebrew/bin/gridstone",
      "/usr/local/bin/gridstone",
      fm.homeDirectoryForCurrentUser.appendingPathComponent(".local/bin/gridstone").path,
    ]
    if let pathEnv = ProcessInfo.processInfo.environment["PATH"] {
      for dir in pathEnv.split(separator: ":") {
        candidates.append("\(dir)/gridstone")
      }
    }
    for path in candidates where fm.isExecutableFile(atPath: path) {
      return (path, ["start", "--desktop"])
    }
    return nil
  }

  private func spawnManagedDaemon() {
    guard let resolved = resolveGridstoneExecutable() else {
      daemonStatusMenuItem.title = "Daemon: CLI not found"
      loadPlaceholderHtml(message: "Could not locate `gridstone` executable on PATH. Start daemon manually or install @gridstone/cli.")
      return
    }

    let process = Process()
    process.executableURL = URL(fileURLWithPath: resolved.executable)
    process.arguments = resolved.arguments

    let outPipe = Pipe()
    process.standardOutput = outPipe
    process.standardError = FileHandle.nullDevice

    outPipe.fileHandleForReading.readabilityHandler = { [weak self] handle in
      let data = handle.availableData
      if data.isEmpty {
        return
      }
      guard let chunk = String(data: data, encoding: .utf8), let self = self else {
        return
      }
      DispatchQueue.main.async {
        self.handleDaemonStdout(chunk)
      }
    }

    process.terminationHandler = { [weak self] proc in
      outPipe.fileHandleForReading.readabilityHandler = nil
      DispatchQueue.main.async {
        guard let self = self, !self.isTerminating else {
          return
        }
        self.daemonStatusMenuItem.title = "Daemon: Exited (\(proc.terminationStatus))"
        if !self.readyReceived {
          self.loadPlaceholderHtml(message: "Gridstone daemon exited before becoming ready (code \(proc.terminationStatus)).")
        }
      }
    }

    do {
      try process.run()
      daemonProcess = process
      daemonStatusMenuItem.title = "Daemon: Launching…"
    } catch {
      daemonStatusMenuItem.title = "Daemon: Launch failed"
      loadPlaceholderHtml(message: "Failed to launch Gridstone daemon: \(error.localizedDescription)")
    }
  }

  private func handleDaemonStdout(_ chunk: String) {
    stdoutBuffer += chunk
    let lines = stdoutBuffer.components(separatedBy: "\n")
    stdoutBuffer = lines.last ?? ""

    for line in lines.dropLast() {
      let trimmed = line.trimmingCharacters(in: .whitespacesAndNewlines)
      guard trimmed.hasPrefix("GRIDSTONE_READY ") else {
        continue
      }
      let jsonText = String(trimmed.dropFirst("GRIDSTONE_READY ".count))
      guard let data = jsonText.data(using: .utf8),
        let payload = try? JSONDecoder().decode(ReadyPayload.self, from: data),
        let url = URL(string: payload.url),
        isStrictLoopbackHTTPURL(url)
      else {
        continue
      }
      readyReceived = true
      let info = DaemonInfo(
        pid: daemonProcess?.processIdentifier,
        host: url.host ?? "127.0.0.1",
        port: payload.port,
        url: url,
        token: payload.token ?? "",
        supervised: true
      )
      onDaemonReady(info)
      return
    }
  }

  private func stopSupervisedDaemon() {
    guard let process = daemonProcess, process.isRunning else {
      return
    }
    process.terminate()
    let deadline = Date().addingTimeInterval(2.0)
    while process.isRunning && Date() < deadline {
      Thread.sleep(forTimeInterval: 0.05)
    }
    if process.isRunning {
      Darwin.kill(process.processIdentifier, SIGKILL)
    }
  }

  // MARK: - Auth Exchange & WebSocket Sync

  private func onDaemonReady(_ info: DaemonInfo) {
    daemonInfo = info
    daemonStatusMenuItem.title = "Daemon: \(info.host):\(info.port)"
    exchangeLocalAuthAndLoad(info)
  }

  private func exchangeLocalAuthAndLoad(_ info: DaemonInfo) {
    guard isStrictLoopbackHTTPURL(info.url) else {
      loadPlaceholderHtml(message: "Refused non-loopback daemon URL.")
      return
    }
    let authURL = info.url.appendingPathComponent("auth/local")
    var req = URLRequest(url: authURL)
    req.httpMethod = "POST"
    req.setValue("application/json", forHTTPHeaderField: "Content-Type")
    req.setValue(info.url.absoluteString, forHTTPHeaderField: "Origin")
    req.httpBody = try? JSONSerialization.data(withJSONObject: ["token": info.token])

    urlSession.dataTask(with: req) { [weak self] _, response, error in
      guard let self = self else {
        return
      }
      if let error = error {
        DispatchQueue.main.async {
          self.loadPlaceholderHtml(message: "Local authentication failed: \(error.localizedDescription)")
        }
        return
      }
      guard let http = response as? HTTPURLResponse, (200..<300).contains(http.statusCode) else {
        let code = (response as? HTTPURLResponse)?.statusCode ?? 0
        DispatchQueue.main.async {
          self.loadPlaceholderHtml(message: "Local authentication rejected (HTTP \(code)).")
        }
        return
      }
      var cookies: [HTTPCookie] = []
      if let fields = http.allHeaderFields as? [String: String] {
        cookies = HTTPCookie.cookies(withResponseHeaderFields: fields, for: info.url)
      }

      if !cookies.isEmpty {
        self.sessionCookieHeader = cookies.map { "\($0.name)=\($0.value)" }.joined(separator: "; ")
      }

      DispatchQueue.main.async {
        let store = WKWebsiteDataStore.default().httpCookieStore
        let group = DispatchGroup()
        for cookie in cookies {
          group.enter()
          store.setCookie(cookie) {
            group.leave()
          }
        }
        group.notify(queue: .main) {
          self.webView.load(URLRequest(url: info.url))
          self.connectWebSocket(info)
        }
      }
    }.resume()
  }

  private func connectWebSocket(_ info: DaemonInfo) {
    wsReconnectWorkItem?.cancel()
    wsTask?.cancel(with: .goingAway, reason: nil)

    guard var comps = URLComponents(url: info.url, resolvingAgainstBaseURL: false) else {
      return
    }
    comps.scheme = info.url.scheme == "https" ? "wss" : "ws"
    comps.path = "/ws"
    comps.query = nil
    guard let wsURL = comps.url else {
      return
    }

    var req = URLRequest(url: wsURL)
    req.setValue(info.url.absoluteString, forHTTPHeaderField: "Origin")
    if let cookie = sessionCookieHeader {
      req.setValue(cookie, forHTTPHeaderField: "Cookie")
    }

    let task = urlSession.webSocketTask(with: req)
    wsTask = task
    task.resume()

    let resumePayload = #"{"type":"resume","lastSeq":0,"subscriptions":{"runIds":[],"global":true}}"#
    task.send(.string(resumePayload)) { _ in }
    receiveNextWebSocketMessage(task, info: info)
  }

  private func receiveNextWebSocketMessage(_ task: URLSessionWebSocketTask, info: DaemonInfo) {
    task.receive { [weak self] result in
      guard let self = self, !self.isTerminating else {
        return
      }
      switch result {
      case .success(let message):
        if case .string(let text) = message {
          self.handleWebSocketFrame(text)
        }
        self.receiveNextWebSocketMessage(task, info: info)
      case .failure:
        self.scheduleWebSocketReconnect(info)
      }
    }
  }

  private func scheduleWebSocketReconnect(_ info: DaemonInfo) {
    guard !isTerminating else {
      return
    }
    let work = DispatchWorkItem { [weak self] in
      self?.connectWebSocket(info)
    }
    wsReconnectWorkItem = work
    DispatchQueue.main.asyncAfter(deadline: .now() + 3.0, execute: work)
  }

  private func handleWebSocketFrame(_ text: String) {
    guard let data = text.data(using: .utf8),
      let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
      let type = json["type"] as? String
    else {
      return
    }

    if type == "snapshot", let pending = json["pendingPermissions"] as? [[String: Any]] {
      for perm in pending {
        if let id = perm["id"] as? String {
          seenPermissionIds.insert(id)
        }
      }
      updatePendingBadge(pending.count)
      return
    }

    if type == "event",
      let event = json["event"] as? [String: Any],
      let kind = event["kind"] as? String,
      kind == "permission"
    {
      let payload = event["payload"] as? [String: Any] ?? [:]
      let perm = (payload["permission"] as? [String: Any]) ?? payload
      let permId = (perm["id"] as? String) ?? UUID().uuidString
      let status = (perm["status"] as? String) ?? "pending"
      if status == "pending" {
        if !seenPermissionIds.contains(permId) {
          seenPermissionIds.insert(permId)
          updatePendingBadge(pendingCount + 1)
          let title = (perm["title"] as? String) ?? "Approval required"
          postPermissionNotification(
            title: "Gridstone — Needs You",
            body: title,
            identifier: "gridstone-perm-\(permId)"
          )
        }
      } else if seenPermissionIds.contains(permId) {
        seenPermissionIds.remove(permId)
        updatePendingBadge(max(0, pendingCount - 1))
      }
    }
  }

  // MARK: - WKNavigationDelegate & WKUIDelegate

  private func isLoopbackHost(_ url: URL) -> Bool {
    guard let scheme = url.scheme?.lowercased(), scheme == "http" || scheme == "https" else {
      return false
    }
    guard let host = url.host?.lowercased() else {
      return false
    }
    let isLoopback = host == "127.0.0.1" || host == "localhost" || host == "::1" || host == "[::1]"
    guard isLoopback || (daemonInfo?.host.lowercased() == host) else {
      return false
    }
    if let expectedPort = daemonInfo?.port {
      let effectivePort = url.port ?? (scheme == "https" ? 443 : 80)
      return effectivePort == expectedPort
    }
    return true
  }

  func webView(
    _ webView: WKWebView,
    decidePolicyFor navigationAction: WKNavigationAction,
    decisionHandler: @escaping (WKNavigationActionPolicy) -> Void
  ) {
    if let url = navigationAction.request.url,
      let scheme = url.scheme?.lowercased(),
      scheme == "http" || scheme == "https",
      !isLoopbackHost(url)
    {
      NSWorkspace.shared.open(url)
      decisionHandler(.cancel)
      return
    }
    decisionHandler(.allow)
  }

  func webView(
    _ webView: WKWebView,
    createWebViewWith configuration: WKWebViewConfiguration,
    for navigationAction: WKNavigationAction,
    windowFeatures: WKWindowFeatures
  ) -> WKWebView? {
    if let url = navigationAction.request.url,
      let scheme = url.scheme?.lowercased(),
      scheme == "http" || scheme == "https"
    {
      NSWorkspace.shared.open(url)
    }
    return nil
  }

  // MARK: - Actions

  @objc private func showMainWindowAction() {
    showMainWindow()
  }

  private func showMainWindow() {
    window.makeKeyAndOrderFront(nil)
    NSApp.activate(ignoringOtherApps: true)
  }

  @objc private func closeMainWindow() {
    window.orderOut(nil)
  }

  @objc private func reloadWebView() {
    webView.reload()
  }

  @objc private func openCommandPalette() {
    showMainWindow()
    let js = "window.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', metaKey: true, bubbles: true }));"
    webView.evaluateJavaScript(js, completionHandler: nil)
  }

  @objc private func quitApp() {
    NSApp.terminate(nil)
  }
}
