// "Windows side by side" (policy.json "tileWindows", on by default; the popup has the switch): when Claude starts a piece of
// work (its first tool call after a quiet minute), Safari's front window takes the left ~70% of its screen and the Claude app's
// window the rest, so the person sees both. It uses the Accessibility API, which macOS allows only to apps the person has
// listed in System Settings > Privacy & Security > Accessibility (Claude Desktop starts this server as its own app, so the
// entry is "claude-safari-server"; the popup has a button to that page).
// Without that permission nothing is moved.
import AppKit
import ApplicationServices

/// Pure geometry: the visible area of a screen (top-left origin) split into Safari (left) and Claude (right).
/// claudeWidth: the width Claude's window actually keeps (it has a minimum): wider than its share, it sits at the right edge
/// at that width (at most 60% of the screen) and Safari gets the rest.
func tileRects(_ area: CGRect, safariShare: Double = 0.7, claudeWidth: Double? = nil) -> (safari: CGRect, claude: CGRect) {
    var sw = (area.width * safariShare).rounded()
    if let c = claudeWidth, c > area.width - sw + 2 { sw = area.width - min(c, (area.width * 0.6).rounded()) }
    return (CGRect(x: area.minX, y: area.minY, width: sw, height: area.height),
            CGRect(x: area.minX + sw, y: area.minY, width: area.width - sw, height: area.height))
}

// Asked in a fresh child process each time: a long-running process may keep its first answer after the person changes the
// setting, and the child counts as this server for macOS (same program, started by it).
private var axCache: (t: Double, ok: Bool)? = nil
func windowsAllowed() -> Bool {
    let now = Date().timeIntervalSince1970
    if let c = axCache, now - c.t < 1.5 { return c.ok } // the popup asks every 2 s, the pill on every action
    let ok = axProbe(); axCache = (now, ok); return ok
}
private func axProbe() -> Bool {
    let p = Process(); p.executableURL = URL(fileURLWithPath: CommandLine.arguments[0]).standardizedFileURL; p.arguments = ["--ax-check"]
    p.standardOutput = FileHandle.nullDevice; p.standardError = FileHandle.nullDevice
    guard (try? p.run()) != nil else { return AXIsProcessTrusted() }
    p.waitUntilExit()
    return p.terminationStatus == 0
}
func axCheckCLI() -> Never { exit(AXIsProcessTrusted() ? 0 : 1) }
// Claude Desktop starts the server as its own app (not as part of Claude), so the switch to turn on is "claude-safari-server".
func openAccessibilitySettings() {
    _ = AXIsProcessTrustedWithOptions([kAXTrustedCheckOptionPrompt.takeUnretainedValue() as String: true] as CFDictionary)
    let p = Process(); p.executableURL = URL(fileURLWithPath: "/usr/bin/open")
    p.arguments = ["x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility"]
    try? p.run()
}
private var askedAX = false

