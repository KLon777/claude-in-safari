const api = typeof browser !== "undefined" ? browser : chrome;
const ru = (navigator.language || "").startsWith("ru");
const T = ru
  ? { win: "Окна", wTiled: "встали рядом", wBack: "вернулись", wEnded: "задача завершена", wStopped: "задача остановлена", wAsked: "по вашей просьбе", wKept: "вы их сдвинули, оставлены", wNoAx: "нет Универсального доступа", on: "Claude подключён", busy: "Claude работает", pausedTask: "Пауза этой задачи", stopped: "Задача остановлена", stop: "Остановить", paused: "Выключен", offHint: "Выключить: Claude не сможет ничего делать в Safari ни в одной задаче, пока вы не включите его снова", onHint: "Включить: Claude снова сможет работать в Safari", resumeTask: "Продолжить", off: "Нет связи с сервером", noAnswer: "Расширение не отвечает — перезапустите Safari", pause: "Выключить", resume: "Включить",
      allow: "Разрешён", ask: "Спрашивать", block: "Запрещён", tid: "Touch ID для подтверждений", red: "Скрытие личных данных", yes: "вкл", no: "выкл", none: "Нет сайта",
      dg: "Диагностика", jn: "Журнал действий", empty: "Пока пусто", recAll: "Записывать каждую сессию", gProt: "Защита", gWork: "Работа", gPerm: "Разрешения macOS", gMore: "Подробнее", site: "Этот сайт", ax: "Универсальный доступ", axWhy: "Нужен, чтобы ставить окна Safari и Claude рядом. Включите claude-safari-server.", tidp: "Touch ID / пароль Mac", granted: "Есть", noAccess: "Нет доступа", winOpen: "Открыть настройки", same: "версии совпадают", recNow: "● Эта сессия записывается", rules: "Правила сайтов", noRules: "Особых правил нет: на всех сайтах Claude разрешён", askAll: "Спрашивать на всех сайтах включено в policy.json", recs: "Записи сессий", noRecs: "Записей пока нет", folder: "Открыть папку", open: "Открыть", openRec: "Открыть запись", keep: "Записи удаляются сами через 30 дней.", onoffAria: "Claude может работать в Safari", share: "Поделиться", shareTip: "Видео с субтитрами и шагами: другой агент повторит их через safari_guide", mb: " МБ", srv: "Сервер", ext: "Расширение", mismatch: "версии не совпадают", resp: "Ответ сервера", ms: " мс", pages: "Страниц расширения на связи",
      last: "Последнее действие Claude", never: "ещё не было", ago: " назад", pol: "Правила", ok: "в порядке", tida: "Touch ID на этом Mac", ask: "Спрашивать", askF: { secret: "пароли и карты", all: "пароли, карты и личные данные", off: "—" }, askM: "оплата, перевод и удаление", macpw: "пароль macOS", avail: "есть", nat: "нет", copy: "Скопировать", copied: "Скопировано",
      hint: "Сервер запускает Claude Desktop: откройте его и проверьте, что коннектор Claude in Safari включён." }
  : { win: "Windows", wTiled: "side by side", wBack: "restored", wEnded: "task finished", wStopped: "task stopped", wAsked: "on request", wKept: "you moved them, left as is", wNoAx: "no Accessibility access", on: "Claude is connected", busy: "Claude is working", pausedTask: "This task is paused", stopped: "Task stopped", stop: "Stop", paused: "Turned off", offHint: "Turn off: Claude can’t do anything in Safari, in any task, until you turn it back on", onHint: "Turn on: Claude can work in Safari again", resumeTask: "Continue", off: "Server not reachable", noAnswer: "Extension not responding — restart Safari", pause: "Turn off", resume: "Turn on",
      allow: "Allowed", ask: "Ask", block: "Blocked", tid: "Touch ID confirmations", red: "Personal data masking", yes: "on", no: "off", none: "No site",
      dg: "Diagnostics", jn: "Action log", empty: "Nothing yet", recAll: "Record every session", gProt: "Protection", gWork: "Work", gPerm: "macOS permissions", gMore: "More", site: "This site", ax: "Accessibility", axWhy: "Needed to put the Safari and Claude windows side by side. Turn on claude-safari-server.", tidp: "Touch ID / Mac password", granted: "Granted", noAccess: "No access", winOpen: "Open settings", same: "versions match", recNow: "● This session is being recorded", rules: "Site rules", noRules: "No special rules: Claude is allowed on every site", askAll: "Ask on every site is on in policy.json", recs: "Session recordings", noRecs: "No recordings yet", folder: "Open folder", open: "Open", openRec: "Open recording", keep: "Recordings are deleted automatically after 30 days.", onoffAria: "Claude can work in Safari", share: "Share", shareTip: "Video with subtitles and steps: another agent can repeat them with safari_guide", mb: " MB", srv: "Server", ext: "Extension", mismatch: "versions differ", resp: "Server response", ms: " ms", pages: "Extension pages connected",
      last: "Claude's last action", never: "none yet", ago: " ago", pol: "Policy", ok: "OK", tida: "Touch ID on this Mac", ask: "Ask", askF: { secret: "passwords and cards", all: "passwords, cards and personal data", off: "—" }, askM: "payments, transfers and deletion", macpw: "macOS password", avail: "available", nat: "not available", copy: "Copy", copied: "Copied",
      hint: "Claude Desktop starts the server: open it and check that the Claude in Safari connector is on." };
