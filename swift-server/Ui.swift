// Requests from the extension's toolbar popup: status, pause switch, per-site rule.
// Only the Safari extension peer may send these (the hub already checks its Origin and token).
// Loosening anything (resume, allow a site) asks for Touch ID when "touchID" is on in the policy.
import Foundation
import LocalAuthentication

func uiStatus(_ host: String, _ agent: String? = nil) -> [String: Any] {
    let (p, err) = loadPolicy()
    let rule = isBlocked(host, p) ? "block" : (p.confirmAll || p.confirm.contains { hostMatches(host, $0) }) ? "ask" : "allow"
    return ["version": SERVER_VERSION, "paused": isPaused(agent) && !isStopped(agent), "pauseKind": pauseKind(agent).map { $0 as Any } ?? NSNull(), "busy": lastCallAt.map { Date().timeIntervalSince1970 - $0 < TASK_QUIET } ?? false, "rule": rule, "host": host, "touchID": p.touchID, "confirmFields": p.confirmFields, "confirmMoney": p.confirmMoney,
            "redact": !p.redact.isEmpty, "confirmAll": p.confirmAll, "recording": isRecording(), "recordAll": p.recordAll, "tileWindows": p.tileWindows, "recordSession": sessionRecording().map { $0 as Any } ?? NSNull(), "diag": uiDiag(err)]
}

/// Diagnostics for the popup: what the person needs to tell whether the pieces are in place.
private func uiDiag(_ policyError: String?) -> [String: Any] {
    var bio: NSError?
    var d: [String: Any] = ["pid": Int(ProcessInfo.processInfo.processIdentifier), "mode": mode ?? "starting",
                            "extensions": exts.filter { !$0.closed }.count, "policyPath": policyURL.path,
                            "touchIDAvailable": LAContext().canEvaluatePolicy(.deviceOwnerAuthenticationWithBiometrics, error: &bio), "windowsAllowed": windowsAllowed()]
    if let t = lastCallAt { d["lastCall"] = t }
    if let e = policyError { d["policyError"] = e }
    if let w = parse((try? Data(contentsOf: windowsLogURL)) ?? Data()) { d["windows"] = w }
    return d
}

private func setRule(_ host: String, _ rule: String) {
    ensurePolicyFile()
    var o = ((try? JSONSerialization.jsonObject(with: Data(contentsOf: policyURL))) as? [String: Any]) ?? [:]
    func list(_ k: String) -> [String] { (o[k] as? [String]) ?? [] }
    var blocked = list("blocked").filter { $0.lowercased() != host }, confirm = list("confirm").filter { $0.lowercased() != host }
    if rule == "block" { blocked.append(host) } else if rule == "ask" { confirm.append(host) }
    o["blocked"] = blocked; o["confirm"] = confirm
    if let d = try? JSONSerialization.data(withJSONObject: o, options: [.prettyPrinted, .sortedKeys]) { try? d.write(to: policyURL, options: .atomic) }
}