private func frontWindow(_ bundle: String) -> AXUIElement? {
    guard let app = NSRunningApplication.runningApplications(withBundleIdentifier: bundle).first else { return nil }
    let el = AXUIElementCreateApplication(app.processIdentifier)
    for attr in [kAXMainWindowAttribute, kAXFocusedWindowAttribute] {
        var v: CFTypeRef?
        if AXUIElementCopyAttributeValue(el, attr as CFString, &v) == .success, let w = v { return (w as! AXUIElement) }
    }
    var v: CFTypeRef?
    if AXUIElementCopyAttributeValue(el, kAXWindowsAttribute as CFString, &v) == .success, let ws = v as? [AXUIElement] { return ws.first }
    return nil
}
private func frame(_ w: AXUIElement) -> CGRect? {
    var p: CFTypeRef?, s: CFTypeRef?
    var pt = CGPoint.zero, sz = CGSize.zero
    guard AXUIElementCopyAttributeValue(w, kAXPositionAttribute as CFString, &p) == .success, AXUIElementCopyAttributeValue(w, kAXSizeAttribute as CFString, &s) == .success,
          AXValueGetValue(p as! AXValue, .cgPoint, &pt), AXValueGetValue(s as! AXValue, .cgSize, &sz) else { return nil }
    return CGRect(origin: pt, size: sz)
}
private func place(_ w: AXUIElement, _ r: CGRect) {
    var o = r.origin, s = r.size
    // Size, position, size again: an app may keep a window inside the screen, so a move or a resize alone can be clamped.
    if let v = AXValueCreate(.cgSize, &s) { AXUIElementSetAttributeValue(w, kAXSizeAttribute as CFString, v) }
    if let p = AXValueCreate(.cgPoint, &o) { AXUIElementSetAttributeValue(w, kAXPositionAttribute as CFString, p) }
    if let v = AXValueCreate(.cgSize, &s) { AXUIElementSetAttributeValue(w, kAXSizeAttribute as CFString, v) }
}
private func near(_ a: CGRect, _ b: CGRect, _ tol: CGFloat) -> Bool {
    abs(a.minX - b.minX) < tol && abs(a.minY - b.minY) < tol && abs(a.width - b.width) < tol && abs(a.height - b.height) < tol
}
/// Moves windows to their targets together over ~0.35 s (ease in-out), so they glide instead of jumping. Instant when the person
/// asked macOS to reduce motion. The caller places each window exactly afterwards (place/placeChecked), so a clamped frame is fixed.
private func animate(_ items: [(w: AXUIElement, from: CGRect, to: CGRect)], duration: Double = 0.35) {
    guard !items.isEmpty, !NSWorkspace.shared.accessibilityDisplayShouldReduceMotion else { return }
    let t0 = Date()
    while true {
        let t = min(1, Date().timeIntervalSince(t0) / duration)
        let e = t < 0.5 ? 2 * t * t : 1 - pow(-2 * t + 2, 2) / 2
        for (w, a, b) in items {
            func mix(_ x: CGFloat, _ y: CGFloat) -> CGFloat { x + (y - x) * CGFloat(e) }
            var o = CGPoint(x: mix(a.minX, b.minX), y: mix(a.minY, b.minY)), s = CGSize(width: mix(a.width, b.width), height: mix(a.height, b.height))
            guard let po = AXValueCreate(.cgPoint, &o), let sz = AXValueCreate(.cgSize, &s) else { continue }
            // Growing: move first, then resize; shrinking: resize first. Either way the window never pokes out of the screen and gets clamped.
            if b.width > a.width { AXUIElementSetAttributeValue(w, kAXPositionAttribute as CFString, po); AXUIElementSetAttributeValue(w, kAXSizeAttribute as CFString, sz) }
            else { AXUIElementSetAttributeValue(w, kAXSizeAttribute as CFString, sz); AXUIElementSetAttributeValue(w, kAXPositionAttribute as CFString, po) }
        }
        if t >= 1 { break }
        usleep(8_000)
    }
}
/// Puts a window back and checks: some apps (Claude's window) settle late or refuse the first try.
private func placeChecked(_ w: AXUIElement, _ r: CGRect) -> Bool {
    for _ in 0..<3 {
        place(w, r); usleep(400_000)
        if let f = frame(w), near(f, r, 4) { return true }
    }
    return false
}

