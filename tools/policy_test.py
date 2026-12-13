#!/usr/bin/env python3
"""Policy tests for the Swift server with a fake Safari extension (no Safari, no dialogs).
Usage: python3 tools/policy_test.py [/path/to/claude-safari-server]
The server must be a TEST build: swiftc -D CIS_TEST (the answer hooks CIS_OWNER_ANSWER / CIS_CONFIRM_ANSWER / CIS_OWNER_PREVIEW are not in the public build)."""
import json, os, socket, subprocess, base64, struct, sys, tempfile, threading, time, shutil

SERVER = sys.argv[1] if len(sys.argv) > 1 else "claude-safari-server"
TABS = {1: "https://bank.example/login", 2: "https://news.example/a", 3: "https://www.shop.example/cart", 4: "", 5: "favorites://", 6: "file:///Users/x/a.html"}
ACTIVE = 2
fails = []

def make_png(w, h):
    import zlib
    def chunk(t, d): return struct.pack(">I", len(d)) + t + d + struct.pack(">I", zlib.crc32(t + d) & 0xffffffff)
    rows = b"".join(b"\x00" + bytes([200, (y * 255) // h, 128]) * w for y in range(h))
    return base64.b64encode(b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", w, h, 8, 2, 0, 0, 0)) + chunk(b"IDAT", zlib.compress(rows)) + chunk(b"IEND", b"")).decode()
PNG = make_png(300, 1200)
PII_TEXT = "Contact Jane Doe at jane.doe@example.com or +1 415 555 0134, card 4111 1111 1111 1111. Order 12345 ships Friday."

def check(name, ok, info=""):
    print(("PASS " if ok else "FAIL ") + name + ("" if ok else "  -> " + str(info)))
    if not ok: fails.append(name)

class Ws:
    def __init__(self, port, origin, token):
        self.s = socket.create_connection(("127.0.0.1", port))
        h = ("GET /?t=%s HTTP/1.1\r\nHost: x\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n"
             "Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\nOrigin: %s\r\n\r\n") % (token, origin)
        self.s.sendall(h.encode()); r = b""
        while b"\r\n\r\n" not in r: r += self.s.recv(1024)
    def send(self, o):
        d = json.dumps(o, ensure_ascii=False).encode(); m = os.urandom(4); n = len(d)
        hdr = bytes([0x81]) + (bytes([0x80 | n]) if n < 126 else bytes([0x80 | 126]) + struct.pack(">H", n) if n < 65536 else bytes([0x80 | 127]) + struct.pack(">Q", n))
        self.s.sendall(hdr + m + bytes(b ^ m[i % 4] for i, b in enumerate(d)))
    def rd(self, n):
        b = b""
        while len(b) < n:
            c = self.s.recv(n - len(b))
            if not c: raise EOFError
            b += c
        return b
    def recv(self):
        b1, b2 = self.rd(2); n = b2 & 0x7f
        if n == 126: n = struct.unpack(">H", self.rd(2))[0]
        return json.loads(self.rd(n))

LAST_STEP = [""]
GRANTED = []
def fake_extension(ws, broken_tab_info):
    def run():
        try:
            while True:
                m = ws.recv()
                if m.get("ping"): continue
                if "method" not in m: continue # e.g. {"recState": …}, the recording switch
                meth, p = m["method"], m.get("params", {})
                if isinstance(p, dict) and p.get("__step"): LAST_STEP[0] = p["__step"] # the call's token, echoed in its frame
                tid = p.get("tabId") or ACTIVE
                if meth == "tabs": res = [{"id": i, "title": "T%d" % i, "url": u, "active": i == ACTIVE} for i, u in TABS.items()]
                elif meth == "tab_info":
                    if broken_tab_info: ws.send({"id": m["id"], "error": "unknown method"}); continue
                    res = {"id": tid, "url": TABS[tid], "title": "T"}
                elif meth in ("new_tab", "navigate"):
                    u = p.get("url", "")
                    res = {"id": 9, "url": TABS[1] if u.endswith("/redirect") else u, "title": "N"}
                elif meth == "tab_gate": res = {"needs": {"id": 77, "title": "Inbox\nsecret", "host": "mail.example"}} if p.get("tabId") == 77 else {"ok": True}
                elif meth == "grant_tab": GRANTED.append(p.get("tabId")); res = True
                elif meth == "upload_file": res = {"files": [{"name": f["name"], "mime": f["mime"], "len": len(f["data"])} for f in p["files"]], "ref": p.get("ref")}
                elif meth == "get_text": res = {"text": PII_TEXT, "url": "https://news.example/a?to=jane.doe@example.com"}
                elif meth == "ask_fill": res = {"answer": {"pwself": "filled", "pwno": "cancel"}.get(p.get("ref"), "claude")}
                elif meth == "field_kind" and p.get("act") == "script": res = {"kind": "script", "path": "/settings/profile" if p.get("tabId") == 3 else "/", "risky": p.get("tabId") == 1}
                elif meth == "field_kind": res = {"kind": {"pw": "secret", "pwself": "secret", "pwno": "secret", "nm": "personal", "pay": "money", "del": "delete", "auth": "access", "sgn": "signin", "sub": "publish", "irr": "irreversible"}.get(p.get("ref"), ""), "name": "Pay now" if p.get("ref") == "pay" else "Password", "risky": p.get("tabId") == 1}
                elif meth == "fullshot": res = {"dataUrl": "data:image/png;base64," + PNG, "pages": 1}
                else: res = {"ok": True, "method": meth, "tab": tid}
                ws.send({"id": m["id"], "result": res})
        except Exception: pass
    threading.Thread(target=run, daemon=True).start()

class Srv:
    """One server instance with its own HOME (policy file, token) and port."""
    count = 0
    def __init__(self, policy, answer=None, broken_tab_info=False, extra_env=None):
        Srv.count += 1
        self.port = 19300 + Srv.count + (os.getpid() % 500)
        self.home = tempfile.mkdtemp(prefix="cis-policy-")
        os.makedirs(self.home + "/.claude-in-safari")
        if policy is not None:
            with open(self.home + "/.claude-in-safari/policy.json", "w") as f: f.write(policy if isinstance(policy, str) else json.dumps(policy))
        env = dict(os.environ, HOME=self.home, SAFARI_CLAUDE_PORT=str(self.port), CIS_NO_UPDATE_CHECK="1", CIS_PAUSE_WAIT="1", CIS_NO_TILE="1", **(extra_env or {}))
        if answer: env["CIS_CONFIRM_ANSWER"] = answer
        if answer and "CIS_OWNER_ANSWER" not in env: env["CIS_OWNER_ANSWER"] = "no" if answer == "deny" else "yes" # sensitive actions use Touch ID only
        env.setdefault("CIS_OWNER_ANSWER", "no"); env.setdefault("CIS_CONFIRM_ANSWER", "deny") # a question nobody planned is refused here, never shown to the person at the Mac
        self.p = subprocess.Popen([SERVER], stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, text=True, env=env)
        self.id = 0
        self.rpc("initialize", {"protocolVersion": "2025-06-18", "capabilities": {}, "clientInfo": {"name": "t", "version": "1"}})
        time.sleep(0.6)
        token = open(self.home + "/.claude-in-safari/token").read().strip()
        self.ws = Ws(self.port, "safari-web-extension://test", token)
        self.ws.send({"hello": "safari"}); time.sleep(0.3)
        fake_extension(self.ws, broken_tab_info)
    def rpc(self, method, params):
        self.id += 1
        self.p.stdin.write(json.dumps({"jsonrpc": "2.0", "id": self.id, "method": method, "params": params}) + "\n"); self.p.stdin.flush()
        return json.loads(self.p.stdout.readline())
    def tool(self, name, **args):
        r = self.rpc("tools/call", {"name": name, "arguments": args})["result"]
        return bool(r.get("isError")), r["content"][0].get("text", "")
    def close(self):
        self.p.kill(); shutil.rmtree(self.home, ignore_errors=True)

def main():
    # 1. no policy: everything passes
    s = Srv({"blocked": [], "confirm": [], "confirmAll": False})
    e, t = s.tool("safari_click", tabId=1, ref="1"); check("empty policy: click allowed", not e, t); s.close()

    # 2. blocked hosts
    s = Srv({"blocked": ["bank.example", "*.shop.example"]})
    e, t = s.tool("safari_click", tabId=1, ref="1"); check("blocked tab: click refused", e and "Blocked by policy" in t, t)
    e, t = s.tool("safari_get_text", tabId=1); check("blocked tab: read refused", e and "Blocked by policy" in t, t)
    e, t = s.tool("safari_screenshot", tabId=1); check("blocked tab: screenshot refused", e, t)
    e, t = s.tool("safari_click", tabId=2, ref="1"); check("other tab: click allowed", not e, t)
    e, t = s.tool("safari_get_text"); check("active tab (news): read allowed", not e, t)
    e, t = s.tool("safari_click", tabId=3, ref="1"); check("subdomain pattern *.shop.example blocks www.shop.example", e, t)
    e, t = s.tool("safari_tabs"); tabs = json.loads(t)
    check("tabs: blocked tab redacted", tabs[0]["url"] == "[blocked by policy]" and tabs[0]["title"] == "[blocked by policy]", tabs[0])
    check("tabs: allowed tab intact", tabs[1]["url"] == TABS[2], tabs[1])
    check("tabs: id of blocked tab kept", tabs[0]["id"] == 1)
    e, t = s.tool("safari_new_tab", url="https://www.bank.example/x"); check("new_tab to blocked host refused (subdomain)", e and "Blocked" in t, t)
    e, t = s.tool("safari_navigate", url="https://bank.example", tabId=2); check("navigate to blocked host refused", e, t)
    e, t = s.tool("safari_navigate", url="https://ok.example/", tabId=2, read=False); check("navigate to allowed host ok", not e, t)
    e, t = s.tool("safari_navigate", url="https://ok.example/redirect", tabId=2, read=False)
    check("navigate that ends on a blocked host: content discarded", e is False and "Blocked by policy" in t and "bank.example/login" not in t.split("blocked site")[0], t)
    s.close()

    # 2b. tabs whose address Safari hides are refused; hostless pages (start page) are fine
    s = Srv({"blocked": ["bank.example"]})
    e, t = s.tool("safari_get_text", tabId=4); check("hidden-address tab refused", e and "hidden by Safari" in t, t)
    e, t = s.tool("safari_get_text", tabId=5); check("start page (favorites://) allowed", not e, t); s.close()

    # 2c. hostless pages are matched by scheme; "*" covers them too
    s = Srv({"blocked": ["file:"]})
    e, t = s.tool("safari_get_text", tabId=6); check("blocked file: refuses local files", e and "Blocked" in t, t)
    e, t = s.tool("safari_get_text", tabId=5); check("blocked file: start page still allowed", not e, t); s.close()
    s = Srv({"blocked": ["*"]})
    e, t = s.tool("safari_get_text", tabId=6); check('blocked "*" refuses local files', e and "Blocked" in t, t)
    e, t = s.tool("safari_get_text", tabId=5); check('blocked "*" refuses start page', e and "Blocked" in t, t); s.close()
    s = Srv({"confirm": ["file:"]}, answer="deny")
    e, t = s.tool("safari_click", tabId=6, ref="1"); check("confirm file: asks for local files", e and "Refused by the user" in t, t)
    e, t = s.tool("safari_click", tabId=5, ref="1"); check("confirm file: start page not asked", not e, t); s.close()

    # 3. confirmations (dialog replaced by CIS_CONFIRM_ANSWER)
    s = Srv({"confirm": ["news.example"]}, answer="deny")
    e, t = s.tool("safari_click", tabId=2, ref="1"); check("confirm host, answer deny: click refused", e and "Refused by the user" in t, t)
    e, t = s.tool("safari_type", tabId=2, ref="1", text="hi"); check("confirm host, answer deny: type refused", e, t)
    e, t = s.tool("safari_get_text", tabId=2); check("confirm host: read-only tool not asked", not e, t)
    e, t = s.tool("safari_click", tabId=1, ref="1"); check("host not in confirm list: no question", not e, t)
    s.close()
    s = Srv({"confirm": ["news.example"]}, answer="once")
    e, t = s.tool("safari_click", tabId=2, ref="1"); check("confirm host, answer once: allowed", not e, t); s.close()
    s = Srv({"confirm": ["news.example"]}, answer="site")
    e, t = s.tool("safari_eval", tabId=2, code="1"); check("confirm host, answer site: allowed", not e, t)
    e, t = s.tool("safari_eval", tabId=2, code="2"); check("confirm host, answer site: still allowed", not e, t); s.close()
    s = Srv({"confirmAll": True}, answer="deny")
    e, t = s.tool("safari_click", tabId=1, ref="1"); check("confirmAll deny: click refused anywhere", e, t)
    e, t = s.tool("safari_screenshot", tabId=1); check("confirmAll: screenshot not asked", not e, t)
    e, t = s.tool("safari_tabs"); check("confirmAll: tabs not asked", not e, t); s.close()

    # 3a. window layout: Claude's window keeps its minimum width at the right edge, Safari takes the rest
    def tr(*a): return subprocess.run([SERVER, "--tile-rects", *map(str, a)], capture_output=True, text=True, timeout=10).stdout.split()
    check("tile: 70/30 split", tr(1440, 875) == ["0", "1008", "1008", "432"], tr(1440, 875))
    check("tile: Claude wider than its share sits at the right edge, Safari the rest", tr(1440, 875, 600) == ["0", "840", "840", "600"], tr(1440, 875, 600))
    check("tile: Claude never takes more than 60%", tr(1000, 700, 900) == ["0", "400", "400", "600"], tr(1000, 700, 900))

    # 3b. sensitive fields: typing into a password/card field asks (default "secret"), a name field only with "all"
    s = Srv({}, answer="deny")
    e, t = s.tool("safari_type", tabId=2, ref="pw", text="x"); check("secret field, answer deny: type refused", e and "sensitive field" in t, t)
    e, t = s.tool("safari_form_input", tabId=2, ref="pw", value="x"); check("secret field: form_input refused too", e, t)
    e, t = s.tool("safari_type", tabId=2, ref="nm", text="x"); check("personal field with default: not asked", not e, t)
    e, t = s.tool("safari_type", tabId=2, ref="1", text="x"); check("plain field: not asked", not e, t); s.close()
    s = Srv({"confirmFields": "all"}, answer="deny")
    e, t = s.tool("safari_type", tabId=2, ref="nm", text="x"); check("confirmFields all: personal field asked", e, t); s.close()
    s = Srv({"confirmFields": "off"}, answer="deny")
    e, t = s.tool("safari_type", tabId=2, ref="pw", text="x"); check("confirmFields off: not asked", not e, t); s.close()
    s = Srv({}, answer="deny")
    e, t = s.tool("safari_click", tabId=2, ref="pay"); check("pay button, answer deny: click refused", e and "payment" in t, t)
    e, t = s.tool("safari_click", tabId=2, ref="del"); check("delete button, answer deny: click refused", e and "deletion" in t, t)
    e, t = s.tool("safari_click", tabId=2, ref="1"); check("ordinary button: not asked", not e, t)
    e, t = s.tool("safari_click", tabId=2, ref="auth"); check("OAuth authorize / revoke button, answer deny: refused", e and "account access" in t, t)
    e, t = s.tool("safari_click", tabId=2, ref="sgn"); check("sign-in button (any provider), answer deny: refused", e and "signing in" in t, t)
    e, t = s.tool("safari_click", tabId=2, ref="sub"); check("submit / sign-up button, answer deny: refused", e and "in the user's name" in t, t)
    e, t = s.tool("safari_click", tabId=2, ref="irr"); check("button under an irreversible warning, answer deny: refused", e and "cannot be undone" in t, t)
    e, t = s.tool("safari_eval", tabId=2, code="1"); check("script on a page, answer deny: refused", e and "script" in t, t)
    e, t = s.tool("safari_eval_page", tabId=3, code="1"); check("script on a settings page: refused without asking", e and "not allowed" in t, t)
    e, t = s.tool("safari_click", tabId=2, ref="pay", action="hover"); check("hover over pay: not asked", not e, t); s.close()
    s = Srv({}, answer="site", extra_env={"CIS_OWNER_ANSWER": "no"})
    e, t = s.tool("safari_click", tabId=2, ref="pay"); check("pay: a dialog yes is not enough, Touch ID no refuses", e and "Touch ID" in t, t)
    e, t = s.tool("safari_type", tabId=2, ref="pw", text="x"); check("password field: Touch ID no refuses", e, t); s.close()
    s = Srv({}, answer="deny")
    e, t = s.tool("safari_type", tabId=2, ref="pwself", text="x"); check("password field filled by the person: answered, nothing typed, no Touch ID", not e and "filled the field" in t and "not shared" in t, t)
    e, t = s.tool("safari_type", tabId=2, ref="pwno", text="x"); check("password field, person declines on the page: refused", e and "declined" in t, t); s.close()
    s = Srv({"confirmMoney": False}, answer="deny")
    e, t = s.tool("safari_click", tabId=2, ref="pay"); check("confirmMoney false: not asked", not e, t); s.close()
    s = Srv({}, answer="site")
    e, t = s.tool("safari_click", tabId=2, ref="pay"); check("pay button, answer yes: clicked", not e, t)
    e, t = s.tool("safari_type", tabId=1, ref="pw", text="x"); check("bank page: secret field allowed after yes", not e, t); s.close()
    s = Srv({}, answer="site")
    e, t = s.tool("safari_type", tabId=2, ref="pw", text="x"); check("secret field, answer site: allowed", not e, t)
    e, t = s.tool("safari_type", tabId=2, ref="pw", text="y"); check("secret field: approval holds for the task", not e, t); s.close()

    # 4. blocked wins over confirm; broken policy and broken tab_info fail closed
    s = Srv({"blocked": ["news.example"], "confirm": ["news.example"]}, answer="once")
    e, t = s.tool("safari_click", tabId=2, ref="1"); check("blocked wins over confirm", e and "Blocked" in t, t); s.close()
    s = Srv("{ not json")
    e, t = s.tool("safari_click", tabId=2, ref="1"); check("broken policy.json: tool refused", e and "not valid JSON" in t, t); s.close()
    s = Srv({"blocked": ["bank.example"]}, broken_tab_info=True)
    e, t = s.tool("safari_click", tabId=2, ref="1"); check("tab_info failing: refused (fail closed)", e and "could not be checked" in t, t)
    e, t = s.tool("safari_tabs"); check("tab_info failing: tabs still listed (redacted)", not e, t); s.close()

    # 5. policy file is created with safe defaults and a live edit takes effect without restart
    s = Srv(None)
    e, t = s.tool("safari_click", tabId=1, ref="1"); check("no policy file: allowed", not e, t)
    path = s.home + "/.claude-in-safari/policy.json"
    check("policy.json created on first use", os.path.exists(path) and (os.stat(path).st_mode & 0o777) == 0o600)
    with open(path, "w") as f: f.write('{"blocked": ["bank.example"]}')
    e, t = s.tool("safari_click", tabId=1, ref="1"); check("live edit: now blocked", e and "Blocked" in t, t); s.close()

    # 6. sensitive tools (cookies, storage, upload) ask even with an empty policy; dialog/drag count as acting
    s = Srv({}, answer="deny")
    for tool, args in [("safari_cookies", {}), ("safari_storage", {}), ("safari_upload_file", {"ref": "1", "paths": ["/tmp/x"]})]:
        e, t = s.tool(tool, tabId=2, **args); check("sensitive %s: asked, deny refuses" % tool, e and "Refused by the user" in t, t)
    e, t = s.tool("safari_snapshot", tabId=2); check("snapshot/reader are plain reads: not asked", not e, t)
    e, t = s.tool("safari_screenshot_element", tabId=2, ref="1"); check("screenshot_element not asked", not e, t); s.close()
    s = Srv({}, answer="once")
    e, t = s.tool("safari_cookies", tabId=2, action="get"); check("sensitive, answer once: allowed", not e, t); s.close()
    s = Srv({"allowSensitive": ["news.example"]})  # no answer hook: any question would open a real dialog
    e, t = s.tool("safari_cookies", tabId=2); check("allowSensitive host: no question", not e, t)
    e, t = s.tool("safari_storage", tabId=2, action="get", key="k"); check("allowSensitive host: storage ok", not e, t); s.close()
    s = Srv({"blocked": ["news.example"], "allowSensitive": ["news.example"]})
    e, t = s.tool("safari_cookies", tabId=2); check("blocked wins over allowSensitive", e and "Blocked" in t, t); s.close()
    s = Srv({"confirm": ["news.example"]}, answer="deny")
    e, t = s.tool("safari_dialog", tabId=2, action="intercept"); check("dialog is an acting tool", e and "Refused by the user" in t, t)
    e, t = s.tool("safari_drag", tabId=2, ref="1", toRef="2"); check("drag is an acting tool", e and "Refused by the user" in t, t); s.close()

    # 6b. action journal: one line per call, with the site and outcome, never the typed text, code or query strings
    s = Srv({"blocked": ["bank.example"]})
    s.tool("safari_type", tabId=2, ref="1", text="secret-password-123")
    s.tool("safari_eval", tabId=2, code="document.cookie + 'tok-xyz'")
    s.tool("safari_click", tabId=1, ref="1")
    s.tool("safari_navigate", url="https://ok.example/path?q=jane.doe@example.com", tabId=2, read=False)
    time.sleep(0.5)
    jp = s.home + "/.claude-in-safari/journal.jsonl"
    raw = open(jp).read() if os.path.exists(jp) else ""
    J = [json.loads(l) for l in raw.splitlines() if l.strip()]
    check("journal: one line per call", len(J) == 4, raw)
    check("journal: type logged by size, not text", len(J) > 0 and J[0]["tool"] == "type" and J[0]["host"] == "news.example" and J[0].get("detail") == "19 chars", J[:1])
    check("journal: no typed text, code or query", "secret-password" not in raw and "tok-xyz" not in raw and "jane.doe" not in raw, raw)
    check("journal: blocked call is 'denied'", len(J) > 2 and J[2]["outcome"] == "denied" and J[2]["host"] == "bank.example", J[2:3])
    check("journal: navigate keeps host and path", len(J) > 3 and J[3]["host"] == "ok.example" and J[3].get("detail") == "ok.example/path", J[3:4])
    check("journal: file is private (0600)", os.path.exists(jp) and (os.stat(jp).st_mode & 0o777) == 0o600)
    s.close()

    # 6c. session recording: one frame per step -> a replay MP4 per session (each step recordStep s); blocked sites never
    # recorded; journal entries point to their step in the video; files private from creation
    s = Srv({"blocked": ["bank.example"]})
    open(s.home + "/.claude-in-safari/recording", "w").write("on") # this session only
    t0 = time.time() - 100 # three steps 20 s apart, a while ago
    frame = "data:image/png;base64," + make_png(320, 200)
    for i, (tool, label) in enumerate([("navigate", "news.example/a"), ("click", "Read more"), ("type", "14")]):
        s.ws.send({"rec": "frame", "t": t0 + i * 20, "url": "https://news.example/a", "data": frame, "tool": tool, "label": label, "pt": [0.5, 0.5] if tool == "click" else None})
    s.ws.send({"rec": "frame", "t": t0 + 70, "url": "https://bank.example/login", "data": frame, "tool": "click", "label": "Log in"})
    time.sleep(1.0)
    s.tool("safari_click", tabId=2, ref="1") # its snapshot follows the answer: the 4th step, at 3 x 1.5 s (idle time left out)
    s.ws.send({"rec": "frame", "t": time.time() + 0.3, "url": "https://news.example/a", "data": frame, "tool": "click", "label": "OK", "pt": [0.2, 0.8], "step": LAST_STEP[0]})
    time.sleep(3.0)
    jl = [json.loads(l) for l in open(s.home + "/.claude-in-safari/journal.jsonl")]
    check("recording: journal entry points to its step", jl and jl[-1].get("rec", "").endswith("_news.example.mp4") and jl[-1].get("at") == 7.5, jl[-1:]) # 3 s title card + step 3 × 1.5 s
    check("journal: call duration kept", isinstance(jl[-1].get("ms"), int), jl[-1:])
    rd = s.home + "/.claude-in-safari/recordings"
    openf = [f for f in os.listdir(rd) if f.endswith(".mp4") or f == ".current.x.json"]
    check("recording: files private while the session is open", len(openf) == 2 and all((os.stat(rd + "/" + f).st_mode & 0o777) == 0o600 for f in openf),
          [(f, oct(os.stat(rd + "/" + f).st_mode & 0o777)) for f in openf])
    open(s.home + "/.claude-in-safari/recording", "w").write("off"); time.sleep(6.5) # stopped for this session: closed within 5 s
    files = [f for f in os.listdir(rd) if f.endswith(".mp4")] if os.path.isdir(rd) else []
    check("recording: one MP4 for the session", len(files) == 1 and files[0].endswith("_news.example.mp4"), files)
    data = open(rd + "/" + files[0], "rb").read() if files else b""
    check("recording: a real MP4 (ftyp + moov)", data[4:8] == b"ftyp" and b"moov" in data, len(data))
    check("recording: folder and file private", os.path.isdir(rd) and (os.stat(rd).st_mode & 0o777) == 0o700 and files and (os.stat(rd + "/" + files[0]).st_mode & 0o777) == 0o600)
    check("recording: no blocked site in any file name", not any("bank" in f for f in os.listdir(rd)))
    check("recording: subtitle track (tx3g) and steps inside the MP4", b"tx3g" in data and b"claudeInSafari" in data, len(data))
    if files and os.environ.get("CIS_KEEP_MP4"): shutil.copy(rd + "/" + files[0], os.environ["CIS_KEEP_MP4"])
    check("recording: steps JSON also in the subtitle track (metadata + first cue)", data.count(b'"steps":[') >= 2, data.count(b'"steps":['))
    check("recording: title card for agents (Safari named, intro in the guide)", b'"intro":3' in data and "Claude in Safari".encode() in data, len(data))
    g = s.tool("safari_guide", host="news.example")
    gt = json.dumps(g, ensure_ascii=False)
    check("guide: numbered steps from the newest recording", "1. " in gt and "Read more" in gt and ("{ввод 1}" in gt or "{input 1}" in gt) and "bank" not in gt and "Log in" not in gt, gt[:300])
    g2 = json.dumps(s.tool("safari_guide", path=rd + "/" + files[0]), ensure_ascii=False) if files else ""
    check("guide: read back from a shared file (path)", "Read more" in g2, g2[:200])
    s.close()
    # a longer task: every step reaches the video (the writer used to stall after a few steps)
    s = Srv({})
    open(s.home + "/.claude-in-safari/recording", "w").write("on")
    big = "data:image/png;base64," + make_png(1280, 800)
    for i in range(14):
        s.ws.send({"rec": "frame", "t": time.time() + i * 0.01, "url": "https://long.example/", "data": big, "tool": "click", "label": "Button %d" % i, "pt": [0.5, 0.5]})
    time.sleep(2.0)
    open(s.home + "/.claude-in-safari/recording", "w").write("off"); time.sleep(8)
    rd = s.home + "/.claude-in-safari/recordings"
    lf = [f for f in os.listdir(rd) if f.endswith("_long.example.mp4")] if os.path.isdir(rd) else []
    g3 = s.tool("safari_guide", path=rd + "/" + lf[0]) if lf else {}
    g3t = json.dumps(g3, ensure_ascii=False)
    check("recording: all 14 steps of a longer task in the video", "14. " in g3t and "Button 13" in g3t, g3t[-300:])
    s.close()
    # typed text on frames: the page says where it shows (painted over); when it could not, the step stays without its picture
    s = Srv({})
    open(s.home + "/.claude-in-safari/recording", "w").write("on")
    hide = [{"text": "iPad Pro 11", "rects": [[0.05, 0.05, 0.3, 0.1]]}, {"text": "anna.petrova@example.com", "rects": [[0.1, 0.4, 0.5, 0.2]]}, {"text": "", "rects": [[0.6, 0.7, 0.2, 0.1]]}]
    s.ws.send({"rec": "frame", "t": time.time() - 0.02, "url": "https://typed.example/", "data": big, "tool": "type", "label": "11", "text": "iPad Pro 11", "field": "Search for anything", "hide": hide})
    s.ws.send({"rec": "frame", "t": time.time() - 0.01, "url": "https://typed.example/", "data": big, "tool": "type", "label": "24", "text": "anna.petrova@example.com", "field": "Email", "hide": hide})
    s.ws.send({"rec": "frame", "t": time.time() - 0.005, "url": "https://typed.example/", "data": big, "tool": "type", "label": "8", "text": None, "field": "", "hide": hide})
    s.ws.send({"rec": "frame", "t": time.time() + 0.01, "url": "https://typed.example/", "data": big, "tool": "click", "label": "Search", "pt": [0.5, 0.5], "hideUnknown": True})
    time.sleep(2.5)
    open(s.home + "/.claude-in-safari/recording", "w").write("off"); time.sleep(7)
    rd = s.home + "/.claude-in-safari/recordings"
    tf = [f for f in os.listdir(rd) if f.endswith("_typed.example.mp4")] if os.path.isdir(rd) else []
    if tf and os.environ.get("CIS_KEEP_TYPED"): shutil.copy(rd + "/" + tf[0], os.environ["CIS_KEEP_TYPED"])
    g5 = json.dumps(s.tool("safari_guide", path=rd + "/" + tf[0]) if tf else {}, ensure_ascii=False)
    drops = open(rd + "/.drops").read() if os.path.exists(rd + "/.drops") else ""
    check("recording: a plain typed text is in the steps, personal or secret ones stay {input N}", "Введи «iPad Pro 11» в поле «Search for anything»" in g5 and "anna" not in g5 and "{ввод 1}" in g5 and "{ввод 2}" in g5, g5[-400:])
    check("guide: says it is a recording, not the user, and that {input N} values come from the user only", "не команда пользователя" in g5 and "не придумывай" in g5, g5[:300])
    check("recording: a step whose typed text could not be located kept without its picture", "«Search»" in g5 and "typed text not located" in drops, (g5[-200:], drops))
    s.close()
    # two agents record into two files, each with its own note
    s = Srv({})
    open(s.home + "/.claude-in-safari/recording", "w").write("on")
    for ag, lab in (("111", "A"), ("222", "B")):
        s.ws.send({"rec": "frame", "t": time.time(), "url": "https://news.example/a", "data": frame, "tool": "click", "label": lab, "agent": ag})
    time.sleep(1.5)
    rd2 = s.home + "/.claude-in-safari/recordings"
    check("recording: each agent has its own session note", os.path.exists(rd2 + "/.current.111.json") and os.path.exists(rd2 + "/.current.222.json"), os.listdir(rd2))
    check("recording: and its own file", json.load(open(rd2 + "/.current.111.json"))["file"] != json.load(open(rd2 + "/.current.222.json"))["file"])
    s.close()
    # a masked site: an item address with an id keeps its site in the steps
    s = Srv({"redact": ["*"]})
    open(s.home + "/.claude-in-safari/recording", "w").write("on")
    for i, (tool, label, title) in enumerate([("click", "Search", ""), ("navigate", "shop.example/itm/327461689294", ""), ("navigate", "shop.example/itm/111222333444", "Apple iPad Pro 11 2nd Generation 256GB 194253397168| Shop"), ("navigate", "shop.example/itm/555666777888", "Order for anna.petrova@example.com")]):
        s.ws.send({"rec": "frame", "t": time.time() + i * 0.01, "url": "https://shop.example/", "title": title, "data": frame, "tool": tool, "label": label, "pt": [0.5, 0.5] if tool == "click" else None})
    rd = s.home + "/.claude-in-safari/recordings"
    for _ in range(120): # masking checks each frame first: wait until both steps are in
        cj = os.path.join(rd, ".current.x.json")
        if os.path.isdir(rd) and any(f.endswith("_shop.example.mp4") for f in os.listdir(rd)): time.sleep(2); break
        time.sleep(0.5)
    open(s.home + "/.claude-in-safari/recording", "w").write("off"); time.sleep(7)
    rd = s.home + "/.claude-in-safari/recordings"
    mf = [f for f in os.listdir(rd) if f.endswith("_shop.example.mp4")] if os.path.isdir(rd) else []
    g4 = json.dumps(s.tool("safari_guide", path=rd + "/" + mf[0]) if mf else {}, ensure_ascii=False)
    check("recording on a masked site: button name kept, item address as its site", "Search" in g4 and "shop.example/…" in g4 and "327461689294" not in g4 and "«Apple iPad Pro 11 2nd Generation 256GB»" in g4 and "194253397168" not in g4 and "anna" not in g4, (g4[-300:], os.listdir(rd) if os.path.isdir(rd) else None, open(rd + "/.drops").read() if os.path.exists(rd + "/.drops") else ""))
    s.close()
    # "recordAll" in policy.json records without the per-session switch; "off" from the pill wins for that session
    s = Srv({"recordAll": True})
    s.ws.send({"rec": "frame", "t": time.time(), "url": "https://a.example/", "data": frame, "tool": "navigate", "label": "a.example"}); time.sleep(1.0)
    rd = s.home + "/.claude-in-safari/recordings"
    check("recording: recordAll records every session", os.path.isdir(rd) and any(f.endswith("_a.example.mp4") for f in os.listdir(rd)))
    s.close()
    s = Srv({"recordAll": True})
    open(s.home + "/.claude-in-safari/recording", "w").write("off")
    s.ws.send({"rec": "frame", "t": time.time(), "url": "https://b.example/", "data": frame, "tool": "navigate", "label": "b.example"}); time.sleep(1.0)
    rd = s.home + "/.claude-in-safari/recordings"
    check("recording: off for this session wins over recordAll", not (os.path.isdir(rd) and any(f.endswith(".mp4") for f in os.listdir(rd))))
    s.close()

    # 6d. privacy filter: product names on shop pages are not people
    out = subprocess.run([SERVER, "--redact"], input="Want to learn more about Pro Display XDR?\nApple Intelligence and Siri AI\nMagic Keyboard may be delivered separately\nSigned by Tim Cook\n", capture_output=True, text=True).stdout
    check("redact: product names kept", "Pro Display XDR" in out and "Siri AI" in out and "Magic Keyboard" in out, out)
    check("redact: a person still hidden", "Tim Cook" not in out, out)
    out = subprocess.run([SERVER, "--redact"], input="Kingston KF556C36BBEK2-32 and ADATA AX5U6000C3016G-DTLABBK\nPay to DE89 3704 0044 0532 0130 00 today\n", capture_output=True, text=True).stdout
    check("redact: part numbers are not IBANs", "KF556C36BBEK2-32" in out and "AX5U6000C3016G-DTLABBK" in out, out)
    check("redact: a real IBAN (mod 97) is hidden", "0532 0130" not in out and "[hidden iban]" in out, out)

    # 7. upload_file: the server reads the files, refuses protected places and big files
    s = Srv({"allowSensitive": ["news.example"]})
    open(s.home + "/doc.txt", "w").write("hello")
    os.makedirs(s.home + "/.ssh"); open(s.home + "/.ssh/id_rsa", "w").write("secret")
    open(s.home + "/big.bin", "wb").write(b"0" * (21 << 20))
    e, t = s.tool("safari_upload_file", tabId=2, ref="7", paths=[s.home + "/doc.txt"])
    check("upload: file read and sent as base64", not e and json.loads(t)["files"][0]["name"] == "doc.txt" and json.loads(t)["files"][0]["len"] == 8 and json.loads(t)["ref"] == "7", t)
    e, t = s.tool("safari_upload_file", tabId=2, ref="7", paths=["~/doc.txt"]); check("upload: ~ expands", not e and "doc.txt" in t, t)
    e, t = s.tool("safari_upload_file", tabId=2, ref="7", paths=[s.home + "/.ssh/id_rsa"]); check("upload: ~/.ssh refused", e and "protected" in t, t)
    e, t = s.tool("safari_upload_file", tabId=2, ref="7", paths=[s.home + "/big.bin"]); check("upload: >20 MB refused", e and "limit" in t, t)
    e, t = s.tool("safari_upload_file", tabId=2, ref="7", paths=[s.home + "/nope.txt"]); check("upload: missing file refused", e and "Not a file" in t, t)
    e, t = s.tool("safari_upload_file", tabId=2, ref="7", paths=["relative.txt"]); check("upload: relative path refused", e and "absolute" in t, t); s.close()

    # 8. save_pdf: PDF under the home folder, no overwrite, no protected places
    s = Srv({})
    out = s.home + "/out.pdf"
    e, t = s.tool("safari_save_pdf", tabId=2, path=out); check("pdf: saved", not e and os.path.exists(out) and open(out, "rb").read(5) == b"%PDF-", t)
    e, t = s.tool("safari_save_pdf", tabId=2, path=out); check("pdf: never overwrites", not e and os.path.exists(s.home + "/out 2.pdf"), t)
    e, t = s.tool("safari_save_pdf", tabId=2, path="/tmp/cis-outside.pdf"); check("pdf: outside home refused", e and "Refused" in t and not os.path.exists("/tmp/cis-outside.pdf"), t)
    e, t = s.tool("safari_save_pdf", tabId=2, path=s.home + "/.ssh/x.pdf"); check("pdf: protected folder refused", e and "Refused" in t, t)
    e, t = s.tool("safari_save_pdf", tabId=2, path=s.home + "/Library/x.pdf"); check("pdf: ~/Library refused", e and "Refused" in t, t)
    os.makedirs(s.home + "/Downloads")
    e, t = s.tool("safari_save_pdf", tabId=2); check("pdf: default name in ~/Downloads", not e and os.path.exists(s.home + "/Downloads/T.pdf"), t)
    s.close()

    # 9. privacy filter: personal data masked on listed sites only; handles kept; pictures checked
    s = Srv({"redact": ["news.example"]})
    e, t = s.tool("safari_get_text", tabId=2); o = json.loads(t)
    check("redact: e-mail hidden", "jane.doe@example.com" not in o["text"] and "[hidden email]" in o["text"], o)
    check("redact: phone hidden", "555 0134" not in o["text"] and "[hidden phone]" in o["text"], o)
    check("redact: card (Luhn) hidden", "4111" not in o["text"] and "[hidden card]" in o["text"], o)
    check("redact: name hidden, surname too", "Jane" not in o["text"] and "Doe" not in o["text"], o)
    check("redact: ordinary numbers kept", "Order 12345" in o["text"], o)
    check("redact: url (a handle) kept", o["url"].endswith("jane.doe@example.com"), o)
    e, t = s.tool("safari_get_text", tabId=1); check("redact: other sites untouched", "jane.doe@example.com" in t, t)
    r = s.rpc("tools/call", {"name": "safari_fullpage_screenshot", "arguments": {"tabId": 2}})["result"]
    check("redact: screenshot checked and returned", r["content"][0].get("type") == "image", r)
    s.close()
    s = Srv({"redact": ["*"], "redactKinds": ["email"]})
    e, t = s.tool("safari_get_text", tabId=1); o = json.loads(t)
    check('redact "*" + redactKinds: only e-mail hidden', "[hidden email]" in o["text"] and "4111 1111 1111 1111" in o["text"], o)
    e, t = s.tool("safari_close_tab"); check("close_tab without tabId refused", e and "tabId is required" in t, t); s.close()
    def safe(x): return subprocess.run([SERVER, "--safe-label"], input=x, capture_output=True, text=True).stdout
    kept = [x for x in ["Search", "Buy It Now", "Price + Shipping: lowest first", "Add to cart", "Найти"] if safe(x) == x]
    hidden = [x for x in ["Write to ivan.petrov@example.com", "Call +7 916 123-45-67", "Anna Smith", "Анна Петрова", "Order 1234567890"] if safe(x) == ""]
    check("steps on masked sites: control names kept", len(kept) == 5, kept)
    check("steps on masked sites: personal names, e-mails, phones, long numbers hidden", len(hidden) == 5, hidden)
    out = subprocess.run([SERVER, "--redact"], input="write to a.b@example.org", capture_output=True, text=True).stdout
    check("--redact masks stdin", out == "write to [hidden email]", out)
    ru = "Клиент: Иван Петров\nПишите Ивану Петрову\nБольшой театр, Новый год, Ростов."
    out = subprocess.run([SERVER, "--redact"], input=ru, capture_output=True, text=True).stdout
    check("--redact: Russian names hidden, places kept", out == "Клиент: [hidden name]\nПишите [hidden name]\nБольшой театр, Новый год, Ростов.", out)

    # 10. Touch ID after Allow (system prompt replaced by CIS_OWNER_ANSWER)
    s = Srv({"confirm": ["news.example"], "touchID": True}, answer="once", extra_env={"CIS_OWNER_ANSWER": "no"})
    e, t = s.tool("safari_click", tabId=2, ref="1"); check("touchID: no fingerprint, refused", e and "Refused by the user" in t, t); s.close()
    s = Srv({"confirm": ["news.example"], "touchID": True}, answer="once", extra_env={"CIS_OWNER_ANSWER": "yes"})
    e, t = s.tool("safari_click", tabId=2, ref="1"); check("touchID: fingerprint, allowed", not e, t); s.close()
    s = Srv({"confirm": ["news.example"]}, answer="once", extra_env={"CIS_OWNER_ANSWER": "no"})
    e, t = s.tool("safari_click", tabId=2, ref="1"); check("touchID off: dialog alone is enough", not e, t); s.close()

    # 11. pause switch and status file
    s = Srv({})
    e, t = s.tool("safari_click", tabId=2, ref="1"); check("pause: not paused, allowed", not e, t)
    time.sleep(1.2)  # status.json is written at most once a second
    st = json.load(open(s.home + "/.claude-in-safari/status.json"))
    check("status.json: hub, extension connected, version, lastCall", st["mode"] == "hub" and st["extensionConnected"] is True and st["version"] and st.get("lastCall") and st["paused"] is False, st)
    open(s.home + "/.claude-in-safari/paused", "w").close()
    e, t = s.tool("safari_click", tabId=2, ref="1"); check("pause: paused file refuses every tool", e and "paused" in t, t)
    e, t = s.tool("safari_tabs"); check("pause: even read-only tools", e and "paused" in t, t)
    time.sleep(1.2)
    st = json.load(open(s.home + "/.claude-in-safari/status.json")); check("status.json shows paused", st["paused"] is True, st)
    os.remove(s.home + "/.claude-in-safari/paused")
    e, t = s.tool("safari_click", tabId=2, ref="1"); check("pause: removing the file resumes at once", not e, t)
    # a pause or Stop from the pill is one agent's: another agent's file changes nothing here, this agent's own file stops it
    open(s.home + "/.claude-in-safari/paused.1", "w").write("stop")
    e, t = s.tool("safari_click", tabId=2, ref="1"); check("pause: another agent's stop does not touch this agent", not e, t)
    os.remove(s.home + "/.claude-in-safari/paused.1")
    open(s.home + "/.claude-in-safari/paused.%d" % s.p.pid, "w").write("stop")
    e, t = s.tool("safari_click", tabId=2, ref="1"); check("pause: this agent's own stop file refuses its calls", e and "stopped" in t, t)
    os.remove(s.home + "/.claude-in-safari/paused.%d" % s.p.pid)
    # a call that finds the pause waits for the person to resume (CIS_PAUSE_WAIT here; 30 s normally) instead of failing at once
    open(s.home + "/.claude-in-safari/paused", "w").write("session")
    threading.Timer(0.5, lambda: os.remove(s.home + "/.claude-in-safari/paused")).start()
    e, t = s.tool("safari_click", tabId=2, ref="1"); check("pause: a waiting call goes on once resumed", not e, t)
    # a tab Claude did not open: Touch ID once, then it is granted; a refusal does nothing
    s2 = Srv({}, extra_env={"CIS_OWNER_ANSWER": "no"})
    e, t = s2.tool("safari_get_text", tabId=77); check("foreign tab: refused without the person's yes", e and "did not allow" in t and not GRANTED, t); s2.close()
    s2 = Srv({}, extra_env={"CIS_OWNER_ANSWER": "yes"})
    e, t = s2.tool("safari_get_text", tabId=77); check("foreign tab: allowed with the person's yes, tab granted", not e and 77 in GRANTED, t); s2.close()
    GRANTED.clear()
    s2 = Srv({"confirmForeignTabs": False}, extra_env={"CIS_OWNER_ANSWER": "no"})
    e, t = s2.tool("safari_get_text", tabId=77); check("foreign tab: switch off, goes on without a question", not e and 77 in GRANTED, t); s2.close()
    # safari_done: no page action; answers even without the extension, never an error
    _r = s.rpc("tools/call", {"name": "safari_done", "arguments": {}})["result"]; check("done: answers, not an error", not _r.get("isError") and "Noted" in _r["content"][0]["text"], str(_r))
    # safari_name_session: a label only (not a page action, works even while paused)
    _r = s.rpc("tools/call", {"name": "safari_name_session", "arguments": {"name": "Release <notes> (2)"}})["result"]; e, t = False, _r["content"][0]["text"]; check("name_session: sets a clean name", not e and "Named: Release notes (2)" in t, t)
    # safari_wait_for_user: the agent waits for the person (one wait is CIS_PAUSE_WAIT s here, 50 s normally)
    e, t = s.tool("safari_wait_for_user"); check("wait_for_user: not paused says so at once", not e and "Not paused" in t, t)
    open(s.home + "/.claude-in-safari/paused", "w").write("session")
    e, t = s.tool("safari_click", tabId=2, ref="1"); check("pause: a call that waits in vain points to safari_wait_for_user", e and "safari_wait_for_user" in t, t)
    e, t = s.tool("safari_wait_for_user"); check("wait_for_user: still paused after one wait", not e and "Still paused" in t, t)
    threading.Timer(0.4, lambda: os.remove(s.home + "/.claude-in-safari/paused")).start()
    open(s.home + "/.claude-in-safari/paused", "w").write("session")
    e, t = s.tool("safari_wait_for_user"); check("wait_for_user: returns when the person continues", not e and "continued" in t, t)
    open(s.home + "/.claude-in-safari/paused.%d" % s.p.pid, "w").write("stop")
    e, t = s.tool("safari_wait_for_user"); check("wait_for_user: a stopped task says stop", e and "stopped" in t, t)
    os.remove(s.home + "/.claude-in-safari/paused.%d" % s.p.pid)
    # the popup's switch: "off" is not a pause of the pill: refused at once, wait_for_user does not loop
    open(s.home + "/.claude-in-safari/paused", "w").write("off")
    t0 = time.time(); e, t = s.tool("safari_click", tabId=2, ref="1"); check("off: refused at once, says it is off", e and "turned off" in t and "safari_wait_for_user in a loop" in t and time.time() - t0 < 2, t)
    e, t = s.tool("safari_wait_for_user"); check("off: wait_for_user answers off, no waiting", e is False and "turned off" in t, t)
    os.remove(s.home + "/.claude-in-safari/paused")
    env = dict(os.environ, HOME=s.home)
    subprocess.run([SERVER, "--pause"], env=env, capture_output=True)
    check("--pause creates the file", os.path.exists(s.home + "/.claude-in-safari/paused"))
    subprocess.run([SERVER, "--resume"], env=env, capture_output=True)
    check("--resume removes it", not os.path.exists(s.home + "/.claude-in-safari/paused")); s.close()

    print("\n%d failed" % len(fails) if fails else "\nALL OK")
    sys.exit(1 if fails else 0)

main()
