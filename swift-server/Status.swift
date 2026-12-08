// Pause switch and status file, for a menu bar panel or any script.
//   ~/.claude-in-safari/paused       exists -> every tool call is refused until it is removed (claude-safari-server --pause / --resume)
//   ~/.claude-in-safari/status.json  written by the running server: version, whether the Safari extension is connected,
//                                    when the last tool call happened, and whether it is paused.
import Foundation

let pausedURL = home.appendingPathComponent(".claude-in-safari/paused")
let statusURL = home.appendingPathComponent(".claude-in-safari/status.json")
var lastCallAt: Double? = nil
var lastStatusWrite = 0.0

/// Pause files. `paused` is for everyone (the popup, --pause); `paused.<agent>` is one agent's own (the pill's pause and Stop on the tab
/// that agent works in). A call is refused if either exists for its agent; a nil agent (the popup) sees only the shared one.
func agentPausedURL(_ agent: String) -> URL { home.appendingPathComponent(".claude-in-safari/paused." + agent) }
func activePausedURL(_ agent: String?) -> URL? {
    let fm = FileManager.default
    if fm.fileExists(atPath: pausedURL.path) { return pausedURL }
    if let a = agent, fm.fileExists(atPath: agentPausedURL(a).path) { return agentPausedURL(a) }
    return nil
}
func removeAllPauses() { // the popup's Resume: everyone's
    let fm = FileManager.default, dir = pausedURL.deletingLastPathComponent()
    try? fm.removeItem(at: pausedURL)
    for f in (try? fm.contentsOfDirectory(atPath: dir.path)) ?? [] where f.hasPrefix("paused.") { try? fm.removeItem(at: dir.appendingPathComponent(f)) }
}
func isPaused(_ agent: String? = agentID) -> Bool { activePausedURL(agent) != nil }
// Two kinds of pause, one file. "session" (the pill, Space): for this piece of work only; it ends by itself after 5 minutes in
// which no tool call came (a call refused while paused counts as one). Empty (the popup's "Pause for everyone", --pause, Esc):
// stays until resumed.
// A third content, "stop" (the pill's or popup's Stop): the task is over. Its calls are refused at once, and the file goes away
// after a quiet minute, so the next task starts normally.
func pauseKind(_ agent: String? = agentID) -> String? {
    guard let u = activePausedURL(agent) else { return nil }
    let s = (try? String(contentsOf: u, encoding: .utf8))?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
    return s.isEmpty ? (u == pausedURL ? "all" : "session") : s
}
func pauseSession(_ agent: String? = agentID) -> Bool { pauseKind(agent) == "session" }
func isStopped(_ agent: String? = agentID) -> Bool { pauseKind(agent) == "stop" }
let TASK_QUIET = 60.0 // the same quiet minute after which the pill goes away
/// Stop: ends the task now. Its waiting and later calls are refused, the recording is closed, windows go back, the pill says so.
/// agent: the one whose task it is (the pill on its tab); nil = everyone's (the popup's Stop).
func stopTask(_ why: String, agent: String? = agentID) {
    if pauseKind(agent) == "all" { return } // a pause for everyone stays as it is
    try? FileManager.default.createDirectory(at: pausedURL.deletingLastPathComponent(), withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
    FileManager.default.createFile(atPath: (agent.map(agentPausedURL) ?? pausedURL).path, contents: Data("stop".utf8), attributes: [.posixPermissions: 0o600])
    writeStatus(force: true); journalEvent(why == "expired" ? "pause ended: task stopped" : "stop", host: "")
    recEndNow()
    FileManager.default.createFile(atPath: windowsBackURL(agent).path, contents: Data(), attributes: [.posixPermissions: 0o600])
    call("task_ended", ["why": why, "agent": agent.map { $0 as Any } ?? NSNull()], timeout: 3) { _ in }
}
func pauseTick() {
    guard let u = activePausedURL(agentID), let k = pauseKind(), k != "all", let m = (try? FileManager.default.attributesOfItem(atPath: u.path))?[.modificationDate] as? Date,
          Date().timeIntervalSince(m) > TASK_QUIET else { return }
    // A task pause nobody resumed within the quiet minute: the task is stopped (said on the pill), never silently resumed.
    if k == "session" { return stopTask("expired") }
    try? FileManager.default.removeItem(at: u); writeStatus(force: true)
}
let PAUSE_WAIT = Int(ProcessInfo.processInfo.environment["CIS_PAUSE_WAIT"] ?? "") ?? 30 // seconds; tests make it short
/// A call that finds the pause: shows the paused pill, then waits up to 30 s for the person to resume.
func waitResume(_ done: @escaping (Bool) -> Void) {
    if let u = activePausedURL(agentID) { try? FileManager.default.setAttributes([.modificationDate: Date()], ofItemAtPath: u.path) } // the session goes on
    writeStatus()
    call("show_paused", [String: Any](), timeout: 3) { _ in }
    var n = 0
    func tick() {
        if isStopped() { return done(false) }
        if !isPaused() { return done(true) }
        n += 1
        if n >= PAUSE_WAIT * 2 { return done(false) }
        Q.asyncAfter(deadline: .now() + 0.5, execute: tick)
    }
    Q.asyncAfter(deadline: .now() + 0.5, execute: tick)
}

let STOPPED_MESSAGE = "The user stopped this task in Claude in Safari. Nothing was done. Do not retry: tell the user you stopped and wait for their next request."
let PAUSED_MESSAGE = "Claude's access to Safari is paused by the user (the pause switch in Claude in Safari). Nothing was done. Ask the user to resume it."

var statusWritePending = false

/// Writes status.json (at most about once a second unless forced; a throttled call is not lost, it is written
/// when the second is up). Call only on Q.
func writeStatus(force: Bool = false) {
    let now = Date().timeIntervalSince1970
    if !force && now - lastStatusWrite < 1 {
        if !statusWritePending {
            statusWritePending = true
            Q.asyncAfter(deadline: .now() + (1 - (now - lastStatusWrite))) { statusWritePending = false; writeStatus(force: true) }
        }
        return
    }
    lastStatusWrite = now
    var o: [String: Any] = ["pid": Int(ProcessInfo.processInfo.processIdentifier), "version": SERVER_VERSION, "mode": mode ?? "starting",
                            "extensionConnected": mode == "hub" ? extUp() : false, "paused": isPaused(), "updated": now]
    if let t = lastCallAt { o["lastCall"] = t }
    try? FileManager.default.createDirectory(at: statusURL.deletingLastPathComponent(), withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
    try? jsonData(o, pretty: true).write(to: statusURL, options: .atomic)
}

/// `claude-safari-server --pause | --resume | --status`
func pauseCLI() -> Never {
    let a = CommandLine.arguments
    let fm = FileManager.default
    if a.contains("--pause") {
        try? fm.createDirectory(at: pausedURL.deletingLastPathComponent(), withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
        fm.createFile(atPath: pausedURL.path, contents: Data(), attributes: [.posixPermissions: 0o600])
        print("Paused: Claude cannot use Safari until you run --resume."); exit(0)
    }
    if a.contains("--resume") { try? fm.removeItem(at: pausedURL); print("Resumed."); exit(0) }
    print("paused: \(isPaused())")
    if let d = try? Data(contentsOf: statusURL), let s = String(data: d, encoding: .utf8) { print(s) } else { print("no running server has written a status yet") }
    exit(0)
}