private var tilePending = false
private let tileLock = NSLock()
/// Lays the windows out once per piece of work, and only after the agent's own window is open, so the person's window is not resized first.
func tileNow() { tileLock.lock(); let go = tilePending; tilePending = false; tileLock.unlock(); if go { tileWindowsIfWanted() } }
func markTilePending() { tileLock.lock(); tilePending = true; tileLock.unlock() }
/// Called on the first tool call after a quiet minute. Off the server queue: Accessibility calls can be slow.
func tileWindowsIfWanted() {
    guard loadPolicy().0.tileWindows, ProcessInfo.processInfo.environment["CIS_NO_TILE"] == nil else { return } // tests never move windows
    guard windowsAllowed() else {
        Q.async { windowsLog(["error": "no Accessibility permission"]) }
        if !askedAX { askedAX = true; _ = AXIsProcessTrustedWithOptions([kAXTrustedCheckOptionPrompt.takeUnretainedValue() as String: true] as CFDictionary) }
        return
    }
    DispatchQueue.global().asyncAfter(deadline: .now() + 1) { // after the extension brought the working window forward
        guard let sw = frontWindow("com.apple.Safari"), let sf = frame(sw) else { return }
        // The screen Safari is on, in the top-left coordinates Accessibility uses (Cocoa's origin is the bottom left of the main screen).
        guard let mainH = NSScreen.screens.first?.frame.height else { return }
        let screens = NSScreen.screens.map { s -> CGRect in let v = s.visibleFrame; return CGRect(x: v.minX, y: mainH - v.maxY, width: v.width, height: v.height) }
        let c = CGPoint(x: sf.midX, y: sf.midY)
        guard let area = screens.first(where: { $0.contains(c) }) ?? screens.first else { return }
        let (a0, b) = tileRects(area)
        let a = a0
        let cw = frontWindow("com.anthropic.claudefordesktop")
        guard let w = cw else { return } // no Claude window: leave Safari as it is
        let before = NSWorkspace.shared.frontmostApplication
        let cf = frame(w)
        // Claude first: its window has a minimum width, wider than its share on smaller screens. Where it keeps more than it was
        // given, it goes to the right edge at its own width and Safari takes the rest, so the two never overlap or spill off screen.
        animate(([cf.map { (w, $0, b) }, (sw, sf, a)] as [(w: AXUIElement, from: CGRect, to: CGRect)?]).compactMap { $0 })
        place(w, b)
        usleep(300_000)
        var sa = a
        if let got = frame(w), got.width > b.width + 2 || got.maxX > area.maxX + 2 {
            let (na, nb) = tileRects(area, claudeWidth: Double(got.width))
            _ = placeChecked(w, nb)
            sa = na
        }
        _ = placeChecked(sw, sa)
        usleep(1_000_000) // where the windows settle (an app may adjust the size it was given), read after a moment
        let settled = [(sw, sf, "com.apple.Safari"), (w, cf, "com.anthropic.claudefordesktop")].map { ($0.0, $0.1, frame($0.0), $0.2) }
        Q.async {
            // Another server (another agent) may have tiled already and left how things were on disk: that record is kept, never overwritten by a tiling that finds the windows already in place.
            if saved.isEmpty { loadWindowsFile() }
            if saved.isEmpty { savedFront = before; savedAt = Date().timeIntervalSince1970 } // the first tiling of a piece of work keeps how things were
            for (el, orig, now, bundle) in settled {
                guard let o = orig, let n = now, !near(o, n, 6) else { continue } // already in place (the Claude window tiled for another agent): nothing to put back
                // Tiled again while still tiled (a new task): the size from before the first tiling stays.
                if let i = saved.firstIndex(where: { CFEqual($0.el, el) }) { saved[i].set = n }
                else { saved.append((el, o, n, bundle)) }
            }
            if !saved.isEmpty { saveWindowsFile() }
            windowsLog(["tiled": saved.count, "dbg": settled.map { "\($0.3.suffix(6)) \($0.1.map { "\(Int($0.minX)),\(Int($0.width))" } ?? "-") -> \($0.2.map { "\(Int($0.minX)),\(Int($0.width))" } ?? "-")" }])
        }
    }
}

