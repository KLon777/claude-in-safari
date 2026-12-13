// Claude for Safari — background page. Connects to the local MCP server over WebSocket
// and executes commands against Safari tabs.
const api = typeof browser !== "undefined" ? browser : chrome;
const PORT = 18765;
let ws;
// Toolbar popup -> server (status, pause, per-site rule). Answers come back as {uiReply:id}.
const uiPending = new Map();
let uiSeq = 0;
function ui(msg) {
  return new Promise((resolve) => {
    if (!ws || ws.readyState !== 1) return resolve({ offline: true });
    const id = ++uiSeq;
    uiPending.set(id, resolve);
    ws.send(JSON.stringify(Object.assign({ id }, msg)));
    setTimeout(() => { if (uiPending.delete(id)) resolve({ offline: true }); }, 65000); // a Touch ID prompt on the server gives up after 60 s
  });
}

function connect() {
  try {
    ws = new WebSocket("ws://127.0.0.1:" + PORT);
  } catch (e) {
    return setTimeout(connect, 3000);
  }
  ws.onopen = () => ws.send(JSON.stringify({ hello: "safari", version: api.runtime.getManifest().version }));
  ws.onmessage = async (e) => {
    let m;
    try { m = JSON.parse(e.data); } catch { return; }
    if (m.ping) return;
    if (m.recState !== undefined) { // session recording switch (server); the pill's red dot follows it
      recording = !!m.recState;
      if (markTab) api.tabs.sendMessage(markTab, { method: "agent_mark", params: { refresh: true } }, { frameId: 0 }).catch(() => {});
      return;
    }
    if (m.uiReply !== undefined) { const r = uiPending.get(m.uiReply); if (r) { uiPending.delete(m.uiReply); r(m.result); } return; }
    let out;
    try {
      out = { id: m.id, result: await handle(m.method, m.params || {}) };
    } catch (err) {
      out = { id: m.id, error: String((err && err.message) || err) };
    }
    ws.send(JSON.stringify(out));
  };
  ws.onclose = () => setTimeout(connect, 1000);
  ws.onerror = () => { try { ws.close(); } catch {} };
}
connect();
setInterval(() => { if (ws && ws.readyState === 1) ws.send(JSON.stringify({ ping: 1 })); }, 20000);