// Action journal rows (the same in content.js and popup.js): a label per tool, a safe detail, the outcome.
function journalRow(e, ru, withHost, onOpen) {
  const L = ru
    ? { navigate: "Переход", new_tab: "Новая вкладка", close_tab: "Закрыл вкладку", activate_tab: "Переключил вкладку", tabs: "Список вкладок",
        click: "Клик", type: "Ввод текста", key: "Клавиша", form_input: "Поле формы", scroll: "Прокрутка", drag: "Перетаскивание",
        read_page: "Прочитал страницу", snapshot: "Прочитал страницу", get_text: "Прочитал текст", reader: "Прочитал статью", wait: "Ожидание",
        screenshot: "Скриншот", fullpage_screenshot: "Скриншот страницы", screenshot_element: "Скриншот элемента", ocr: "Распознал текст",
        eval: "Выполнил код", eval_page: "Выполнил код", cookies: "Cookies", storage: "Хранилище", upload_file: "Загрузил файл",
        history: "Назад/вперёд", console: "Консоль", network: "Сеть", dialog: "Диалоги", guide: "Инструкция", save_pdf: "Сохранил PDF", resize: "Размер окна",
        frames: "Фреймы", screen_point: "Координаты", pause: "Вы выключили Claude", resume: "Вы включили Claude", "pause (session)": "Вы: пауза этой задачи",
        "rule allow": "Вы: сайт разрешён", "rule ask": "Вы: спрашивать", "rule block": "Вы: сайт запрещён",
        "touchID on": "Вы: Touch ID вкл", "touchID off": "Вы: Touch ID выкл", "redact on": "Вы: скрытие вкл", "redact off": "Вы: скрытие выкл", "record on": "Вы: запись сессии вкл", "record off": "Вы: запись сессии выкл", "recordAll on": "Вы: запись всех сессий вкл", "recordAll off": "Вы: запись всех сессий выкл",
        ok: "", denied: "отказано", paused: "на паузе", cancelled: "отменено", error: "ошибка", user: "", chars: " симв." }
    : { navigate: "Navigate", new_tab: "New tab", close_tab: "Closed tab", activate_tab: "Switched tab", tabs: "Listed tabs",
        click: "Click", type: "Typed", key: "Key", form_input: "Form field", scroll: "Scroll", drag: "Drag",
        read_page: "Read page", snapshot: "Read page", get_text: "Read text", reader: "Read article", wait: "Wait",
        screenshot: "Screenshot", fullpage_screenshot: "Full-page screenshot", screenshot_element: "Element screenshot", ocr: "OCR",
        eval: "Ran code", eval_page: "Ran code", cookies: "Cookies", storage: "Storage", upload_file: "Uploaded file",
        history: "Back/forward", console: "Console", network: "Network", dialog: "Dialogs", guide: "Guide", save_pdf: "Saved PDF", resize: "Window size",
        frames: "Frames", screen_point: "Screen point", pause: "You turned Claude off", resume: "You turned Claude on", "pause (session)": "You: this task paused",
        "rule allow": "You: site allowed", "rule ask": "You: ask", "rule block": "You: site blocked",
        "touchID on": "You: Touch ID on", "touchID off": "You: Touch ID off", "redact on": "You: masking on", "redact off": "You: masking off", "record on": "You: session recording on", "record off": "You: session recording off", "recordAll on": "You: record every session on", "recordAll off": "You: record every session off",
        ok: "", denied: "refused", paused: "paused", cancelled: "cancelled", error: "error", user: "", chars: " chars" };
  const row = document.createElement("div"); row.className = "jr " + (e.outcome || "");
  const tm = document.createElement("span"); tm.className = "jt";
  const d = new Date((e.t || 0) * 1000);
  tm.textContent = (Date.now() - d > 86400000 ? d.toLocaleDateString(undefined, { day: "numeric", month: "short" }) + " " : "") +
    d.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
  const what = document.createElement("span"); what.className = "jw";
  const detail = String(e.detail || "").replace(/(\d+) chars/, (m, n) => n + L.chars);
  what.textContent = (L[e.tool] || e.tool) + (detail ? " · " + detail : "") + (withHost && e.host ? " — " + e.host : "");
  if (e.why) what.title = e.why;
  row.append(tm, what);
  if (L[e.outcome]) { const o = document.createElement("span"); o.className = "jo"; o.textContent = L[e.outcome]; row.append(o); }
  if (e.rec && onOpen) { // this moment is in a session recording: open the video (the time says where to look)
    const v = document.createElement("span"); v.className = "jv"; const at = Math.max(0, Math.round(e.at || 0));
    v.textContent = "▶ " + Math.floor(at / 60) + ":" + String(at % 60).padStart(2, "0");
    v.title = e.rec; v.onclick = (ev) => { if (ev.isTrusted) onOpen(e.rec); };
    row.append(v);
  }
  return row;
}
const $ = (id) => document.getElementById(id);
// Icons in the style of SF Symbols: line drawings, 1.6 pt, round caps; white on a coloured rounded square in rows.
const ICONS = {
  play: '<path d="M5 3.4v9.2c0 .5.5.8.9.5l7-4.6c.4-.2.4-.8 0-1l-7-4.6C5.5 2.6 5 2.9 5 3.4z" fill="currentColor" stroke="none"/>',
  finger: '<path d="M4.6 5.2A4 4 0 0 1 12 7v1.6"/><path d="M3.6 9.6c.4-.9.6-1.8.6-2.6"/><path d="M6.2 13.2c.9-1.4 1.6-3.2 1.6-5.6a.8.8 0 0 1 1.6 0c0 .7 0 1.3-.1 1.9"/><path d="M10.4 12.6c.6-1 1-2.2 1.3-3.4"/><path d="M5.6 8.6c0-.4.1-.7.1-1.1a2.4 2.4 0 0 1 4.6-.9"/>',
  eyeOff: '<path d="M2.2 8s2.2-4.2 5.8-4.2S13.8 8 13.8 8s-2.2 4.2-5.8 4.2S2.2 8 2.2 8z"/><circle cx="8" cy="8" r="1.9"/><path d="M2.8 2.8l10.4 10.4"/>',
  rec: '<circle cx="8" cy="8" r="4.4" fill="currentColor" stroke="none"/>',
  clock: '<circle cx="8" cy="8" r="5.6"/><path d="M8 4.8V8l2.2 1.4"/>',
  film: '<rect x="2.4" y="3.4" width="11.2" height="9.2" rx="1.8"/><path d="M5.2 3.4v9.2M10.8 3.4v9.2M2.4 6.4h2.8M2.4 9.6h2.8M10.8 6.4h2.8M10.8 9.6h2.8"/>',
  sliders: '<path d="M3 4.6h6M12 4.6h1M3 11.4h1M7 11.4h6"/><circle cx="10.5" cy="4.6" r="1.5"/><circle cx="5.5" cy="11.4" r="1.5"/>',
  info: '<circle cx="8" cy="8" r="5.6"/><path d="M8 7.4v3.6"/><circle cx="8" cy="5.1" r=".5" fill="currentColor"/>',
  share: '<path d="M5.4 6.4H4.6a1 1 0 0 0-1 1v5a1 1 0 0 0 1 1h6.8a1 1 0 0 0 1-1v-5a1 1 0 0 0-1-1h-.8"/><path d="M8 9.4V2.4M5.6 4.6 8 2.2l2.4 2.4"/>',
  chev: '<path d="M6 3.6 10.4 8 6 12.4"/>',
  check: '<path d="M3.6 8.4 6.6 11.4 12.4 5"/>',
  warn: '<path d="M8 2.8 14 13H2L8 2.8z"/><path d="M8 6.8v2.8"/><circle cx="8" cy="11.3" r=".4" fill="currentColor"/>',
  key: '<circle cx="5.4" cy="10.6" r="2.6"/><path d="M7.3 8.7 12.8 3.2M10.8 5.2l1.6 1.6M9.4 6.6l1.2 1.2"/>',
};
function icon(name, size = 16) {
  const t = document.createElement("template");
  t.innerHTML = '<svg viewBox="0 0 16 16" width="' + size + '" height="' + size + '" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">' + (ICONS[name] || "") + "</svg>";
  return t.content.firstChild;
}
function ico(name, color) { const d = document.createElement("span"); d.className = "ico"; d.style.background = color; d.append(icon(name, 14)); return d; }
// A row of a group: coloured icon, label, and whatever goes on the right (a switch, a badge, a chevron).
function row(iconName, color, label, right) {
  const r = document.createElement("div"); r.className = "r";
  const l = document.createElement("span"); l.className = "l"; l.textContent = label;
  r.append(ico(iconName, color), l, ...(right ? [right] : []));
  return r;
}
function sw(on, change) {
  const w = document.createElement("label"); w.className = "sw";
  const c = document.createElement("input"); c.type = "checkbox"; c.checked = !!on; c.onchange = () => change(c.checked);
  w.append(c, document.createElement("i")); return w;
}
function badge(ok, okText, noText) { const b = document.createElement("span"); b.className = "bd " + (ok ? "ok" : "no"); b.append(icon(ok ? "check" : "warn", 12), ok ? okText : noText); return b; }
function summary(id, iconName, color, label) {
  const s = $(id); s.innerHTML = ""; const r = row(iconName, color, label); s.append(...r.childNodes);
  const c = document.createElement("span"); c.className = "chev"; c.append(icon("chev", 13)); s.append(c);
}
let host = "";
let rtt = null;
async function send(m) {
  const t0 = performance.now();
  // No answer is not an endless wait: the extension's background may be suspended, the server may sit on a Touch ID prompt (up to 60 s).
  const slow = m.ui && !["status", "journal", "rules", "recordings"].includes(m.ui);
  let timer; const wait = new Promise((res) => { timer = setTimeout(() => res({ offline: true, noAnswer: true }), slow ? 70000 : 6000); });
  const r = await Promise.race([api.runtime.sendMessage(Object.assign({ ui: "status", host }, m)).catch(() => ({ offline: true, noAnswer: true })), wait]);
  clearTimeout(timer);
  if (!m.ui || m.ui === "status") rtt = Math.round(performance.now() - t0);
  return r;
}
function ago(t) {
  const s = Math.max(0, Math.round(Date.now() / 1000 - t));
  const n = s < 60 ? [s, ru ? "с" : "s"] : s < 3600 ? [Math.round(s / 60), ru ? "мин" : "min"] : s < 86400 ? [Math.round(s / 3600), ru ? "ч" : "h"] : [Math.round(s / 86400), ru ? "дн" : "d"];
  return n[0] + " " + n[1] + T.ago;
}
// The last thing done with the windows, in words.
function winText(w) {
  const at = new Date(w.t * 1000).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  const why = { "work ended": T.wEnded, stopped: T.wStopped, asked: T.wAsked, paused: T.wEnded }[w.why] || "";
  if (w.error) return T.wNoAx + " · " + at;
  if (w.tiled != null) return T.wTiled + " " + at;
  if (w.restored != null) return T.wBack + " " + at + (why ? " (" + why + ")" : "") + (w.keptMoved ? " · " + T.wKept : "");
  return at;
}
function diag(s) {
  const off = !s || s.offline, d = (s && s.diag) || {}, ev = api.runtime.getManifest().version;
  const rows = [[T.ext, ev]];
  if (off) rows.push([T.srv, T.off]);
  else {
    rows.push([T.srv, (s.version || "?") + (d.pid ? " · pid " + d.pid : "") + (d.mode && d.mode !== "hub" ? " · " + d.mode : "")]);
    if (s.version && s.version !== ev) rows.push(["⚠︎", T.mismatch]);
    if (rtt !== null) rows.push([T.resp, rtt + T.ms]);
    if (d.extensions !== undefined) rows.push([T.pages, String(d.extensions)]);
    rows.push([T.last, d.lastCall ? ago(d.lastCall) : T.never]);
    rows.push([T.pol, d.policyError ? "⚠︎ " + d.policyError : T.ok]);
    if (d.touchIDAvailable !== undefined) rows.push([T.tida, d.touchIDAvailable ? T.avail : T.nat]);
    if (s.confirmFields !== undefined) rows.push([T.ask, [s.confirmFields !== "off" ? T.askF[s.confirmFields] : "", s.confirmMoney ? T.askM : ""].filter(Boolean).join("; ") + (d.touchIDAvailable ? " · Touch ID" : " · " + T.macpw) || "—"]);
    if (d.windows) rows.push([T.win, winText(d.windows)]);
  }
  const box = $("diag"); box.innerHTML = "";
  for (const [k, v] of rows) {
    const r = document.createElement("div"); r.className = "row";
    const a = document.createElement("span"); a.textContent = k;
    const b = document.createElement("span"); b.textContent = v; if (v.startsWith("⚠︎") || k === "⚠︎") b.className = "warn";
    r.append(a, b); box.append(r);
  }
  if (off) { const h = document.createElement("p"); h.textContent = T.hint; box.append(h); }
  const c = document.createElement("button"); c.textContent = T.copy;
  c.onclick = async () => {
    const text = rows.map(([k, v]) => k + ": " + v).join("\n") + (d.policyPath ? "\npolicy.json: " + d.policyPath : "") + "\nSafari: " + navigator.userAgent;
    try { await navigator.clipboard.writeText(text); c.textContent = T.copied; } catch {}
  };
  box.append(c);
}
function draw(s) {
  try { drawInner(s); } catch (e) {
    $("state").textContent = (ru ? "Ошибка поп-апа: " : "Popup error: ") + (e && e.message || e);
    $("dot").className = "dot none";
  }
}
function drawInner(s) {
  const off = !s || s.offline, d = (s && s.diag) || {};
  $("moreT").textContent = T.gMore;
  summary("jds", "clock", "#5e5ce6", T.jn); summary("uds", "film", "#bf5af2", T.recs);
  summary("rds", "sliders", "#30a14e", T.rules); summary("dgs", "info", "#8e8e93", T.dg);
  // Whether this session is recorded (the pill starts or stops it for this session alone; the setting below is for every session).
  $("rec").style.display = !off && s.recording ? "" : "none";
  $("rec").innerHTML = ""; $("rec").append(icon("rec", 12), T.recNow.replace(/^●\s*/, ""));
  diag(s);
  const k = s && s.pauseKind, offAll = !!(s && s.paused && k === "all");
  // The dot: working, this task paused, Claude turned off, or no server. The state is always said in words too.
  $("dot").className = "dot " + (off ? "none" : offAll ? "off" : k === "session" ? "pause" : "on");
  $("state").textContent = off ? (s && s.noAnswer ? T.noAnswer : T.off) : k === "all" ? T.paused : k === "session" ? T.pausedTask : k === "stop" ? T.stopped : s.busy ? T.busy : T.on;
  $("hint").style.display = off ? "" : "none"; $("hint").textContent = off ? T.hint : "";
  // The switch is Claude on / off for every task (a pause for everyone). Pause and Stop of one task are on its pill only.
  const sw1 = $("onoff");
  $("onoffW").style.display = off ? "none" : "";
  sw1.checked = !offAll; sw1.setAttribute("aria-label", T.onoffAria); $("onoffW").title = offAll ? T.onHint : T.offHint;
  sw1.onchange = async () => { const want = sw1.checked; sw1.disabled = true; try { draw(await send({ ui: want ? "resume" : "pause" })); } finally { sw1.disabled = false; } };
  $("site").style.display = off || !host ? "none" : "";
  $("siteL").textContent = T.site; $("host").textContent = host;
  $("seg").innerHTML = ""; $("seg").setAttribute("role", "radiogroup");
  for (const r of ["allow", "ask", "block"]) {
    const e = document.createElement("span");
    e.textContent = T[r];
    if (!off && s.rule === r) e.className = "a " + r;
    e.setAttribute("role", "radio"); e.setAttribute("aria-checked", !off && s.rule === r ? "true" : "false"); e.tabIndex = 0;
    e.onclick = async () => draw(await send({ ui: "rule", rule: r }));
    e.onkeydown = (ev) => { if (ev.key === "Enter" || ev.key === " ") { ev.preventDefault(); e.click(); } };
    $("seg").append(e);
  }
  const box = $("groups"); box.innerHTML = "";
  const ft = $("ft"); ft.innerHTML = "";
  const v = document.createElement("span"); v.textContent = "v" + api.runtime.getManifest().version + (s && s.version && s.version !== api.runtime.getManifest().version ? " · ⚠︎ " + T.mismatch : s && s.version ? " · " + T.same : "");
  ft.append(v);
  if (off) return;
  const set = (key) => async (on) => draw(await send({ ui: "set", key, on }));
  const group = (title, rows) => { const t = document.createElement("div"); t.className = "gt"; t.textContent = title; const g = document.createElement("div"); g.className = "g"; g.append(...rows); box.append(t, g); };
  group(T.gProt, [row("finger", "#ff375f", T.tid, sw(s.touchID, set("touchID"))), row("eyeOff", "#0a84ff", T.red, sw(s.redact, set("redact")))]);
  group(T.gWork, [row("rec", "#ff3b30", T.recAll, sw(s.recordAll, set("recordAll")))]);
  // macOS permissions this extension uses: Accessibility (windows side by side, automatic) and Touch ID / the Mac password.
  const ax = row("hand", "#0a84ff", T.ax, badge(d.windowsAllowed, T.granted, T.noAccess));
  const perm = [ax];
  if (d.windowsAllowed === false) {
    ax.title = T.axWhy;
    const fix = document.createElement("div"); fix.className = "r";
    const why = document.createElement("span"); why.className = "l"; why.style.whiteSpace = "normal"; why.style.color = "var(--sub)"; why.style.fontSize = "11px"; why.style.padding = "4px 0 4px 32px"; why.textContent = T.axWhy;
    const b = document.createElement("button"); b.textContent = T.winOpen; b.onclick = () => send({ ui: "axSettings" });
    fix.append(why, b); perm.push(fix);
  }
  perm.push(row("key", "#8e8e93", T.tidp, badge(d.touchIDAvailable, T.avail, T.nat)));
  group(T.gPerm, perm);
}
(async () => {
  const [t] = await api.tabs.query({ active: true, currentWindow: true });
  try { host = new URL(t.url).hostname.toLowerCase(); } catch {}
  draw(await send({}));
})();
// While the popup is open (e.g. the person is turning on Accessibility in System Settings), the status follows: every 2 s
// and when the popup comes back into view. Only the header and groups are redrawn; open sections keep their content.
let refreshing = false; // a slow answer must not pile up more requests or draw over a newer state
async function refresh() { if (refreshing || document.visibilityState !== "visible") return; refreshing = true; try { draw(await send({})); } finally { refreshing = false; } }
setInterval(refresh, 2000);
document.addEventListener("visibilitychange", refresh);
$("jd").addEventListener("toggle", async () => {
  if (!$("jd").open) return;
  const r = await send({ ui: "journal", limit: 60 });
  const box = $("jl"); box.innerHTML = "";
  const list = (r && r.journal) || [];
  if (!list.length) { const p = document.createElement("p"); p.textContent = r && r.offline ? T.off : T.empty; box.append(p); }
  for (const e of list) box.append(journalRow(e, ru, true, (file) => send({ ui: "open", file })));
});
// Every site with its own rule; changing one here works like the switch above (allowing asks for Touch ID when it is on).
async function drawRules() {
  const r = await send({ ui: "rules" });
  const box = $("rl"); box.innerHTML = "";
  const rules = (r && r.rules) || {}, rows = [];
  for (const h of rules.blocked || []) rows.push([h, "block"]);
  for (const h of rules.confirm || []) if (!(rules.blocked || []).includes(h)) rows.push([h, "ask"]);
  if (rules.confirmAll) { const p = document.createElement("p"); p.textContent = T.askAll; box.append(p); }
  if (!rows.length) { const p = document.createElement("p"); p.textContent = r && r.offline ? T.off : T.noRules; box.append(p); }
  for (const [h, rule] of rows.sort()) {
    const row = document.createElement("div"); row.className = "lr";
    const n = document.createElement("span"); n.className = "n"; n.textContent = h;
    const sel = document.createElement("select");
    for (const k of ["allow", "ask", "block"]) { const o = document.createElement("option"); o.value = k; o.textContent = T[k]; o.selected = k === rule; sel.append(o); }
    sel.onchange = async () => { await send({ ui: "rule", rule: sel.value, host: h }); drawRules(); };
    row.append(n, sel); box.append(row);
  }
}
$("rd").addEventListener("toggle", () => { if ($("rd").open) drawRules(); });
async function drawRecs() {
  const r = await send({ ui: "recordings", limit: 50 });
  const box = $("ul"); box.innerHTML = "";
  const list = (r && r.recordings) || [];
  if (!list.length) { const p = document.createElement("p"); p.textContent = r && r.offline ? T.off : T.noRecs; box.append(p); }
  for (const f of list) {
    const row = document.createElement("div"); row.className = "lr";
    const m = /^(\d{4})-(\d\d)-(\d\d)_(\d\d)-(\d\d)-\d\d_(.+)\.mp4$/.exec(f.file);
    const n = document.createElement("span"); n.className = "n";
    n.textContent = m ? new Date(+m[1], m[2] - 1, +m[3], +m[4], +m[5]).toLocaleString(undefined, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) + " — " + m[6] : f.file;
    row.title = (f.size / 1048576).toFixed(1) + T.mb;
    const a = document.createElement("a"); a.className = "bt"; a.append(icon("play", 16)); a.title = T.openRec; a.setAttribute("aria-label", T.openRec); a.setAttribute("role", "button"); a.tabIndex = 0; a.onclick = () => send({ ui: "open", file: f.file });
    const sh = document.createElement("a"); sh.className = "bt"; sh.append(icon("share", 17)); sh.title = T.share + ": " + T.shareTip; sh.setAttribute("aria-label", T.share); sh.setAttribute("role", "button"); sh.tabIndex = 0; sh.onclick = () => send({ ui: "share", file: f.file });
    for (const x of [a, sh]) x.onkeydown = (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); x.click(); } };
    row.append(n, a, sh); box.append(row);
  }
  if (!(r && r.offline)) { const kp = document.createElement("p"); kp.textContent = T.keep; box.append(kp); }
  const fo = document.createElement("button"); fo.textContent = T.folder; fo.style.marginTop = "6px"; fo.onclick = () => send({ ui: "open" });
  box.append(fo);
}
$("ud").addEventListener("toggle", () => { if ($("ud").open) drawRecs(); });

// Safari sizes the popover to the page once and does not always follow later growth (diagnostics, the log), so the
// content could run past the bottom with no scroll bar. Give the page an explicit height: the content, at most 580 px
// and at most what fits on this screen below the toolbar; anything taller scrolls inside it.
(() => {
  const root = document.documentElement;
  const fit = () => {
    const cap = Math.max(240, Math.min(580, (screen.availHeight || 800) - 140));
    root.classList.add("fit");
    root.style.height = Math.min(cap, document.body.scrollHeight) + "px";
  };
  new ResizeObserver(fit).observe(document.body);
  fit();
})();