// Windows as they were before tiling (this server only, in memory), restored when the piece of work ends: 5 minutes without
// calls, or a pause for everyone. A window the person moved or resized meanwhile is left where they put it.
private var saved: [(el: AXUIElement, orig: CGRect, set: CGRect, bundle: String)] = []
// The same on disk, so a restart of Claude Desktop (and of this server with it) does not lose how the windows were.
private let windowsSavedURL = home.appendingPathComponent(".claude-in-safari/windows-saved.json")
private func saveWindowsFile() {
    if saved.isEmpty { try? FileManager.default.removeItem(at: windowsSavedURL); return }
    let a = saved.map { ["bundle": $0.bundle, "orig": [$0.orig.minX, $0.orig.minY, $0.orig.width, $0.orig.height], "set": [$0.set.minX, $0.set.minY, $0.set.width, $0.set.height]] as [String: Any] }
    try? jsonData(["windows": a, "at": savedAt]).write(to: windowsSavedURL, options: .atomic)
}
/// After a restart: the windows a previous server tiled and never put back, found again by app (its front window).
private func loadWindowsFile() {
    guard saved.isEmpty, let o = parse((try? Data(contentsOf: windowsSavedURL)) ?? Data()), let a = o["windows"] as? [[String: Any]] else { return }
    func rect(_ v: Any?) -> CGRect? { guard let n = v as? [Double], n.count == 4 else { return nil }; return CGRect(x: n[0], y: n[1], width: n[2], height: n[3]) }
    for w in a {
        guard let b = w["bundle"] as? String, let orig = rect(w["orig"]), let set = rect(w["set"]), let el = frontWindow(b) else { continue }
        saved.append((el, orig, set, b))
    }
    savedAt = o["at"] as? Double ?? 0
    if saved.isEmpty { try? FileManager.default.removeItem(at: windowsSavedURL) }
}
private var loadedWindowsFile = false
private var savedFront: NSRunningApplication? = nil, savedAt = 0.0
// The request to put windows back now (the pill's "Restore windows"): a file, because the server that moved them may not be
// the one the pill talks to. Every server looks at it; it is gone after 10 s.
func windowsBackURL(_ agent: String?) -> URL { home.appendingPathComponent(".claude-in-safari/windows-back" + (agent.map { "." + $0 } ?? "")) } // nil: everyone's
let windowsLogURL = home.appendingPathComponent(".claude-in-safari/windows.json") // what was done last, for the popup's diagnostics
private func windowsLog(_ o: [String: Any]) { try? jsonData(o.merging(["t": Date().timeIntervalSince1970]) { $1 }).write(to: windowsLogURL, options: .atomic) }
func windowsTick() { // on Q, every few seconds
    let fm = FileManager.default, now = Date().timeIntervalSince1970
    // Asked back (the pill's button or Stop): by this agent's own file or the shared one; each file is gone after 10 s.
    var backAt: Double? = nil
    for u in [windowsBackURL(agentID), windowsBackURL(nil)] {
        guard let b = (try? fm.attributesOfItem(atPath: u.path))?[.modificationDate] as? Date else { continue }
        if now - b.timeIntervalSince1970 > 10 { try? fm.removeItem(at: u) } else { backAt = max(backAt ?? 0, b.timeIntervalSince1970) }
    }
    if !loadedWindowsFile, windowsAllowed() { loadedWindowsFile = true; loadWindowsFile() }
    // A session that was killed or restarted before it put the windows back leaves its file behind: the file of a session that is alive
    // is touched every tick, so one nobody touched for 90 s is picked up by any server and put back.
    if saved.isEmpty, windowsAllowed(), let m = (try? fm.attributesOfItem(atPath: windowsSavedURL.path))?[.modificationDate] as? Date, now - m.timeIntervalSince1970 > 90 { loadWindowsFile() }
    guard !saved.isEmpty else { return }
    if now - (lastCallAt ?? 0) <= 62 { try? fm.setAttributes([.modificationDate: Date()], ofItemAtPath: windowsSavedURL.path) }
    // Back when the task ends: the same quiet minute after which the pill goes away (no calls come while paused), or asked.
    let idle = now - (lastCallAt ?? 0) > 62
    let asked = backAt.map { now - $0 <= 10 && $0 > savedAt } ?? false
    guard idle || asked else { return } // a pause leaves windows alone: the task is not over
    let list = saved, front = savedFront
    saved = []; savedFront = nil; saveWindowsFile()
    DispatchQueue.global().async {
        var back = 0, kept = 0
        var failed = 0
        var moves: [(w: AXUIElement, from: CGRect, to: CGRect)] = []
        for s in list {
            // Moved or resized by the person since (more than a small settling difference): left where they put it.
            // Only the position counts as the person's move: apps adjust a window's size on their own (the Claude window re-lays itself out).
            guard let now = frame(s.el), abs(now.minX - s.set.minX) < 40, abs(now.minY - s.set.minY) < 40 else { kept += 1; continue }
            moves.append((s.el, now, s.orig))
        }
        animate(moves)
        for m in moves { if placeChecked(m.w, m.to) { back += 1 } else { failed += 1 } }
        Q.async { windowsLog(["restored": back, "keptMoved": kept, "failed": failed, "why": asked ? (isStopped() ? "stopped" : "asked") : "work ended"]) }
        // The app that was in front comes back only if the person is still on Safari or Claude (never pull them out of something else).
        let cur = NSWorkspace.shared.frontmostApplication?.bundleIdentifier
        if let f = front, !f.isTerminated, cur == "com.apple.Safari" || cur == "com.anthropic.claudefordesktop" { f.activate() }
    }
}