async function activeTab() {
  const [t] = await api.tabs.query({ active: true, currentWindow: true });
  if (t) return t;
  const [any] = await api.tabs.query({ active: true });
  if (!any) throw new Error("No active tab");
  return any;
}
async function resolveTab(p) {
  return p.tabId ? api.tabs.get(p.tabId) : activeTab();
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const brief = (t) => ({ id: t.id, windowId: t.windowId, active: t.active, title: t.title, url: t.url });
// A tab Claude did not open: title and site only (a path or query can carry a token); the person allows it before Claude reads or works in it.
const hostOf = (u) => { try { return new URL(u).hostname; } catch { return ""; } };
const briefForeign = (t) => ({ id: t.id, windowId: t.windowId, active: t.active, title: t.title, host: hostOf(t.url), foreign: true });

function waitComplete(tabId, timeout = 30000) {
  return new Promise((resolve) => {
    const done = () => { api.tabs.onUpdated.removeListener(fn); clearTimeout(timer); resolve(); };
    const fn = (id, info) => { if (id === tabId && info.status === "complete") done(); };
    const timer = setTimeout(done, timeout);
    api.tabs.onUpdated.addListener(fn);
  });
}

// Child frames report themselves (content.js frame_hello); safari_frames lists them, requests with params.frame go to that frame only.
const frames = new Map();
api.runtime.onMessage.addListener((m, sender) => {
  if (m && m.ui && !sender.tab) return ui(m); // from the popup (extension page), never from a web page
  // From the in-page pill (content.js, top frame only). Claude's safari_eval also runs in the content-script world and could
  // send this, so it is flagged strict: the server then asks for Touch ID before loosening anything, whatever the policy says.
  if (m && m.ui && m.pill && sender.tab && sender.frameId === 0) {
    let host = "";
    try { host = new URL(sender.tab.url).hostname.toLowerCase(); } catch {}
    return ui({ ui: String(m.ui), agent: tabAgent.get(sender.tab.id), rule: m.rule, key: m.key, on: m.on, site: m.site, limit: m.limit, file: m.file, scope: m.scope, host, strict: true });
  }
  if (m && m.cmd === "field" && sender.tab && sender.frameId === 0) { // the field Claude types into: secret or not, its name
    fieldInfo.set(sender.tab.id, { secret: !!m.secret, name: String(m.name || "").slice(0, 60), t: Date.now() });
    return;
  }
  if (m && m.cmd === "step" && sender.tab && sender.frameId === 0) { // what a click hit, for the recording's caption and ring
    stepInfo.set(sender.tab.id, { label: String(m.label || "").slice(0, 60), pt: Array.isArray(m.pt) ? m.pt.slice(0, 2).map(Number) : null, t: Date.now() });
    return;
  }
  if (m && m.cmd === "frame_hello" && sender.tab) {
    if (!frames.has(sender.tab.id)) frames.set(sender.tab.id, new Map());
    frames.get(sender.tab.id).set(sender.frameId, m.url);
  }
});
api.tabs.onUpdated.addListener((id, info) => { if (info.status === "loading" && info.url) frames.delete(id); });
api.tabs.onRemoved.addListener((id) => {
  frames.delete(id);
  // The working tab is gone: Claude does not move on to another tab by itself. Until the next task (or a tab it opens
  // itself), calls on any other tab are refused; the pill simply goes away.
  if (id === markTab) markTab = null;
  for (const a of agents.values()) if (a.work === id) a.lost = true; // that agent's working tab is gone
  tabAgent.delete(id);
});

// Vision drops text on very large screenshots (seen at 2636 px wide), so OCR gets the capture scaled down to a known-good width.
// Boxes are normalised, so the scale does not affect the returned coordinates.
async function shrinkForOcr(dataUrl, maxW) {
  const img = new Image();
  await new Promise((res, rej) => { img.onload = res; img.onerror = () => rej(new Error("cannot decode the screenshot")); img.src = dataUrl; });
  if (img.width <= maxW) return dataUrl.split(",")[1];
  const c = document.createElement("canvas");
  c.width = maxW; c.height = Math.round(img.height * maxW / img.width);
  c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
  return c.toDataURL("image/jpeg", 0.92).split(",")[1];
}

async function toContent(tabId, msg) {
  const frameId = msg.params && msg.params.frame > 0 ? msg.params.frame : undefined;
  const opts = frameId === undefined ? undefined : { frameId };
  if (frameId !== undefined) msg = { ...msg, params: { ...msg.params, __frame: true } };
  // A page that never answers (busy, or a site that blocks the extension) used to hold the call until the server's 45 s timeout.
  const limit = (msg.method === "wait" || msg.method === "eval_page" ? Math.min(Math.max((msg.params && msg.params.timeout) || 0, 10000), 30000) : 15000) + 5000;
  const NOANSWER = "The page did not answer in " + limit / 1000 + " s: it is busy or the site blocks the extension (page protection). The action may or may not have happened. Take a safari_screenshot to check; a real click is possible with safari_screen_point.";
  const send = () => { let t; return Promise.race([api.tabs.sendMessage(tabId, msg, opts), new Promise((_, rej) => { t = setTimeout(() => rej(new Error(NOANSWER)), limit); })]).finally(() => clearTimeout(t)); };
  let r;
  // A click, key or field change that makes the page go to another address: the old page may never answer (Safari drops the
  // reply as it unloads), which used to end in "Timed out: click" after 45 s. The navigation itself is the answer then.
  if (["click", "key", "type", "form_input"].includes(msg.method) && frameId === undefined) {
    let stop = () => {};
    const nav = new Promise((res) => {
      const l = (id, info) => { if (id === tabId && (info.status === "loading" || info.url)) { stop(); setTimeout(() => res({ __nav: true }), 1500); } };
      const quiet = setTimeout(() => { stop(); res({ __nav: true, quiet: true }); }, 15000); // a page busy unloading (an earlier click's navigation)
      stop = () => { api.tabs.onUpdated.removeListener(l); clearTimeout(quiet); };
      api.tabs.onUpdated.addListener(l);
    });
    try { r = await Promise.race([send(), nav]); } catch (e) { if (e && e.message === NOANSWER) throw e; r = undefined; } finally { stop(); }
    if (r && r.__nav) {
      const t = await api.tabs.get(tabId).catch(() => null);
      if (r.quiet) throw new Error(msg.method + " sent, but the page did not answer in 15 s (it is busy, changing, or the site blocks the extension): now at " + (t && t.url ? t.url : "?") + ". Check with safari_screenshot before the next step.");
      return msg.method + " done; the page is loading " + (t && t.url ? t.url : "a new address") + " (read it again before the next step)";
    }
  } else {
    try { r = await send(); } catch (e) { if (e && e.message === NOANSWER) throw e; r = undefined; }
  }
  let lastErr = "";
  for (let i = 0; r === undefined && i < 8; i++) {
    // Content script missing (tab opened before the extension, or the page is still loading/reloading): inject and retry for a few seconds.
    try { await api.tabs.executeScript(tabId, frameId === undefined ? { file: "content.js", runAt: "document_start" } : { file: "content.js", frameId, runAt: "document_start" }); } catch (e) { lastErr = String((e && e.message) || e); }
    try { r = await send(); } catch (e) { if (e && e.message === NOANSWER) throw e; r = undefined; }
    if (r === undefined) await new Promise((res) => setTimeout(res, 700));
  }
  if (r === undefined) throw new Error("No response from the page (it may be navigating or restricted); retry." + (lastErr ? " [inject: " + lastErr + "]" : ""));
  if (r && r.__error) throw new Error(r.__error);
  return r;
}

async function handleInner(method, p) {
  switch (method) {
    case "tabs": {
      const tabs = await api.tabs.query({});
      const me = agentOf(p && p.__agent);
      return tabs.map((t) => (me.own.has(t.id) ? brief(t) : briefForeign(t)));
    }
    case "tab_info": {
      const t = await resolveTab(p);
      return agentOf(p && p.__agent).own.has(t.id) ? brief(t) : briefForeign(t);
    }
    case "new_tab": {
      // Claude works in one Safari window of its own, apart from the person's windows: the first new tab opens it, every later
      // new tab (of any agent) is a tab in it, and it is opened again if it was closed. One at a time, so two agents never open two windows.
      // The tab the countdown ran in (gate) is the first tab: the address goes into it instead of a second one.
      const me0 = agentOf(p && p.__agent); let t = null, startWaited = false;
      if (me0.startTab != null && me0.startReal) { // the tab the countdown ran in (already on the site, loaded) is the new tab
        const sid = me0.startTab; me0.startTab = null; me0.startReal = false;
        t = await api.tabs.get(sid).catch(() => null); startWaited = !!t;
      }
      if (!t) { t = await openAgentTab(p.url || "about:blank"); }
      await focusWin(t.windowId);
      if (p.url && !startWaited) await waitComplete(t.id);
      return brief(await api.tabs.get(t.id));
    }
    case "close_tab":
      await api.tabs.remove(p.tabId);
      return { closed: p.tabId };
    case "activate":
      await api.tabs.update(p.tabId, { active: true });
      return { activated: p.tabId };
    case "navigate": {
      const t = await resolveTab(p);
      await api.tabs.update(t.id, { url: p.url });
      await waitComplete(t.id);
      const info = brief(await api.tabs.get(t.id));
      if (p.read === false) return info;
      try {
        const page = await toContent(t.id, { method: "read_page", params: { filter: p.filter || "interactive" } });
        return { ...info, tree: page.tree };
      } catch (e) {
        return { ...info, treeError: String((e && e.message) || e) };
      }
    }
    case "history": {
      const t = await resolveTab(p);
      await api.tabs.executeScript(t.id, { code: p.direction === "forward" ? "history.forward()" : "history.back()" });
      await waitComplete(t.id, 10000);
      return brief(await api.tabs.get(t.id));
    }
    case "eval": {
      const t = await resolveTab(p);
      const r = await api.tabs.executeScript(t.id, { code: p.code });
      // Passes through the page's content script, which hides password field values (see scrubPasswords).
      return toContent(t.id, { method: "scrub", params: { value: { value: r && r[0] } } });
    }
    case "screenshot": {
      const t = await resolveTab(p);
      if (!t.active) await api.tabs.update(t.id, { active: true });
      const dataUrl = await api.tabs.captureVisibleTab(t.windowId, { format: "png" });
      return { dataUrl };
    }
    case "read_page":
    case "get_text":
    case "click":
    case "type":
    case "key":
    case "scroll":
    case "form_input":
    case "field_kind":
    case "script_clicks":
    case "wait":
    case "console":
    case "eval_page":
    case "screen_point":
    case "snapshot":
    case "reader":
    case "upload_file":
    case "drag":
    case "dialog":
    case "network": {
      const t = await resolveTab(p);
      return toContent(t.id, { method, params: p });
    }
    case "ask_fill": { // a password/card/code field: ask on that page whether the person fills it or Claude types it (Touch ID)
      const t = await resolveTab(p);
      if (!t.active) await api.tabs.update(t.id, { active: true });
      const r = await Promise.race([
        api.tabs.sendMessage(t.id, { method: "agent_mark", params: { on: true, choice: { fill: { name: String(p.name || ""), ref: p.ref || ""} } } }, { frameId: 0 }).catch(() => "gone"),
        sleep(250000).then(() => "timeout")]);
      return { answer: typeof r === "string" ? r : "" };
    }
    case "cookies": {
      const t = await resolveTab(p);
      const url = p.url || t.url;
      if (!/^https?:/i.test(url || "")) throw new Error("cookies work on http(s) pages only");
      const a = p.action || "get";
      if (api.cookies) {
        if (a === "get") {
          const list = await api.cookies.getAll(p.name ? { url, name: p.name } : { url });
          return list.map((c) => ({ name: c.name, value: c.value, domain: c.domain, path: c.path, secure: c.secure, httpOnly: c.httpOnly, sameSite: c.sameSite, expires: c.expirationDate ? new Date(c.expirationDate * 1000).toISOString() : "session" }));
        }
        if (!p.name) throw new Error("name is required");
        if (a === "delete") { await api.cookies.remove({ url, name: p.name }); return { deleted: p.name }; }
        if (a === "set") {
          const d = { url, name: p.name, value: String(p.value == null ? "" : p.value) };
          if (p.path) d.path = p.path;
          if (p.domain) d.domain = p.domain;
          if (typeof p.secure === "boolean") d.secure = p.secure;
          if (typeof p.httpOnly === "boolean") d.httpOnly = p.httpOnly;
          if (p.expires) d.expirationDate = Math.floor(Date.parse(p.expires) / 1000);
          const c = await api.cookies.set(d);
          return { set: c ? c.name : p.name };
        }
        throw new Error("action must be get, set or delete");
      }
      // Fallback without the cookies API: only what scripts on the page may see (no httpOnly cookies).
      if (a === "get") {
        const raw = (await api.tabs.executeScript(t.id, { code: "document.cookie" }))[0] || "";
        return raw.split("; ").filter(Boolean).map((kv) => { const i = kv.indexOf("="); return { name: kv.slice(0, i), value: kv.slice(i + 1) }; }).filter((c) => !p.name || c.name === p.name);
      }
      if (!p.name) throw new Error("name is required");
      const code = a === "delete"
        ? "document.cookie=" + JSON.stringify(p.name + "=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=" + (p.path || "/")) + ";true"
        : "document.cookie=" + JSON.stringify(p.name + "=" + encodeURIComponent(String(p.value == null ? "" : p.value)) + "; path=" + (p.path || "/")) + ";true";
      await api.tabs.executeScript(t.id, { code });
      return { [a]: p.name, note: "cookies API unavailable: used document.cookie" };
    }
    case "storage": {
      const t = await resolveTab(p);
      const area = p.area === "session" ? "sessionStorage" : "localStorage";
      const a = p.action || "list";
      const arg = JSON.stringify({ area, a, key: p.key, value: p.value });
      const code = "(function(){var q=" + arg + ";var s=window[q.area];" +
        "if(q.a==='list'){var o=[];for(var i=0;i<s.length&&i<500;i++){var k=s.key(i);o.push({key:k,length:(s.getItem(k)||'').length,preview:(s.getItem(k)||'').slice(0,120)});}return o;}" +
        "if(q.a==='get'){return s.getItem(q.key);}" +
        "if(q.a==='set'){s.setItem(q.key,String(q.value==null?'':q.value));return 'set';}" +
        "if(q.a==='delete'){s.removeItem(q.key);return 'deleted';}" +
        "throw new Error('action must be list, get, set or delete');})()";
      if (a !== "list" && !p.key) throw new Error("key is required");
      const r = await api.tabs.executeScript(t.id, { code });
      return { area, value: r && r[0] };
    }
    case "screenshot_element": {
      const t = await resolveTab(p);
      if (!t.active) await api.tabs.update(t.id, { active: true });
      const rect = await toContent(t.id, { method: "element_rect", params: p });
      await sleep(250);
      const dataUrl = await api.tabs.captureVisibleTab(t.windowId, { format: "png" });
      const im = new Image(); im.src = dataUrl; await im.decode();
      const k = im.naturalWidth / rect.vw; // device pixels per CSS pixel
      const pad = Math.max(0, p.padding || 0);
      const x = Math.max(0, Math.floor((rect.x - pad) * k)), y = Math.max(0, Math.floor((rect.y - pad) * k));
      const w = Math.min(im.naturalWidth - x, Math.ceil((rect.w + 2 * pad) * k)), h = Math.min(im.naturalHeight - y, Math.ceil((rect.h + 2 * pad) * k));
      if (w < 2 || h < 2) throw new Error("The element is not visible (zero size or outside the viewport)");
      const cv = document.createElement("canvas");
      cv.width = w; cv.height = h;
      cv.getContext("2d").drawImage(im, x, y, w, h, 0, 0, w, h);
      return { dataUrl: cv.toDataURL("image/png"), width: w, height: h, note: rect.h > rect.vh || rect.w > rect.vw ? "element is larger than the viewport: only the visible part is captured" : undefined };
    }
    case "frames": {
      const t = await resolveTab(p);
      return [{ frameId: 0, url: t.url, top: true }, ...[...(frames.get(t.id) || [])].map(([frameId, url]) => ({ frameId, url }))];
    }
    case "fullshot": {
      // shortcut: fixed/sticky headers repeat in every frame, upgrade: hide position:fixed elements while shooting.
      const t = await resolveTab(p);
      if (!t.active) await api.tabs.update(t.id, { active: true });
      const run = async (code) => (await api.tabs.executeScript(t.id, { code }))[0];
      const m = await run("({ w: innerWidth, h: innerHeight, H: Math.max(document.documentElement.scrollHeight, document.body ? document.body.scrollHeight : 0), y: scrollY })");
      const H = Math.min(m.H, p.maxHeight || 12000);
      const shots = [];
      for (let y = 0; y < H; y += m.h) {
        await run("window.scrollTo(0, " + y + ")");
        await sleep(350);
        shots.push({ y: await run("scrollY"), url: await api.tabs.captureVisibleTab(t.windowId, { format: "png" }) });
      }
      await run("window.scrollTo(0, " + m.y + ")");
      const imgs = [];
      for (const s of shots) { const im = new Image(); im.src = s.url; await im.decode(); imgs.push(im); }
      const W = imgs[0].naturalWidth, k = W / m.w; // device pixels per CSS pixel
      const fin = Math.min(W, 1400), r = fin / W; // downscale very wide shots
      const cv = document.createElement("canvas");
      cv.width = fin;
      cv.height = Math.round(H * k * r);
      const g = cv.getContext("2d");
      imgs.forEach((im, i) => g.drawImage(im, 0, Math.round(shots[i].y * k * r), fin, Math.round(im.naturalHeight * r)));
      return { dataUrl: cv.toDataURL("image/jpeg", 0.85), pages: shots.length, height: H };
    }
    case "ocr": {
      const t = await resolveTab(p);
      if (!t.active) await api.tabs.update(t.id, { active: true });
      const dataUrl = await api.tabs.captureVisibleTab(t.windowId, { format: "jpeg", quality: 92 });
      const [vp] = await api.tabs.executeScript(t.id, { code: "({ w: window.innerWidth, h: window.innerHeight })" });
      const r = await api.runtime.sendNativeMessage("local.claudeinsafari", { cmd: "ocr", img: await shrinkForOcr(dataUrl, 2200) });
      if (!r || r.error) throw new Error("OCR failed: " + ((r && r.error) || "no response from the app"));
      const q = (p.query || "").toLowerCase();
      const lines = r.lines.map((l) => {
        // Vision boxes are normalised with the origin at the bottom-left; convert to viewport CSS pixels.
        const x = l.x * vp.w, w = l.w * vp.w, h = l.h * vp.h, y = (1 - l.y - l.h) * vp.h;
        return { text: l.text, conf: Math.round(l.conf * 100) / 100, x: Math.round(x), y: Math.round(y), w: Math.round(w), h: Math.round(h), cx: Math.round(x + w / 2), cy: Math.round(y + h / 2) };
      }).filter((l) => !q || l.text.toLowerCase().includes(q));
      return { viewport: vp, lines: lines.slice(0, p.limit || 200) };
    }
    case "resize": {
      const t = await resolveTab(p);
      const w = await api.windows.update(t.windowId, { width: p.width, height: p.height });
      return { windowId: w.id, width: w.width, height: w.height };
    }
    default:
      throw new Error("Unknown method: " + method);
  }
}


// Indicator: mark the tab Claude is working on (content.js draws a frame + label), but hide it while pixels are captured.
const NO_MARK = new Set(["tabs", "tab_info", "frames", "new_tab", "close_tab", "activate", "agent_mark"]);
const IDLE_MS = 60000;
const CAPTURES = new Set(["screenshot", "fullshot", "ocr", "screenshot_element"]);
// Countdown: Claude's first action after a quiet minute (on any tab) waits 5 s, shown on the tab the person is looking at
// (the active tab), so it cannot run out unseen on a background tab. Enter starts now, Space holds it, Esc cancels and pauses.
const GATED_META = new Set(["new_tab", "close_tab", "activate"]); // act without a page to mark, still behind the countdown
let lastAny = 0, countdownOwed = false, endTimer = null, returnTimer = null, returning = null, returned = false, RETURN_IDLE_MS = 30000, cdQ = Promise.resolve(); // cdQ: one agent's countdown at a time, so two are never drawn over each other
// One entry per agent (a separate MCP client; the server tags every call with __agent): the tab it works in and when it last
// acted. Tabs and windows Claude opens are never closed by the extension: the person closes them.
const agents = new Map();
let agentWin = null, newTabQ = Promise.resolve(); // the one window Claude's tabs live in
// Brings a window forward only if it is not the focused one already: focusing it again activates Safari as a whole, which lifts the person's
// other Safari windows above Claude Desktop's window that the server has just put beside this one.
let noFocusUntil = 0; // after the server laid the windows out (it raises them in its own order) the extension does not activate Safari again for a while
async function focusWin(id) {
  if (Date.now() < noFocusUntil) return;
  try { const w = await api.windows.get(id); if (!w || !w.focused) await api.windows.update(id, { focused: true }); } catch {}
}
// Claude works in one Safari window of its own: the first tab opens it, every later tab (of any agent) is a tab in it, and it is
// opened again if it was closed. One at a time, so two agents never open two windows.
// Safari's own empty start window (the only window, one tab, no address): it is closed once Claude's window is open, so it does not sit behind it.
async function emptyStartWindow() {
  try {
    const all = (await api.windows.getAll({ populate: true })).filter((w) => !w.type || w.type === "normal");
    const w = all.length === 1 ? all[0] : null;
    return w && w.tabs && w.tabs.length === 1 && /^(about:blank|favorites:\/\/.*)?$/.test(w.tabs[0].url || "") ? w.id : null;
  } catch { return null; }
}
function openAgentTab(url) {
  return (newTabQ = newTabQ.catch(() => {}).then(async () => {
    if (agentWin != null && !(await api.windows.get(agentWin).catch(() => null))) agentWin = null;
    if (agentWin == null) {
      const empty = await emptyStartWindow();
      const w = await api.windows.create({ url, focused: true });
      agentWin = w.id;
      if (empty != null && empty !== w.id) api.windows.remove(empty).catch(() => {}); return (w.tabs && w.tabs[0]) || (await api.tabs.query({ windowId: w.id }))[0];
    }
    return api.tabs.create({ url, active: true, windowId: agentWin });
  }));
}
const tabAgent = new Map(); // tab id -> the agent that works in it (so the pill's Pause / Stop act on that agent only)
// The label on the pill when more than one agent works at once: a number (the smallest free one among the live agents) and the
// name the agent gave itself (safari_name_session, the chat's title), else the MCP client's own name: "2 · Release notes".
function whoOf(id) {
  id = String(id || "");
  const a = agentOf(id), others = [...agents.entries()].filter(([k, x]) => k !== id && Date.now() - x.last < IDLE_MS).map(([, x]) => x);
  if (!others.length) return "";
  const taken = new Set(others.map((x) => x.num).filter(Boolean));
  if (!a.num || taken.has(a.num)) { let n = 1; while (taken.has(n)) n++; a.num = n; }
  return a.num + " \u00b7 " + (a.name || "Claude");
}
// Another agent has joined (or left): every live agent's pill gets its label again ("1 · name"), even if it was drawn before.
function syncWho() {
  for (const [id, a] of agents) if (a.work != null && Date.now() - a.last < IDLE_MS) api.tabs.sendMessage(a.work, { method: "agent_mark", params: { whoOnly: true, who: whoOf(id) } }, { frameId: 0 }).catch(() => {});
}
const agentOf = (id) => {
  id = String(id || "");
  if (!agents.has(id)) { // a new agent takes the smallest number no live agent has
    const taken = new Set([...agents.values()].filter((x) => Date.now() - x.last < IDLE_MS).map((x) => x.num));
    let num = 1; while (taken.has(num)) num++;
    agents.set(id, { last: 0, work: null, lost: false, own: new Set(), num });
  }
  return agents.get(id);
};
// Every action: the piece of work goes on. A quiet minute after the last one it has ended: the pill goes away (whatever the mouse
// is doing) instead of saying "Claude is working" on a page nobody touches any more.
function touch(agent) {
  lastAny = Date.now();
  clearTimeout(endTimer);
  agentOf(agent).last = lastAny;
  syncWho();
  endTimer = setTimeout(workEnded, IDLE_MS + 500);
  cancelReturn();
  returnTimer = setTimeout(askReturn, RETURN_IDLE_MS);
}
// A quiet minute: the piece of work is over, the pill goes away.
function workEnded() {
  typedTexts = [];
  for (const id of workTabs()) api.tabs.sendMessage(id, { method: "agent_mark", params: { end: true } }, { frameId: 0 }).catch(() => {});
}
// `safari_done`, or else 30 quiet seconds: if the windows were laid out (Safari 70 / Claude 30), the page of the agent says that they go back and Claude comes forward in 5 s
// (Enter: now, Esc or Space: they stay as they are). Any call in the meantime cancels it (the work goes on).
function cancelReturn() {
  clearTimeout(returnTimer);
  if (returning != null) { api.tabs.sendMessage(returning, { method: "agent_mark", params: { cancelReturn: true } }, { frameId: 0 }).catch(() => {}); returning = null; }
}
async function askReturn(force) {
  const t0 = Date.now();
  try {
    let st = await ui({ ui: "windowsPending" });
    // safari_done right behind the tiling: the layout is recorded a few seconds after the windows moved, so wait for it (a new call ends the wait).
    for (let i = 0; force && st && !st.windowsPending && i < 8 && lastAny <= t0; i++) { await sleep(1000); st = await ui({ ui: "windowsPending" }); }
    if (!st || !st.windowsPending || (!force && lastAny > t0 - 1000)) { if (force && lastAny <= t0) returnTimer = setTimeout(askReturn, RETURN_IDLE_MS); return; } // forced and nothing to do yet: the quiet-spell ask stays armed
    let shown = null;
    for (const id of workTabs()) { const t = await api.tabs.get(id).catch(() => null); if (t && t.active && (await reachable(id))) { shown = t.id; break; } }
    if (shown == null || (!force && lastAny > t0 - 1000)) { if (force && lastAny <= t0) returnTimer = setTimeout(askReturn, RETURN_IDLE_MS); return; }
    returning = shown;
    const verdict = await api.tabs.sendMessage(shown, { method: "agent_mark", params: { on: true, countdown: 5, returning: true } }, { frameId: 0 }).catch(() => null);
    if (returning === shown) returning = null; else return; // a call came meanwhile and cancelled it
    if (lastAny > t0) return;
    if (verdict === "go") { returned = true; workEnded(); await ui({ ui: "windowsBack", claude: true }); } // windows back, Claude Desktop in front
    else if (verdict === "cancel" || verdict === "hold") ui({ ui: "windowsKeep" }); // the person wants them as they are
  } catch { returning = null; }
}
// A page whose content script is gone (after the extension reloads, or a page that has none) may never answer: ask first, briefly.
// Only a page on screen answers "pong" (content.js), so the countdown is never shown where nobody can see it.
// The answer ranks the page: 2 = it has the keyboard focus (Safari in front, this window), 1 = visible, 0 = hidden or no answer.
const reachable = (id) => Promise.race([api.tabs.sendMessage(id, { method: "ping" }, { frameId: 0 }).then((r) => r === "focus" ? 2 : r === "pong" ? 1 : 0, () => 0), sleep(800).then(() => 0)]);
// The page the person sees: the active tab of a window that is on screen (only a visible page answers the ping), or null.
// A window behind another one still counts as "visible" to its page, so the page with the keyboard focus wins, then the active
// tab of the window Safari last had in front. The countdown and the questions after it use the same tab (shownTab).
let shownTab = null;
async function visibleTab() {
  if (shownTab && Date.now() - shownTab.at < 15000) { const t = await api.tabs.get(shownTab.id).catch(() => null); if (t && t.active) return t; }
  try {
    let front = null;
    try { front = (await api.windows.getLastFocused()).id; } catch {}
    const tabs = await api.tabs.query({ active: true });
    const rank = await Promise.all(tabs.map((t) => reachable(t.id)));
    let best = null, score = 0;
    tabs.forEach((t, i) => { const s = rank[i] ? rank[i] * 2 + (t.windowId === front ? 1 : 0) : 0; if (s > score) { score = s; best = t; } });
    if (best) shownTab = { id: best.id, at: Date.now() };
    return best;
  } catch { return null; }
}
// target: the tab the call works on. At the start of a piece of work it is brought to the front (its window too), so the
// person sees the work, and the countdown is shown there. Calls without a tab (new_tab…) show it on the page in front.
async function runCountdown(me, target, agent, method, p) {
    let shown = target && me.own.has(target.id) ? target : null; // Claude's own tab: the countdown runs there
    if (!shown) { // otherwise a new tab in Claude's own window: the countdown is not drawn over the page the person is looking at
      // safari_new_tab(url): the window opens at once with the site itself; the countdown starts when it has loaded, on that same tab
      // (it becomes the new tab, no jump from the extension's page to a web address). Any other first call: a blank page of the extension.
      const real = method === "new_tab" && p && p.url ? String(p.url) : null;
      try {
        const st = await openAgentTab(real || api.runtime.getURL("start.html"));
        me.startTab = st.id; me.startReal = !!real; me.own.add(st.id); tabAgent.set(st.id, String(agent || "")); shown = st;
        try { if (ws && ws.readyState === 1) (noFocusUntil = Date.now() + 15000, ws.send(JSON.stringify({ tile: "now" }))); } catch {} // windows are laid out (70/30) and brought forward at once, while the site loads
        if (real) { const end = Date.now() + 30000; while (Date.now() < end) { const c = await api.tabs.get(st.id).catch(() => null); if (!c || (c.status === "complete" && !String(c.url || "").startsWith(api.runtime.getURL("start.html")))) break; await sleep(150); } }
      } catch {}
    }
    if (shown) {
      try { await api.tabs.update(shown.id, { active: true }); await focusWin(shown.windowId); } catch {}
      await sleep(150);
      if (await reachable(shown.id)) shownTab = { id: shown.id, at: Date.now() };
    }
    // The tab the person sees: the active tab of a window that is actually on screen. With several windows, "current
    // window" can be one behind the others, where a hidden page's timers are throttled and the countdown runs out unseen
    // (it took 35 s once). So every window's active tab is asked, and only a visible page answers.
    const a = await visibleTab();
    // Nowhere to show it: go now, and show the countdown before the next action instead (once a page with the pill is in front).
    if (!a) { countdownOwed = true; return "go"; }
    countdownOwed = false;
    const r = await Promise.race([
      api.tabs.sendMessage(a.id, { method: "agent_mark", params: { on: true, countdown: 5 } }, { frameId: 0 }).catch(() => "go"),
      sleep(40000).then(() => "go"),
    ]);
    return r === "cancel" || r === "hold" ? r : "go";
}
// The countdown comes once per session (agent), when it gets its first tab in Claude's window, and again when the window was closed
// or its tabs are gone. While one of its own tabs is alive the work goes on without it, however long the quiet was. Another agent that
// opens a tab in the same window gets its own countdown, even right after the first one worked.
async function hasLiveTab(me) {
  for (const id of [...me.own]) { if (await api.tabs.get(id).then(() => true, () => false)) return true; me.own.delete(id); }
  return false;
}
async function gate(target, agent, method, p) {
  const me = agentOf(agent);
  if (returned) { // the windows went back and the work goes on: laid out again, no new countdown (it is the same session)
    returned = false;
    if (agentWin != null) { await focusWin(agentWin); try { if (ws && ws.readyState === 1) (noFocusUntil = Date.now() + 15000, ws.send(JSON.stringify({ tile: "now" }))); } catch {} }
  }
  if (!me.countdown && (countdownOwed || !(await hasLiveTab(me)))) {
    me.countdown = (cdQ = cdQ.catch(() => {}).then(() => runCountdown(me, target, agent, method, p))).finally(() => { me.countdown = null; });
  }
  if (me.countdown) {
    const verdict = await me.countdown;
    if (me.startTab != null && (verdict !== "go" || method !== "new_tab" || !me.startReal)) { // the countdown tab was only for the countdown, unless it is the site's own tab that becomes the new tab
      const sid = me.startTab; me.startTab = null; me.own.delete(sid); tabAgent.delete(sid);
      api.tabs.remove(sid).catch(() => {});
    }
    if (verdict === "cancel")
      throw new Error("Stopped by the user (Esc) before Claude started. Claude in Safari is now paused; nothing was done.");
    if (verdict === "hold")
      throw new Error("Stopped by the user: the person held the countdown and did not start it. Nothing was done; ask the user before trying again.");
  }
  touch(agent);
}
// Session recording: one snapshot of the tab Claude works on right after each action (Claude's own screenshots are reused),
// sent to the server, which turns the steps into a replay video with captions. Nothing is captured between steps, and the
// snapshot is taken after the tool's answer has gone back, so recording adds no waiting. Only when that tab is in front:
// captureVisibleTab shows whatever is in front, and that must not be another page.
let recording = false;
const REC_ACTS = new Set(["navigate", "new_tab", "click", "type", "key", "scroll", "form_input", "history", "drag", "upload_file",
  "dialog", "eval", "eval_page", "activate", "resize", "screenshot"]);
const stepInfo = new Map(); // tabId -> {label, pt, t}: what content.js says a click hit (sent before a navigation can wipe the page)
function recLabel(method, p, tabId) {
  if (method === "click") {
    const s = stepInfo.get(tabId); stepInfo.delete(tabId);
    return s && Date.now() - s.t < 5000 ? { label: s.label || "", pt: s.pt || null } : { label: "", pt: null };
  }
  if (method === "navigate" || method === "new_tab") {
    try { const u = new URL(p.url); return { label: (u.hostname + (u.pathname === "/" ? "" : u.pathname)).slice(0, 60) }; } catch { return { label: "" }; }
  }
  if (method === "type" || method === "form_input") {
    // The text goes to the server for the step ("Type «iPad Pro 11»"), which keeps it only if its personal-data filter finds
    // nothing in it; a secret field's (password, card, code) text never leaves the extension.
    const f = fieldInfo.get(tabId); fieldInfo.delete(tabId);
    const v = method === "type" ? String(p.text || "") : p.value == null || typeof p.value === "object" ? "" : String(p.value);
    const secret = !f || Date.now() - f.t > 5000 || f.secret;
    if (!secret) rememberTyped(v);
    return { label: String(v.length), text: secret ? null : v, field: f ? f.name : "" };
  }
  if (method === "key") return { label: [...(p.modifiers || []), p.key || ""].join("+") };
  if (method === "history") return { label: p.direction || "" };
  return { label: "" };
}
// Snapshots go one at a time, a little apart: quick calls in a row (click, type, Enter) used to ask for captures at the same
// moment and lose some, and a step's frame must come in order for the journal to point at it.
let recChain = Promise.resolve(), recLast = 0;
// What Claude typed in this task, kept here only (never sent anywhere) so frames can be painted where it shows. Cleared at the end.
let typedTexts = []; // strings; "" stands for a secret field's text, which is never kept
const fieldInfo = new Map();
function rememberTyped(v) { // not a secret field's text: that one is never kept
  if (v && String(v).trim().length >= 2) typedTexts = [...typedTexts.filter((x) => x !== v), String(v)].slice(-20);
}
function recFrame(method, p, tabId, shot, delay = 0) {
  // The step's time is when the call answered (its journal entry has that time), not when the snapshot was taken.
  const at = (Date.now() - delay) / 1000 + 0.01;
  if (!recording || !tabId || !ws || ws.readyState !== 1) return;
  const l = recLabel(method, p, tabId); // now: click details are taken once
  recChain = recChain.then(async () => {
    const gap = 400 - (Date.now() - recLast);
    if (gap > 0) await sleep(gap);
    for (let i = 0; i < 2; i++) { // the page may change under the capture (Enter loads results): then once more
      try {
        const t = await api.tabs.get(tabId);
        if (!t || !t.active || !t.url) return;
        // Where each typed text shows now; the server paints over those its filter flags (and secret fields always).
        const texts = [...typedTexts, ""];
        const sets = await Promise.race([api.tabs.sendMessage(tabId, { method: "typed_rects", params: { texts } }, { frameId: 0 }).catch(() => null), sleep(800).then(() => null)]);
        const hide = Array.isArray(sets) ? sets.map((rects, i) => ({ text: texts[i], rects })).filter((x) => x.rects && x.rects.length) : null;
        const data = (i === 0 && shot) || await api.tabs.captureVisibleTab(t.windowId, { format: "jpeg", quality: 70 });
        recLast = Date.now();
        const now = await api.tabs.get(tabId).catch(() => null); // still the same page in front?
        if (!now || !now.active) return;
        if (now.url !== t.url) { await sleep(300); continue; }
        ws.send(JSON.stringify({ rec: "frame", t: at, url: t.url, title: t.title || "", data, tool: method, label: l.label, pt: l.pt || null, hide: hide || [], hideUnknown: !!typedTexts.length && !hide, text: l.text == null ? null : l.text, field: l.field || "", step: p && p.__step || "", agent: String(p && p.__agent || "") }));
        return;
      } catch (e) { return; }
    }
  });
}
// A page Claude's tab loads mid-work gets the pill at once, without waiting for the next action (no gap, no fade).
let markTab = null;
const workTabs = () => new Set([markTab, ...[...agents.values()].map((a) => a.work)].filter((x) => x != null)); // every agent's working tab carries its own pill
api.tabs.onUpdated.addListener((id, info) => {
  if (!workTabs().has(id) || info.status !== "complete" || Date.now() - lastAny > IDLE_MS) return;
  const who = [...agents.entries()].find(([, a]) => a.work === id);
  api.tabs.sendMessage(id, { method: "agent_mark", params: { on: true, instant: true, who: who ? whoOf(who[0]) : "" } }).catch(() => {});
});
async function handle(method, p) {
  const ag = p && p.__agent;
  cancelReturn();
  if (ag && p.__agentName) agentOf(ag).name = String(p.__agentName).slice(0, 24);
  // A call found the pause (server): show the paused pill where the person looks, so they see why nothing happens.
  // The person stopped the task, or its pause ran out (server): the pill says so for a moment, then goes.
  if (method === "task_ended") {
    typedTexts = []; if (!(p && p.agent)) clearTimeout(endTimer);
    // The working tab and the tab the person sees (Stop may come from a pill on another tab, or the working tab is closed).
    // Stopped by the person: the pill simply goes away. A pause that ran out says so for a moment first.
    const note = { method: "agent_mark", params: p && p.why === "expired" ? { end: true, note: "expired" } : { end: true } };
    const v = await visibleTab();
    for (const id of new Set([markTab, v && v.id, p && p.agent ? (agents.get(String(p.agent)) || {}).work : null].filter((x) => x != null))) api.tabs.sendMessage(id, note, { frameId: 0 }).catch(() => {});
    return true;
  }
  if (method === "work_done") { // safari_done: the agent has finished, the return countdown starts now (unless another agent still works)
    const others = [...agents.entries()].some(([k, x]) => k !== String(ag || "") && Date.now() - x.last < IDLE_MS);
    if (others) return { note: "Noted. Another agent is still working in Safari, so the windows stay as they are." };
    askReturn(true);
    return { note: "Noted. If the windows were laid out, they go back in a few seconds (the person can cancel)." };
  }
  if (method === "agent_name") return true; // the name came with the call (__agentName) and is stored above
  if (method === "show_paused") {
    const v = await visibleTab();
    if (v) api.tabs.sendMessage(v.id, { method: "agent_mark", params: { on: true } }).catch(() => {});
    return true;
  }
  // The server asks before it runs a tool on a tab Claude did not open (tab_gate), and tells us when the person allowed it (grant_tab).
  if (method === "tab_gate" || method === "grant_tab") {
    let t = null;
    try { t = await resolveTab(p); } catch {}
    const me = agentOf(ag);
    if (method === "grant_tab") { if (t) me.own.add(t.id); return true; }
    return t && !me.own.has(t.id) ? { needs: { id: t.id, title: t.title || "", host: hostOf(t.url) } } : { ok: true };
  }
  if (GATED_META.has(method)) {
    if ((method === "close_tab" || method === "activate") && p && p.tabId != null && !agentOf(ag).own.has(p.tabId)) throw new Error("This tab was not opened by Claude: the person has to allow it first (the server asks)."); // enforcement, in case a call got here without the question
    await gate(null, ag, method, p);
    let r;
    try {
      r = await handleInner(method, p);
      if (method === "new_tab" && r && r.id != null) (agentOf(ag).own.add(r.id), tabAgent.set(r.id, String(ag || "")), agentOf(ag).work = r.id, markTab = r.id, api.tabs.sendMessage(r.id, { method: "agent_mark", params: { on: true, instant: true, who: whoOf(ag) } }).catch(() => {})); // Claude's own tab: usable after a closed one; its pill shows at once, in this agent's window
      return r;
    } finally {
      touch(ag);
      const id = method === "new_tab" ? r && r.id : method === "activate" ? p.tabId : null;
      if (recording && id) setTimeout(() => recFrame(method, p, id, null, 400), 400);
    }
  }
  if (NO_MARK.has(method)) return handleInner(method, p);
  const me = agentOf(ag);
  // No tabId: the tab in front. When that one is another agent's, this agent's own working tab is meant (two agents never share a default).
  if (p && p.tabId == null && me.work != null && me.own.has(me.work)) {
    try { const fr = await activeTab(), owner = fr && tabAgent.get(fr.id); if (owner != null && owner !== String(ag || "")) { await api.tabs.get(me.work); p.tabId = me.work; } } catch {}
  }
  let t = null;
  try { t = await resolveTab(p); } catch {}
  if (me.lost && Date.now() - me.last > IDLE_MS) { me.lost = false; me.own.clear(); } // a new task: the start countdown asks
  if (me.lost && !(t && me.own.has(t.id)))
    throw new Error("The tab Claude was working in was closed. Claude does not switch to another tab on its own: open a new tab with safari_new_tab, or ask the user which tab to use.");
  if (t && !me.own.has(t.id)) throw new Error("This tab was not opened by Claude: the person has to allow it first (the server asks).");
  await gate(t, ag, method, p);
  const mark = (on) => (t ? api.tabs.sendMessage(t.id, { method: "agent_mark", params: { on, what: method, who: whoOf(ag) } }).catch(() => {}) : Promise.resolve());
  if (t) { markTab = t.id; me.work = t.id; tabAgent.set(t.id, String(ag || "")); }
  const capture = CAPTURES.has(method);
  if (capture) { await mark(false); await sleep(60); } else mark(true);
  let r;
  try {
    r = await handleInner(method, p);
    return r;
  } finally {
    if (capture) mark(true);
    touch(ag);
    if (recording && t && REC_ACTS.has(method)) { // the page after the action, once the answer is on its way
      const shot = method === "screenshot" && r && r.dataUrl;
      setTimeout(() => recFrame(method, p, t.id, shot, shot ? 0 : 250), shot ? 0 : 250);
    }
  }
}