func uiRequest(_ m: [String: Any], reply: @escaping ([String: Any]) -> Void) {
    let host = (m["host"] as? String ?? "").lowercased()
    let (p, _) = loadPolicy()
    // The pill names the agent that works in its tab (the extension knows); the popup has none and speaks for everyone.
    let agent = m["agent"] as? String
    func done() { reply(uiStatus(host, agent)) }
    func loosen(_ reason: String, _ f: @escaping () -> Void) {
        // strict: from the in-page pill, which Claude could also reach: always ask the owner.
        guard p.touchID || m["strict"] as? Bool == true else { f(); return done() }
        confirmOwner(reason) { ok in Q.async { if ok { f() }; done() } }
    }
    switch m["ui"] as? String {
    case "pause":
        try? FileManager.default.createDirectory(at: pausedURL.deletingLastPathComponent(), withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
        // From the pill (button, Space, Esc): this task only. From the popup ("Pause for everyone") or --pause: until resumed.
        if pauseKind(agent) == "all" && m["off"] as? Bool != true { return done() } // a pause for everyone is never turned into a shorter one
        let session = m["strict"] as? Bool == true && m["scope"] as? String != "all"
        FileManager.default.createFile(atPath: (session ? agent.map(agentPausedURL) ?? pausedURL : pausedURL).path, contents: Data((session ? "session" : m["off"] as? Bool == true ? "off" : "").utf8), attributes: [.posixPermissions: 0o600]); writeStatus(force: true)
        journalEvent(session ? "pause (session)" : "pause", host: host); done()
    case "stop":
        stopTask("stopped", agent: agent); done()
    case "resume":
        loosen("resume Claude in Safari") { if let a = agent { try? FileManager.default.removeItem(at: agentPausedURL(a)); try? FileManager.default.removeItem(at: pausedURL) } else { removeAllPauses() }; writeStatus(force: true); journalEvent("resume", host: host) }
    case "rule":
        let rule = m["rule"] as? String ?? "ask"
        guard !host.isEmpty, ["allow", "ask", "block"].contains(rule) else { return done() }
        let cur = uiStatus(host)["rule"] as? String
        if rule == "allow" || (rule == "ask" && cur == "block") { loosen("allow Claude on \(host)") { setRule(host, rule); journalEvent("rule " + rule, host: host) } }
        else { setRule(host, rule); journalEvent("rule " + rule, host: host); done() }
    case "set":
        let key = m["key"] as? String ?? "", on = m["on"] as? Bool ?? false
        // Settings live in the toolbar popup only: the pill (strict) cannot change them.
        guard ["touchID", "redact", "recordAll", "tileWindows"].contains(key), m["strict"] as? Bool != true else { return done() }
        func write() {
            ensurePolicyFile()
            var o = ((try? JSONSerialization.jsonObject(with: Data(contentsOf: policyURL))) as? [String: Any]) ?? [:]
            if key == "redact" { o["redact"] = on ? ["*"] : [] } else { o[key] = on }
            if let d = try? JSONSerialization.data(withJSONObject: o, options: [.prettyPrinted, .sortedKeys]) { try? d.write(to: policyURL, options: .atomic) }
        }
        func record() { write(); journalEvent(key + (on ? " on" : " off")); if key == "recordAll" { broadcastRecState() } }
        if on || key == "tileWindows" { record(); done() } // window layout is no protection: no confirmation
        else { loosen(key == "touchID" ? "turn off Touch ID" : key == "recordAll" ? "stop recording every session" : "turn off masking of personal data", record) }
    case "journal":
        // Newest first. The pill asks for its own site only; the popup for every site.
        let only = m["site"] as? Bool == true ? host : nil
        var r = uiStatus(host); r["journal"] = journalRead(host: only, limit: min(max(m["limit"] as? Int ?? 40, 1), 200)); reply(r)
    case "record":
        // This session only (the "recordAll" setting is not touched). Turning it on tightens oversight; turning it off loosens
        // it (Touch ID from the pill, or when touchID is on).
        let on = m["on"] as? Bool ?? false
        if on { setRecording(true); journalEvent("record on", host: host); done() }
        else { loosen("stop recording Claude's session") { setRecording(false); journalEvent("record off", host: host) } }
    case "recordings":
        var r = uiStatus(host); r["recordings"] = recList(limit: min(max(m["limit"] as? Int ?? 30, 1), 200)); reply(r)
    case "open":
        recOpen(m["file"] as? String); done()
    case "windowsBack":
        // claude: from the "Returning to Claude" countdown: Claude Desktop comes to the front when the windows are back.
        FileManager.default.createFile(atPath: windowsBackURL(agent).path, contents: m["claude"] as? Bool == true ? Data("claude".utf8) : Data(), attributes: [.posixPermissions: 0o600]); done()
    case "windowsKeep":
        FileManager.default.createFile(atPath: windowsKeepURL.path, contents: Data(), attributes: [.posixPermissions: 0o600]); done()
    case "windowsPending":
        var r = uiStatus(host, agent); r["windowsPending"] = windowsPending(); reply(r)
    case "axSettings":
        // Lists this server under Accessibility (macOS asks once) and opens that settings page.
        if m["strict"] as? Bool != true { openAccessibilitySettings() }
        done()
    case "share":
        recShare(m["file"] as? String); done()
    case "rules":
        // Every site with its own rule (popup): blocked and ask lists from policy.json.
        var r = uiStatus(host)
        r["rules"] = ["blocked": p.blocked, "confirm": p.confirm, "confirmAll": p.confirmAll]; reply(r)
    default: done()
    }
}
