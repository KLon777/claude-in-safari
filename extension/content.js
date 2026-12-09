// Claude for Safari — content script: page reading and input actions.
(() => {
  if (window.__claudeSafari) return;
  window.__claudeSafari = true;
  const api = typeof browser !== "undefined" ? browser : chrome;

  const byId = new Map();
  const ids = new WeakMap();
  let counter = 0;
  const refOf = (el) => {
    let id = ids.get(el);
    if (!id) { id = "ref_" + ++counter; ids.set(el, id); byId.set(id, el); }
    return id;
  };

  const INTERACTIVE = "a[href],button,input,select,textarea,summary,[role=button],[role=link],[role=checkbox],[role=tab],[role=menuitem],[role=option],[role=switch],[contenteditable=''],[contenteditable=true],[onclick],[tabindex]:not([tabindex='-1'])";

  function visible(el) {
    const r = el.getBoundingClientRect();
    if (r.width === 0 && r.height === 0) return false;
    const s = getComputedStyle(el);
    return s.visibility !== "hidden" && s.display !== "none" && s.opacity !== "0";
  }
  function roleOf(el) {
    const r = el.getAttribute("role");
    if (r) return r;
    const t = el.tagName.toLowerCase();
    if (t === "a") return "link";
    if (t === "input") return el.type === "checkbox" || el.type === "radio" ? el.type : el.type === "submit" || el.type === "button" ? "button" : "textbox";
    if (t === "textarea") return "textbox";
    if (t === "select") return "combobox";
    if (/^h[1-6]$/.test(t)) return "heading";
    return t;
  }
  function nameOf(el) {
    const s = el.getAttribute("aria-label") || el.getAttribute("placeholder") || el.getAttribute("alt") || el.getAttribute("title") || el.value && el.tagName !== "TEXTAREA" && el.type !== "password" && el.value || el.innerText || el.textContent || "";
    return s.replace(/\s+/g, " ").trim().slice(0, 100);
  }

  // Elements matching sel in the document, its open shadow roots and same-origin iframes.
  // shortcut: closed shadow roots and cross-origin frames are unreachable from here; frames are listed in `blocked`,
  // upgrade: all_frames content scripts with per-frame routing.
  function deepAll(root, sel, out, blocked) {
    out.push(...root.querySelectorAll(sel));
    for (const el of root.querySelectorAll("*")) {
      if (el.shadowRoot) deepAll(el.shadowRoot, sel, out, blocked);
      if (el.tagName === "IFRAME" || el.tagName === "FRAME") {
        let doc = null;
        try { doc = el.contentDocument; } catch {}
        if (doc) deepAll(doc, sel, out, blocked); else blocked.push(el);
      }
    }
    return out;
  }

  function activeEl() {
    let a = document.activeElement;
    for (;;) {
      const n = a && ((a.shadowRoot && a.shadowRoot.activeElement) || (a.contentDocument && a.contentDocument.activeElement));
      if (!n) return a;
      a = n;
    }
  }

  function pageText() {
    let t = document.body ? document.body.innerText : "";
    for (const f of document.querySelectorAll("iframe,frame")) {
      let d = null;
      try { d = f.contentDocument; } catch {}
      if (d && d.body) t += "\n[iframe " + (f.src || "") + "]\n" + d.body.innerText;
    }
    return t.slice(0, 100000);
  }

  function readPage(filter, query) {
    const lines = [];
    const q = (query || "").toLowerCase();
    const sel = filter === "all" ? INTERACTIVE + ",h1,h2,h3,h4,h5,h6,p,li,label,img[alt]" : INTERACTIVE;
    const blocked = [];
    for (const el of deepAll(document, sel, [], blocked)) {
      if (!visible(el)) continue;
      const role = roleOf(el), name = nameOf(el);
      if (q && !(role + " " + name + " " + (el.href || "")).toLowerCase().includes(q)) continue;
      const bits = [role, JSON.stringify(name), "[" + refOf(el) + "]"];
      if (el.href) bits.push("href=" + el.href);
      if (el.type) bits.push("type=" + el.type);
      if (el.checked) bits.push("checked");
      if (el.disabled) bits.push("disabled");
      lines.push(bits.join(" "));
      if (lines.length >= 1500) { lines.push("... truncated"); break; }
    }
    if (!q) for (const f of blocked) lines.push("iframe (cross-origin, not readable) src=" + (f.src || "about:blank"));
    return lines.join("\n");
  }

  // Safari's elementFromPoint also returns pointer-events:none elements, so Claude's own overlay (markHost, up while it works)
  // took every click by x,y and the policy check (field_kind) looked at the overlay instead of the page: skip it.
  function pointEl(x, y) {
    for (const e of document.elementsFromPoint(x, y)) if (!(markHost && e === markHost)) return e;
    return null;
  }
  function target(p) {
    if (p.ref) {
      const el = byId.get(p.ref);
      if (!el || !el.isConnected) throw new Error("Unknown or stale ref " + p.ref + " — call read_page again");
      return el;
    }
    if (typeof p.x === "number" && typeof p.y === "number") {
      const el = pointEl(p.x, p.y);
      if (!el) throw new Error("No element at " + p.x + "," + p.y);
      return el;
    }
    throw new Error("Provide ref or x,y");
  }

  // A name for the recording's caption that never carries what was typed: no field values.
  // Clicks and form submits made by a script (not by the person or real input): the server writes their names to the
  // action log after safari_eval / safari_eval_page, so a script's button presses are visible there.
  const scriptClicks = [];
  const noteScript = (e) => {
    if (e.isTrusted) return;
    try { scriptClicks.push({ t: Date.now(), n: (e.type === "submit" ? "form: " : "") + stepName(e.target) }); } catch (x) {}
    if (scriptClicks.length > 20) scriptClicks.shift();
  };
  document.addEventListener("click", noteScript, true);
  document.addEventListener("submit", noteScript, true);
  function stepName(el) {
    const f = /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName) || el.isContentEditable;
    const lab = f && el.labels && el.labels[0] ? el.labels[0].innerText : "";
    const s = el.getAttribute("aria-label") || el.getAttribute("alt") || el.getAttribute("title") || (f ? el.getAttribute("placeholder") || lab : el.innerText || el.textContent) || "";
    return s.replace(/\s+/g, " ").trim().slice(0, 60);
  }
  function click(p) {
    const el = target(p);
    const at = !p.ref && typeof p.x === "number"; // clicking a point: keep it, do not scroll
    if (!at) el.scrollIntoView({ block: "center", inline: "center" });
    const r = el.getBoundingClientRect();
    if (window === window.top) { // for the recording: what was hit and where (sent now: the click may load another page)
      const cx = at ? p.x : r.left + r.width / 2, cy = at ? p.y : r.top + r.height / 2;
      try { Promise.resolve(api.runtime.sendMessage({ cmd: "step", label: stepName(el), pt: [cx / innerWidth, cy / innerHeight] })).catch(() => {}); } catch (e) {}
    }
    const o = { bubbles: true, cancelable: true, view: el.ownerDocument.defaultView || window, clientX: at ? p.x : r.left + r.width / 2, clientY: at ? p.y : r.top + r.height / 2, button: 0 };
    const fire = (types, extra) => types.forEach((t) => el.dispatchEvent(new MouseEvent(t, { ...o, ...extra })));
    const what = roleOf(el) + " " + JSON.stringify(nameOf(el));
    const action = p.action || "left";
    if (action === "hover") {
      fire(["pointerover", "mouseover", "mouseenter", "mousemove"]);
      return "hovered " + what;
    }
    if (action === "right") {
      fire(["pointerdown", "mousedown"], { button: 2, buttons: 2 });
      fire(["pointerup", "mouseup", "contextmenu"], { button: 2 });
      return "right-clicked " + what;
    }
    const seen = watchReaction(el);
    fire(["pointerdown", "mousedown"]);
    if (el.focus) el.focus();
    seen.focus0 = document.activeElement; // our own focus() is not the page's reaction
    fire(["pointerup", "mouseup"]);
    // A point click keeps its coordinates, except on a link: Safari does not follow a link for a dispatched click event, el.click() does.
    const press = () => (at && !el.closest("a[href]") ? fire(["click"]) : el.click());
    press();
    if (action === "double") {
      press();
      fire(["dblclick"], { detail: 2 });
    }
    // Only a control is expected to react: a click on plain text that changes nothing is normal, not a sign of page protection.
    const control = !!el.closest("a,button,input,select,textarea,summary,label,[role],[onclick],[tabindex]") || getComputedStyle(el).cursor === "pointer";
    // A link to another page or a submit button: the page leaves a little after the reply (or opens a new tab), so silence is expected.
    const a = el.closest("a[href]");
    const leaves = !!(a && !/^javascript:/i.test(a.getAttribute("href")) && a.href.split("#")[0] !== location.href.split("#")[0]) ||
      !!(el.closest("form") && el.matches("button:not([type=button]):not([type=reset]),input[type=submit],input[type=image]"));
    return seen.result().then((reacted) => (action === "double" ? "double-clicked " : "clicked ") + what + (reacted || !control || leaves ? "" :
      ". The page showed no reaction in 0.4 s (address, content, focus and the control itself unchanged): a site with page protection may ignore synthetic clicks. Check with safari_screenshot; a real click is possible with safari_screen_point."));
  }
  // Did the page react to a click: address, any content change (not by this extension's own pill), focus, or the control's own state
  // (checkbox, open). Resolves true at the first sign, false after 0.4 s of silence. A navigation ends the page before this answers.
  function watchReaction(el) {
    const url0 = location.href, st0 = [el.checked, el.selected, el.open];
    let done, hit = false;
    const out = new Promise((res) => { done = res; });
    const mo = new MutationObserver((list) => {
      if (list.some((m) => !(markHost && (m.target === markHost || markHost.contains(m.target))))) finish(true);
    });
    try { mo.observe(document, { subtree: true, childList: true, attributes: true, characterData: true }); } catch (e) {}
    const w = { focus0: document.activeElement, result: () => out };
    const check = () => location.href !== url0 || document.activeElement !== w.focus0 || [el.checked, el.selected, el.open].some((v, i) => v !== st0[i]);
    function finish(v) { if (hit) return; hit = true; mo.disconnect(); clearInterval(poll); clearTimeout(end); done(v); }
    const poll = setInterval(() => { if (check()) finish(true); }, 50);
    const end = setTimeout(() => finish(check()), 400);
    return w;
  }

  function type(p) {
    const el = p.ref ? target(p) : activeEl();
    if (!el) throw new Error("No focused element");
    el.focus();
    if (p.clear) {
      if ("value" in el) { el.select && el.select(); } else { el.ownerDocument.execCommand("selectAll"); }
    }
    fieldNote(el);
    if (!el.ownerDocument.execCommand("insertText", false, p.text) && "value" in el) {
      const proto = el.tagName === "TEXTAREA" ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      const set = Object.getOwnPropertyDescriptor(proto, "value").set;
      set.call(el, (p.clear ? "" : el.value) + p.text);
      el.dispatchEvent(new Event("input", { bubbles: true }));
      el.dispatchEvent(new Event("change", { bubbles: true }));
    }
    return "typed " + p.text.length + " chars";
  }

  function key(p) {
    const el = activeEl() || document.body;
    const m = p.modifiers || [];
    const init = { key: p.key, bubbles: true, cancelable: true, ctrlKey: m.includes("ctrl"), shiftKey: m.includes("shift"), altKey: m.includes("alt"), metaKey: m.includes("meta") };
    el.dispatchEvent(new KeyboardEvent("keydown", init));
    el.dispatchEvent(new KeyboardEvent("keypress", init));
    if (p.key === "Enter" && !m.length && el.form && el.tagName === "INPUT") el.form.requestSubmit();
    el.dispatchEvent(new KeyboardEvent("keyup", init));
    return "pressed " + [...m, p.key].join("+");
  }

  function formInput(p) {
    const el = target(p);
    fieldNote(el);
    const v = p.value;
    if (el.tagName === "SELECT") {
      const i = [...el.options].findIndex((o) => o.value === String(v) || o.text.trim() === String(v));
      if (i < 0) throw new Error("No option " + JSON.stringify(v) + " in " + p.ref);
      el.selectedIndex = i;
      el.dispatchEvent(new Event("input", { bubbles: true }));
      el.dispatchEvent(new Event("change", { bubbles: true }));
      return "selected " + JSON.stringify(el.options[i].text.trim());
    }
    if (el.type === "checkbox" || el.type === "radio") {
      const want = v === true || v === "true";
      if (el.checked !== want) el.click(); // click so page handlers fire
      return (el.type) + " checked=" + el.checked;
    }
    el.focus();
    const proto = el.tagName === "TEXTAREA" ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, "value").set.call(el, String(v));
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
    return "set value (" + String(v).length + " chars)";
  }

  async function wait(p) {
    const end = Date.now() + Math.min(p.timeout || 10000, 30000);
    const ok = () => (p.text && pageText().includes(p.text)) || (p.selector && document.querySelector(p.selector));
    if (!p.text && !p.selector) throw new Error("Provide text or selector");
    while (Date.now() < end) {
      if (ok()) return "found";
      await new Promise((r) => setTimeout(r, 100));
    }
    throw new Error("Timed out waiting for " + (p.text ? JSON.stringify(p.text) : p.selector));
  }

  function scroll(p) {
    if (p.ref) { target(p).scrollIntoView({ block: "center" }); return "scrolled to " + p.ref; }
    window.scrollBy(p.dx || 0, p.dy || 0);
    return "scrollY=" + Math.round(window.scrollY);
  }

  // Window origin + browser chrome (toolbar, tab bar, sidebar) = where the page's top-left sits on screen.
  function screenPoint(p) {
    const left = window.screenX + (window.outerWidth - window.innerWidth);
    const top = window.screenY + (window.outerHeight - window.innerHeight);
    return { x: Math.round(left + p.x), y: Math.round(top + p.y), pageFocused: document.hasFocus() };
  }

  // Runs code in the page's own world (page-hook.js evaluates it) and gets the result back via postMessage.
  function evalPage(p) {
    return new Promise((resolve, reject) => {
      const id = "e" + Math.random().toString(36).slice(2);
      const onMsg = (e) => {
        const d = e.data;
        if (e.source !== window || !d || d.__claudeEval !== id) return;
        window.removeEventListener("message", onMsg);
        clearTimeout(timer);
        if (d.error) reject(new Error(d.error));
        else resolve({ value: d.json === undefined ? null : JSON.parse(d.json) });
      };
      const timer = setTimeout(() => {
        window.removeEventListener("message", onMsg);
        reject(new Error("No result from the page: page-hook.js is not active here (reload the tab), or the code did not finish in time."));
      }, Math.min(p.timeout || 10000, 30000));
      window.addEventListener("message", onMsg);
      window.postMessage({ __claudeEvalReq: 1, id, code: p.code }, "*");
    });
  }

  function captured(kind, p) {
    const b = window.__claudeBuf;
    if (!b) throw new Error("Capture is not active on this page: reload the tab (it records only pages loaded after the extension started).");
    let rows = b[kind];
    if (p.level) rows = rows.filter((r) => r.level === p.level);
    if (p.filter) { const q = p.filter.toLowerCase(); rows = rows.filter((r) => JSON.stringify(r).toLowerCase().includes(q)); }
    if (p.clear) b[kind] = [];
    return rows.slice(-(p.limit || 100)).map((r) => ({ ...r, t: new Date(r.t).toISOString().slice(11, 23) }));
  }

  // ---- safari_snapshot: a compact accessibility-style tree; interactive nodes carry refs usable by click/type/form_input ----
  const SNAP_SKIP = new Set(["SCRIPT", "STYLE", "NOSCRIPT", "TEMPLATE", "HEAD", "META", "LINK", "SVG", "CANVAS"]);
  const LANDMARK = { NAV: "navigation", MAIN: "main", HEADER: "banner", FOOTER: "contentinfo", ASIDE: "complementary", FORM: "form", ARTICLE: "article", UL: "list", OL: "list", LI: "listitem", TABLE: "table", TR: "row", TD: "cell", TH: "columnheader", DIALOG: "dialog", IMG: "img", HR: "separator" };
  function snapHidden(el) {
    if (el.hidden || el.getAttribute("aria-hidden") === "true") return true;
    const s = getComputedStyle(el);
    return s.display === "none" || s.visibility === "hidden";
  }
  function snapKids(el) {
    if (el.shadowRoot) return [...el.shadowRoot.children];
    if (el.tagName === "IFRAME" || el.tagName === "FRAME") {
      try { return el.contentDocument && el.contentDocument.body ? [el.contentDocument.body] : []; } catch { return []; }
    }
    return [...el.childNodes];
  }
  function snapshot(p) {
    const root = p.ref ? target({ ref: p.ref }) : document.body;
    if (!root) throw new Error("The page has no body yet");
    const max = Math.min(p.limit || 1500, 4000);
    const out = [];
    let truncated = false;
    const emit = (depth, s) => { if (out.length >= max) { truncated = true; return false; } out.push("  ".repeat(depth) + "- " + s); return true; };
    function walk(node, depth) {
      if (truncated) return;
      if (node.nodeType === 3) {
        const t = node.nodeValue.replace(/\s+/g, " ").trim();
        if (t) emit(depth, "text " + JSON.stringify(t.slice(0, 200)));
        return;
      }
      if (node.nodeType !== 1 || SNAP_SKIP.has(node.tagName.toUpperCase())) return;
      const fileInput = node.tagName === "INPUT" && node.type === "file";
      if (snapHidden(node) && !fileInput) return;
      const interactive = node.matches(INTERACTIVE);
      const isHeading = /^H[1-6]$/.test(node.tagName);
      const role = node.getAttribute("role") || LANDMARK[node.tagName] || "";
      if (interactive || isHeading || node.tagName === "IMG") {
        if (interactive && !fileInput && !visible(node)) return;
        const bits = [roleOf(node)];
        const name = nameOf(node);
        if (name) bits.push(JSON.stringify(name));
        if (isHeading) bits.push("level=" + node.tagName[1]);
        if (interactive) bits.push("[" + refOf(node) + "]");
        if (node.href) bits.push("href=" + node.href);
        if (node.type && node.tagName === "INPUT") bits.push("type=" + node.type);
        if (fileInput && !visible(node)) bits.push("hidden");
        if (node.checked) bits.push("checked");
        if (node.disabled) bits.push("disabled");
        const ex = node.getAttribute("aria-expanded"); if (ex) bits.push("expanded=" + ex);
        const se = node.getAttribute("aria-selected"); if (se === "true") bits.push("selected");
        emit(depth, bits.join(" "));
        return; // the name already holds the text of an interactive element or heading
      }
      let d = depth;
      if (role) { const n = node.getAttribute("aria-label"); if (!emit(depth, role + (n ? " " + JSON.stringify(n) : ""))) return; d = depth + 1; }
      for (const k of snapKids(node)) walk(k, d);
    }
    walk(root, 0);
    if (truncated) out.push("... truncated (pass ref to snapshot a part, or a larger limit)");
    return { url: location.href, title: document.title, tree: out.join("\n") };
  }

  // ---- safari_reader: the main article of the page as markdown-like text (own heuristic, not Safari's Reader) ----
  const READER_BAD = /comment|footer|footnote|sidebar|\baside\b|nav|menu|promo|advert|\bads?\b|banner|cookie|share|related|breadcrumb|social|popup|modal|newsletter|subscribe|toolbar/i;
  const READER_DROP = new Set(["SCRIPT", "STYLE", "NOSCRIPT", "TEMPLATE", "NAV", "FOOTER", "ASIDE", "FORM", "BUTTON", "SELECT", "INPUT", "TEXTAREA", "IFRAME", "SVG", "CANVAS", "VIDEO", "AUDIO", "DIALOG"]);
  function readerBad(el) { return READER_BAD.test((el.id || "") + " " + (typeof el.className === "string" ? el.className : "")); }
  function readerInline(el) {
    let s = "";
    for (const n of el.childNodes) {
      if (n.nodeType === 3) { s += n.nodeValue.replace(/\s+/g, " "); continue; }
      if (n.nodeType !== 1 || READER_DROP.has(n.tagName.toUpperCase()) || snapHidden(n)) continue;
      const t = n.tagName;
      const inner = readerInline(n);
      if (t === "A" && n.href && inner.trim()) s += "[" + inner.trim() + "](" + n.href + ")";
      else if (t === "STRONG" || t === "B") s += inner.trim() ? "**" + inner.trim() + "**" : "";
      else if (t === "EM" || t === "I") s += inner.trim() ? "*" + inner.trim() + "*" : "";
      else if (t === "CODE") s += "`" + inner + "`";
      else if (t === "BR") s += "\n";
      else if (t === "IMG") { const a = n.getAttribute("alt"); if (a) s += "![" + a + "](" + n.src + ")"; }
      else s += inner;
    }
    return s;
  }
  function readerBlocks(el, out) {
    for (const n of el.children) {
      if (READER_DROP.has(n.tagName.toUpperCase()) || snapHidden(n) || readerBad(n)) continue;
      const t = n.tagName;
      if (/^H[1-6]$/.test(t)) { const x = readerInline(n).trim(); if (x) out.push("#".repeat(+t[1]) + " " + x); }
      else if (t === "P") { const x = readerInline(n).replace(/[ \t]+/g, " ").trim(); if (x) out.push(x); }
      else if (t === "PRE") out.push("```\n" + n.innerText.replace(/\n+$/, "") + "\n```");
      else if (t === "BLOCKQUOTE") { const x = readerInline(n).trim(); if (x) out.push(x.split("\n").map((l) => "> " + l).join("\n")); }
      else if (t === "UL" || t === "OL") {
        let i = 0;
        const items = [...n.children].filter((li) => li.tagName === "LI").map((li) => (t === "OL" ? ++i + ". " : "- ") + readerInline(li).replace(/\s+/g, " ").trim()).filter((l) => l.length > 2);
        if (items.length) out.push(items.join("\n"));
      } else if (t === "TABLE") {
        const rows = [...n.querySelectorAll("tr")].map((tr) => [...tr.children].map((c) => c.innerText.replace(/\s+/g, " ").trim()).join(" | ")).filter(Boolean);
        if (rows.length) out.push(rows.join("\n"));
      } else if (t === "FIGURE") { const x = readerInline(n).trim(); if (x) out.push(x); }
      else readerBlocks(n, out);
    }
  }
  function reader() {
    // Score every container by the paragraph text under it (parent full, grandparent half), minus link-heavy and "bad" ones.
    const scores = new Map();
    for (const para of document.querySelectorAll("p, pre, li")) {
      if (snapHidden(para)) continue;
      const len = para.innerText.trim().length;
      if (len < 40) continue;
      const links = [...para.querySelectorAll("a")].reduce((a, x) => a + x.innerText.length, 0);
      const pts = Math.max(0, len - links * 1.5);
      for (const [el, k] of [[para.parentElement, 1], [para.parentElement && para.parentElement.parentElement, 0.5]]) {
        if (!el || el === document.body || el === document.documentElement) continue;
        scores.set(el, (scores.get(el) || 0) + pts * k);
      }
    }
    let best = null, top = 0;
    for (const [el, sc0] of scores) {
      const sc = readerBad(el) ? sc0 * 0.2 : sc0;
      if (sc > top) { top = sc; best = el; }
    }
    const art = document.querySelector("article, main, [role=main]");
    if (art && (!best || (scores.get(art) || art.innerText.length / 4) >= top * 0.6)) best = art;
    const meta = (n) => { const m = document.querySelector('meta[name="' + n + '"],meta[property="' + n + '"]'); return m ? m.content : ""; };
    const head = { url: location.href, title: meta("og:title") || document.title, byline: meta("author") || (document.querySelector("[rel=author]") || {}).innerText || "", published: meta("article:published_time") || meta("date") || "" };
    if (!best || top < 80) {
      const text = (document.body ? document.body.innerText : "").slice(0, 80000);
      return { ...head, fallback: true, note: "No article-like block found; this is the page's plain text.", length: text.length, text };
    }
    const out = [];
    if (!best.querySelector("h1")) out.push("# " + head.title);
    readerBlocks(best, out);
    const text = out.join("\n\n").slice(0, 80000);
    return { ...head, length: text.length, text };
  }

  // ---- safari_upload_file: files arrive as base64 from the server (which read them from disk after the user confirmed) ----
  // Sites hide the real <input type=file> behind a button, label or menu item (GitHub, Google, most uploaders): follow label/for/aria-controls, then
  // look inside the element and its nearest containers, then fall back to the page's only file input.
  function findFileInput(el) {
    const isFile = (n) => n && n.tagName === "INPUT" && n.type === "file";
    if (isFile(el)) return { input: el, via: "" };
    const lab = el.closest && el.closest("label");
    if (lab && isFile(lab.control)) return { input: lab.control, via: "via its label" };
    const ctl = el.getAttribute && el.getAttribute("aria-controls");
    if (ctl) { const c = document.getElementById(ctl); if (isFile(c)) return { input: c, via: "via aria-controls" }; if (c && c.querySelector) { const i = c.querySelector("input[type=file]"); if (i) return { input: i, via: "via aria-controls" }; } }
    const inner = el.querySelector && el.querySelector("input[type=file]");
    if (inner) return { input: inner, via: inner.getBoundingClientRect().width ? "" : "hidden input inside the element" };
    let up = el.parentElement;
    for (let i = 0; up && i < 4; i++, up = up.parentElement) {
      const list = up.querySelectorAll("input[type=file]");
      if (list.length === 1) return { input: list[0], via: "hidden input next to the element" };
      if (list.length > 1) break;
    }
    const all = document.querySelectorAll("input[type=file]");
    if (all.length === 1) return { input: all[0], via: "the only file input on the page" };
    return null;
  }
  function uploadFile(p) {
    const el = target(p);
    const files = (p.files || []).map((f) => {
      const bin = atob(f.data), u8 = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
      return new File([u8], f.name, { type: f.mime || "application/octet-stream" });
    });
    if (!files.length) throw new Error("No files");
    const dt = new DataTransfer();
    for (const f of files) dt.items.add(f);
    const names = files.map((f) => f.name).join(", ");
    const found = findFileInput(el);
    const input = found && found.input;
    if (input) {
      if (files.length > 1 && !input.multiple) throw new Error("This file input accepts one file only");
      input.files = dt.files;
      input.dispatchEvent(new Event("input", { bubbles: true }));
      input.dispatchEvent(new Event("change", { bubbles: true }));
      return "attached " + names + " to the file input" + (found.via ? " (" + found.via + ")" : "");
    }
    const r = el.getBoundingClientRect();
    for (const type of ["dragenter", "dragover", "drop"]) {
      el.dispatchEvent(dragEvent(type, el, { x: r.left + r.width / 2, y: r.top + r.height / 2 }, dt));
    }
    return "dropped " + names + " on " + roleOf(el) + " " + JSON.stringify(nameOf(el));
  }

  // ---- safari_drag: HTML5 drag events plus pointer/mouse moves, so both native drag and library-based (sortable, sliders) targets react ----
  function dragEvent(type, el, pt, dt) {
    const init = { bubbles: true, cancelable: true, composed: true, view: el.ownerDocument.defaultView || window, clientX: pt.x, clientY: pt.y, dataTransfer: dt };
    let ev;
    try { ev = new DragEvent(type, init); } catch { ev = new MouseEvent(type, init); }
    if (!ev.dataTransfer) { try { Object.defineProperty(ev, "dataTransfer", { value: dt }); } catch {} }
    return ev;
  }
  async function drag(p) {
    const from = target({ ref: p.ref, x: p.x, y: p.y });
    const to = target({ ref: p.toRef, x: p.toX, y: p.toY });
    const center = (el, atPoint, x, y) => {
      if (atPoint) return { x, y };
      el.scrollIntoView({ block: "center", inline: "center" });
      const r = el.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    };
    const A = center(from, !p.ref && typeof p.x === "number", p.x, p.y);
    const B = center(to, !p.toRef && typeof p.toX === "number", p.toX, p.toY);
    const steps = Math.max(2, Math.min(p.steps || 8, 40));
    const dt = new DataTransfer();
    const mouse = (type, el, pt, extra) => el.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, composed: true, view: window, clientX: pt.x, clientY: pt.y, button: 0, buttons: type.endsWith("up") ? 0 : 1, ...extra }));
    const ptr = (type, el, pt) => { try { el.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, composed: true, clientX: pt.x, clientY: pt.y, pointerId: 1, pointerType: "mouse", isPrimary: true, buttons: type.endsWith("up") ? 0 : 1 })); } catch {} };
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    ptr("pointerdown", from, A); mouse("mousedown", from, A);
    from.dispatchEvent(dragEvent("dragstart", from, A, dt));
    let last = from;
    for (let i = 1; i <= steps; i++) {
      const pt = { x: A.x + ((B.x - A.x) * i) / steps, y: A.y + ((B.y - A.y) * i) / steps };
      const under = i === steps ? to : pointEl(pt.x, pt.y) || to;
      ptr("pointermove", under, pt); mouse("mousemove", under, pt);
      from.dispatchEvent(dragEvent("drag", from, pt, dt));
      if (under !== last) { last.dispatchEvent(dragEvent("dragleave", last, pt, dt)); under.dispatchEvent(dragEvent("dragenter", under, pt, dt)); last = under; }
      under.dispatchEvent(dragEvent("dragover", under, pt, dt));
      await wait(12);
    }
    to.dispatchEvent(dragEvent("drop", to, B, dt));
    from.dispatchEvent(dragEvent("dragend", from, B, dt));
    ptr("pointerup", to, B); mouse("mouseup", to, B);
    return "dragged " + roleOf(from) + " " + JSON.stringify(nameOf(from)) + " -> " + roleOf(to) + " " + JSON.stringify(nameOf(to));
  }

  // ---- safari_dialog: page-hook.js does the interception, this relays the setting and reads what was recorded ----
  function dialogCmd(p) {
    const a = p.action || "list";
    if (a === "list") {
      const b = window.__claudeBuf;
      if (!b) throw new Error("Capture is not active on this page: reload the tab.");
      const rows = b.dialog.map((r) => ({ ...r, t: new Date(r.t).toISOString().slice(11, 23) }));
      if (p.clear) b.dialog = [];
      return rows;
    }
    if (a === "intercept") {
      const mode = p.mode === "accept" ? "accept" : "dismiss";
      window.postMessage({ __claudeDialogCfg: 1, mode, promptText: p.promptText }, "*");
      return "intercepting dialogs on this page (" + mode + "); they are recorded, not shown. Resets when the page reloads.";
    }
    if (a === "native") { window.postMessage({ __claudeDialogCfg: 1, mode: "native" }, "*"); return "dialogs are native again"; }
    throw new Error("action must be list, intercept or native");
  }

  // ---- safari_screenshot_element: the background page captures the viewport and crops to this rectangle ----
  function elementRect(p) {
    if (p.__frame) throw new Error("screenshot_element works on the top page only");
    const el = target({ ref: p.ref });
    el.scrollIntoView({ block: "center", inline: "center" });
    const r = el.getBoundingClientRect();
    return { x: r.left, y: r.top, w: r.width, h: r.height, vw: window.innerWidth, vh: window.innerHeight };
  }

  // ---- indicator: while Claude works on this tab, a soft glowing frame and a small frosted pill show it ----
  // The overlay lives in a closed shadow root on <html>, ignores the mouse, and is hidden while screenshots/OCR are taken.
  let markHost = null, markTimer = 0;
  const MARK_CSS =
    ":host{all:initial}" +
    ".w{position:fixed;inset:0;opacity:0;transition:opacity .35s ease}.w.on{opacity:1}" +
    // frame: a band of frosted glass around the page, like macOS materials: it blurs and saturates what is under it.
    // Its inner edge is rounded like a window corner: the mask is the whole viewport minus a rounded rectangle built from
    // two crossing bars and four corner discs (--p: band width, --r: corner radius).
    ".f{--p:9px;--r:26px;position:fixed;inset:0;-webkit-backdrop-filter:blur(16px) saturate(190%) brightness(1.06);backdrop-filter:blur(16px) saturate(190%) brightness(1.06);" +
    "background:linear-gradient(135deg,rgba(255,255,255,.42),rgba(255,255,255,.12) 40%,rgba(255,236,222,.20));" +
    "--d:radial-gradient(circle closest-side,#000 calc(100% - .5px),transparent);" +
    "mask:linear-gradient(#000 0 0),linear-gradient(#000 0 0),linear-gradient(#000 0 0),var(--d),var(--d),var(--d),var(--d);" +
    "mask-size:100% 100%,calc(100% - 2*var(--p)) calc(100% - 2*var(--p) - 2*var(--r)),calc(100% - 2*var(--p) - 2*var(--r)) calc(100% - 2*var(--p)),calc(2*var(--r)) calc(2*var(--r)),calc(2*var(--r)) calc(2*var(--r)),calc(2*var(--r)) calc(2*var(--r)),calc(2*var(--r)) calc(2*var(--r));" +
    "mask-position:0 0,var(--p) calc(var(--p) + var(--r)),calc(var(--p) + var(--r)) var(--p),var(--p) var(--p),calc(100% - var(--p)) var(--p),var(--p) calc(100% - var(--p)),calc(100% - var(--p)) calc(100% - var(--p));" +
    "mask-repeat:no-repeat;mask-composite:exclude,add,add,add,add,add}" +
    // inner edge: hairline highlight, soft shadow onto the page and a warm glow that breathes slowly
    ".h{position:fixed;inset:9px;border-radius:26px;box-shadow:0 0 0 1px rgba(255,255,255,.7),0 1px 14px rgba(40,20,10,.20),inset 0 0 18px rgba(232,135,95,.22);animation:glow 2.8s ease-in-out infinite}" +
    // pill: the same glass at the bottom centre, with three pulsing dots
    ".p{position:fixed;left:50%;bottom:28px;transform:translate(-50%,8px);display:flex;align-items:center;gap:10px;padding:11px 18px 11px 15px;border-radius:999px;" +
    "font:500 14px/1 -apple-system,BlinkMacSystemFont,system-ui,sans-serif;letter-spacing:.01em;color:#2b1d16;" +
    "background:linear-gradient(135deg,rgba(255,255,255,.62),rgba(255,248,242,.38));-webkit-backdrop-filter:blur(18px) saturate(190%);backdrop-filter:blur(18px) saturate(190%);" +
    "box-shadow:inset 0 1px 0 rgba(255,255,255,.8),inset 0 0 0 1px rgba(255,255,255,.35),0 8px 28px rgba(40,20,10,.20),0 1px 3px rgba(40,20,10,.12);" +
    "transition:transform .4s cubic-bezier(.2,.8,.2,1)}" +
    ".w.on .p{transform:translate(-50%,0)}" +
    ".d{display:flex;gap:3px}.d i{width:6px;height:6px;border-radius:50%;background:#e8875f;animation:dot 1.2s ease-in-out infinite}" +
    ".d i:nth-child(2){animation-delay:.15s;background:#ec9a5c}.d i:nth-child(3){animation-delay:.3s;background:#f2b35a}" +
    "@media(prefers-color-scheme:dark){" +
    ".f{background:linear-gradient(135deg,rgba(255,255,255,.16),rgba(255,255,255,.04) 40%,rgba(255,200,170,.07));-webkit-backdrop-filter:blur(14px) saturate(170%) brightness(.9);backdrop-filter:blur(14px) saturate(170%) brightness(.9)}" +
    ".h{box-shadow:0 0 0 1px rgba(255,255,255,.22),0 1px 14px rgba(0,0,0,.45),inset 0 0 18px rgba(232,135,95,.24)}" +
    ".p{color:#f6ece6;background:linear-gradient(135deg,rgba(70,58,52,.62),rgba(40,32,28,.48));box-shadow:inset 0 1px 0 rgba(255,255,255,.18),inset 0 0 0 1px rgba(255,255,255,.10),0 8px 28px rgba(0,0,0,.45)}}" +
    "@keyframes glow{50%{box-shadow:0 0 0 1px rgba(255,255,255,.7),0 1px 14px rgba(40,20,10,.20),inset 0 0 26px rgba(242,160,90,.34)}}" +
    "@keyframes dot{0%,80%,100%{transform:scale(.6);opacity:.5}40%{transform:scale(1);opacity:1}}" +
    "@media(prefers-reduced-motion:reduce){.h,.d i{animation:none}}";
  // The pill is also a control: a pause button, a ▾ menu with the site rule, Touch ID and masking, and keys
  // (before Claude starts after a quiet spell: a 5 s countdown, Enter starts now, Space holds it, Esc cancels; while it works: Space pauses,
  // Esc is the emergency stop). Only real input from the person counts (event.isTrusted): Claude's own clicks and keys are
  // synthetic, and the background forwards the pill's requests flagged "strict", so loosening anything from here always asks for Touch ID.
  // Action journal rows (the same in content.js and popup.js): a label per tool, a safe detail, the outcome.
  function actLabels(ru) {
    return ru
      ? { navigate: "Переход", new_tab: "Новая вкладка", close_tab: "Закрыл вкладку", activate_tab: "Переключил вкладку", tabs: "Список вкладок",
          click: "Клик", type: "Ввод текста", key: "Клавиша", form_input: "Поле формы", scroll: "Прокрутка", drag: "Перетаскивание",
          read_page: "Прочитал страницу", snapshot: "Прочитал страницу", get_text: "Прочитал текст", reader: "Прочитал статью", wait: "Ожидание",
          screenshot: "Скриншот", fullpage_screenshot: "Скриншот страницы", screenshot_element: "Скриншот элемента", ocr: "Распознал текст",
          eval: "Выполнил код", eval_page: "Выполнил код", cookies: "Cookies", storage: "Хранилище", upload_file: "Загрузил файл",
          history: "Назад/вперёд", console: "Консоль", network: "Сеть", dialog: "Диалоги", guide: "Инструкция", save_pdf: "Сохранил PDF", resize: "Размер окна",
          frames: "Фреймы", screen_point: "Координаты", pause: "Вы: пауза", resume: "Вы: возобновить",
          "rule allow": "Вы: сайт разрешён", "rule ask": "Вы: спрашивать", "rule block": "Вы: сайт запрещён",
          "touchID on": "Вы: Touch ID вкл", "touchID off": "Вы: Touch ID выкл", "redact on": "Вы: скрытие вкл", "redact off": "Вы: скрытие выкл", "record on": "Вы: запись сессии вкл", "record off": "Вы: запись сессии выкл", "recordAll on": "Вы: запись всех сессий вкл", "recordAll off": "Вы: запись всех сессий выкл",
          ok: "", denied: "отказано", paused: "на паузе", cancelled: "отменено", error: "ошибка", user: "", chars: " симв." }
      : { navigate: "Navigate", new_tab: "New tab", close_tab: "Closed tab", activate_tab: "Switched tab", tabs: "Listed tabs",
          click: "Click", type: "Typed", key: "Key", form_input: "Form field", scroll: "Scroll", drag: "Drag",
          read_page: "Read page", snapshot: "Read page", get_text: "Read text", reader: "Read article", wait: "Wait",
          screenshot: "Screenshot", fullpage_screenshot: "Full-page screenshot", screenshot_element: "Element screenshot", ocr: "OCR",
          eval: "Ran code", eval_page: "Ran code", cookies: "Cookies", storage: "Storage", upload_file: "Uploaded file",
          history: "Back/forward", console: "Console", network: "Network", dialog: "Dialogs", guide: "Guide", save_pdf: "Saved PDF", resize: "Window size",
          frames: "Frames", screen_point: "Screen point", pause: "You: pause", resume: "You: resume",
          "rule allow": "You: site allowed", "rule ask": "You: ask", "rule block": "You: site blocked",
          "touchID on": "You: Touch ID on", "touchID off": "You: Touch ID off", "redact on": "You: masking on", "redact off": "You: masking off", "record on": "You: session recording on", "record off": "You: session recording off", "recordAll on": "You: record every session on", "recordAll off": "You: record every session off",
          ok: "", denied: "refused", paused: "paused", cancelled: "cancelled", error: "error", user: "", chars: " chars" };
  }
  function journalRow(e, ru, withHost, onOpen) {
    const L = actLabels(ru);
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
  const PILL_CSS =
    ".p{pointer-events:auto}" +
    // The status text has a fixed width: a new step never pushes the buttons around (or under the pointer), it fades in.
    ".p .tx{display:inline-block;width:250px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;vertical-align:middle}" +
    ".p b{font-weight:500;font-variant-numeric:tabular-nums}" +
    ".p button{all:unset;cursor:pointer;font:500 12px/1 -apple-system,BlinkMacSystemFont,system-ui,sans-serif;padding:5px 9px;border-radius:999px;background:rgba(0,0,0,.07);color:inherit}" +
    ".p button:hover{background:rgba(0,0,0,.13)}" +
    // pill buttons: tinted glass to match the pill (the popup uses solid fills): orange pause, green resume, blue start
    ".p button.pb{--c:232,120,0;display:inline-flex;align-items:center;justify-content:center;gap:7px;min-width:118px;height:26px;padding:0 13px;box-sizing:border-box;font-weight:600;" +
    "color:rgb(var(--c));background:rgba(var(--c),.14);box-shadow:inset 0 0 0 1px rgba(var(--c),.30);transition:background .15s,transform .1s}" +
    ".p button.pb:hover{background:rgba(var(--c),.22)}.p button.pb:active{transform:scale(.97)}.p button.pb.res{--c:36,160,70}.p button.pb.go{--c:10,110,230}.p button.pb.stop{--c:229,53,43;min-width:0}" +
    "@media(prefers-color-scheme:dark){.p button.pb{--c:255,170,60}.p button.pb.res{--c:80,220,120}.p button.pb.go{--c:100,170,255}}" +
    ".ic{width:10px;height:10px;flex:none;background:currentColor}.ic.pa{background:linear-gradient(90deg,currentColor 0 34%,transparent 34% 66%,currentColor 66%)}.ic.pl{clip-path:polygon(8% 0,100% 50%,8% 100%)}" +
    // ▾ menu: a macOS menu: rows with a check column, a label and a grey shortcut on the right, accent highlight on hover
    ".m{position:absolute;bottom:calc(100% + 10px);right:0;width:272px;padding:5px;border-radius:12px;display:none;box-sizing:border-box;" +
    "background:rgba(246,243,240,.80);-webkit-backdrop-filter:blur(30px) saturate(190%);backdrop-filter:blur(30px) saturate(190%);" +
    "box-shadow:inset 0 0 0 .5px rgba(255,255,255,.6),0 0 0 .5px rgba(0,0,0,.12),0 12px 36px rgba(0,0,0,.22);font:13px/1 -apple-system,BlinkMacSystemFont,system-ui,sans-serif;color:#1d1d1f;text-align:left}" +
    ".m.open{display:block}" +
    ".mi{display:flex;align-items:center;height:24px;padding:0 9px 0 4px;border-radius:6px;cursor:default;white-space:nowrap}" +
    ".mi .ck{width:20px;height:14px;flex:none;display:flex;align-items:center;justify-content:center;font-size:12px}.mi .ck svg,.mi .sc svg{display:block}.mi .sc svg{width:11px;height:11px}.mi .lb{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis}.mi .sc{flex:none;margin-left:12px;opacity:.45;display:flex;align-items:center}" +
    ".mi.rec .ck{color:#e5352b}.mi.rec:hover .ck{color:#fff}" +
    ".rd{display:none;width:8px;height:8px;border-radius:50%;background:#ff3b30;box-shadow:0 0 0 3px rgba(255,59,48,.18);flex:none;animation:rdp 1.6s ease-in-out infinite}.rd.on{display:block}" +
    "@keyframes rdp{50%{opacity:.45}}" +
    ".mi:hover{background:#0a84ff;color:#fff}.mi:hover .sc{opacity:.8}.mi.red{color:#e5352b}.mi.red:hover{color:#fff;background:#e5352b}" +
    ".ms{height:1px;margin:5px 10px;background:rgba(0,0,0,.1)}.mh{padding:6px 10px 4px 22px;font-size:11px;font-weight:600;opacity:.5;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}" +
    ".jl{max-height:220px;overflow:auto;padding:0 8px 4px 10px}.jl p{margin:6px 0;opacity:.6;font-size:12px}" +
    ".jr{display:flex;gap:8px;padding:3px 0;font-size:12px;line-height:1.35;border-bottom:1px solid rgba(142,142,147,.16)}.jt{opacity:.6;flex:none;font-variant-numeric:tabular-nums}.jw{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.jo{flex:none;font-size:11px;font-weight:600}.jr.denied .jo,.jr.error .jo{color:#ff453a}.jr.paused .jo,.jr.cancelled .jo{color:#ff9f0a}.jr.user .jw{color:#0a84ff}.jv{flex:none;font-size:11px;color:#0a84ff;cursor:pointer;font-variant-numeric:tabular-nums}" +
    "@media(prefers-color-scheme:dark){.p button{background:rgba(255,255,255,.12)}.p button:hover{background:rgba(255,255,255,.2)}" +
    ".m{background:rgba(40,40,42,.78);color:#f5f5f7;box-shadow:inset 0 0 0 .5px rgba(255,255,255,.18),0 0 0 .5px rgba(0,0,0,.5),0 12px 36px rgba(0,0,0,.5)}.ms{background:rgba(255,255,255,.12)}.mi.red{color:#ff6961}}" +
    // Adaptive: the window can be narrow (side by side with the Claude app, or resized): the pill and its menu shrink with it, the buttons lose their padding, at the very narrowest the status text gives way.
    "@media(max-width:640px){.p{max-width:calc(100vw - 20px);bottom:16px;gap:8px;padding:9px 12px 9px 11px}.p .tx{width:min(250px,calc(100vw - 300px));min-width:90px}.m{width:min(272px,calc(100vw - 24px))}}" +
    "@media(max-width:460px){.p .tx{width:min(180px,calc(100vw - 250px));min-width:64px}.p button.pb{min-width:0;padding:0 9px;gap:5px}}" +
    "@media(max-width:340px){.p{font-size:12px}.p .tx{display:none}}";
  const RU = (navigator.language || "").toLowerCase().startsWith("ru");
  const PT = RU
    ? { work: "Claude работает в этой вкладке", paused: "Пауза — Claude ждёт вас", end: "Остановить", stopped: "Задача остановлена", expired: "Пауза истекла — задача остановлена", start: (n) => "Claude начнёт через ", sec: " с",
        now: "Начать", pause: "Пауза", resume: "Возобновить", allow: "Разрешён", ask: "Спрашивать", block: "Запрещён",
        tid: "Touch ID для подтверждений", red: "Скрытие личных данных", jn: "Журнал действий", back: "Журнал действий", site: "Этот сайт", stop: "Экстренная остановка", space: "Пробел", rec: "Записать эту сессию", recStop: "Остановить запись", recOn: "идёт запись", empty: "Здесь Claude ещё ничего не делал", held: "Отсчёт на паузе", open: (h) => "Уже открыта вкладка " + h, use: "Использовать её", fresh: "Открыть новую", winBack: "Вернуть окна", keysCh: "Enter — использовать открытую · N — открыть новую · Esc — отмена", fillQ: (n) => "Claude хочет ввести пароль или код" + (n ? " в поле «" + n + "»" : ""), fillSelf: "Введу свой", fillClaude: "Пусть введёт Claude (Touch ID)", fillNow: (n) => "Введите свой пароль или код" + (n ? " в поле «" + n + "»" : "") + " (или возьмите надёжный пароль, который предложит Safari) и нажмите «Готово»", fillDone: "Готово", fillEmpty: "Поле пока пустое", keys: "Enter — начать сразу · Пробел — пауза · Esc — экстренная остановка" }
    : { work: "Claude is working in this tab", paused: "Paused — Claude is waiting for you", end: "Stop", stopped: "Task stopped", expired: "Pause ran out — task stopped", start: (n) => "Claude starts in ", sec: " s",
        now: "Start now", pause: "Pause", resume: "Resume", allow: "Allowed", ask: "Ask", block: "Blocked",
        tid: "Touch ID confirmations", red: "Personal data masking", jn: "Action log", back: "Action log", site: "This site", stop: "Emergency stop", space: "Space", rec: "Record this session", recStop: "Stop recording", recOn: "recording", empty: "Claude has done nothing here yet", held: "Countdown on hold", open: (h) => "A tab with " + h + " is already open", use: "Use it", fresh: "Open new", winBack: "Restore windows", keysCh: "Enter — use the open tab · N — open a new one · Esc — cancel", fillQ: (n) => "Claude wants to type a password or code" + (n ? " into “" + n + "”" : ""), fillSelf: "I'll type my own", fillClaude: "Let Claude type it (Touch ID)", fillNow: (n) => "Type your own password or code" + (n ? " into “" + n + "”" : "") + " (or take the strong password Safari suggests), then press Done", fillDone: "Done", fillEmpty: "The field is still empty", keys: "Enter — start now · Space — pause · Esc — emergency stop" };
  let ui = null, cd = null, ch = null, cdEnded = 0, hover = false, st = null, lastWhat = "", ended = null;
  const pillShown = () => markHost && markHost.style.display !== "none" && markHost.style.visibility !== "hidden";
  const editable = () => {
    const a = document.activeElement;
    return a && (a.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName));
  };
  async function pillSend(m) {
    try { st = await api.runtime.sendMessage(Object.assign({ pill: true, ui: "status" }, m)); } catch (e) { st = null; }
    drawPill();
  }
  function pbSet(kind, text, cls) {
    ui.pb.innerHTML = ""; const i = icon(kind === "pl" ? "play" : "pause"); i.setAttribute("width", 11); i.setAttribute("height", 11);
    ui.pb.append(i, text); ui.pb.className = cls;
  }
  function drawPill() {
    if (!ui) return;
    const off = !st || st.offline;
    ui.nb.style.display = ch ? "" : "none"; ui.t.title = "";
    // A question is read in full (it may wrap); the work status keeps its fixed one-line width.
    ui.t.style.whiteSpace = ch ? "normal" : ""; ui.t.style.width = ch ? "auto" : ""; ui.t.style.maxWidth = ch ? "340px" : "";
    if (ch && ch.fill) {
      if (ch.self) { ui.t.textContent = ch.empty ? PT.fillEmpty : PT.fillNow(ch.fill.name); pbSet("pl", PT.fillDone, "pb go"); ui.nb.style.display = "none"; }
      else { ui.t.textContent = PT.fillQ(ch.fill.name); pbSet("pl", PT.fillSelf, "pb go"); ui.nb.textContent = PT.fillClaude; }
    } else if (ch) {
      ui.t.textContent = PT.open(ch.host); ui.t.title = PT.keysCh;
      pbSet("pl", PT.use, "pb go"); ui.nb.textContent = PT.fresh;
    } else if (cd) {
      if (cd.held) ui.t.textContent = PT.held;
      else { ui.t.textContent = PT.start(); const b = document.createElement("b"); b.textContent = cd.n; ui.t.append(b, PT.sec); }
      pbSet("pl", PT.now, "pb go");
    } else if (ended) {
      ui.t.textContent = PT[ended];
    } else {
      const lw = lastWhat && actLabels(RU)[lastWhat];
      ui.t.textContent = st && st.paused ? PT.paused : lw ? "Claude: " + lw : PT.work;
      if (st && st.paused) pbSet("pl", PT.resume, "pb res"); else pbSet("pa", PT.pause, "pb");
    }
    ui.pb.style.display = (off && !cd) || ended ? "none" : "";
    ui.sb.style.display = off || cd || ch || ended ? "none" : "";
    ui.rd.className = "rd" + (st && st.recording ? " on" : ""); ui.rd.title = PT.recOn;
    ui.mb.style.display = off ? "none" : "";
    drawMenu();
  }
  // The menu is rebuilt on every status change; view "log" drills into the action log for this site.
  // Menu icons: small line drawings in the style of the system's menus (14 pt, current text colour).
  const ICONS = {
    pause: [["rect", { x: 3.5, y: 2.5, width: 2.6, height: 9, rx: 0.8, fill: "currentColor", stroke: "none" }], ["rect", { x: 7.9, y: 2.5, width: 2.6, height: 9, rx: 0.8, fill: "currentColor", stroke: "none" }]],
    play: [["path", { d: "M4 2.6v8.8c0 .5.5.8.9.5l6.7-4.4c.4-.2.4-.8 0-1L4.9 2.1c-.4-.3-.9 0-.9.5z", fill: "currentColor", stroke: "none" }]],
    stop: [["rect", { x: 2.5, y: 2.5, width: 9, height: 9, rx: 2, fill: "currentColor", stroke: "none" }]],
    rec: [["circle", { cx: 7, cy: 7, r: 4.6, fill: "currentColor", stroke: "none" }]],
    recStop: [["circle", { cx: 7, cy: 7, r: 5.6 }], ["rect", { x: 4.9, y: 4.9, width: 4.2, height: 4.2, rx: 0.8, fill: "currentColor", stroke: "none" }]],
    log: [["path", { d: "M5.5 3.5h6M5.5 7h6M5.5 10.5h6" }], ["circle", { cx: 2.7, cy: 3.5, r: 0.9, fill: "currentColor", stroke: "none" }], ["circle", { cx: 2.7, cy: 7, r: 0.9, fill: "currentColor", stroke: "none" }], ["circle", { cx: 2.7, cy: 10.5, r: 0.9, fill: "currentColor", stroke: "none" }]],
    back: [["path", { d: "M8.8 2.8 4.6 7l4.2 4.2" }]],
    more: [["path", { d: "M5.2 2.8 9.4 7l-4.2 4.2" }]],
    check: [["path", { d: "M2.8 7.3 5.6 10l5.6-6" }]],
  };
  function icon(name) {
    const NS = "http://www.w3.org/2000/svg", svg = document.createElementNS(NS, "svg");
    for (const [k, v] of Object.entries({ viewBox: "0 0 14 14", width: 14, height: 14, fill: "none", stroke: "currentColor", "stroke-width": 1.5, "stroke-linecap": "round", "stroke-linejoin": "round" })) svg.setAttribute(k, v);
    for (const [tag, attrs] of ICONS[name] || []) { const e = document.createElementNS(NS, tag); for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v); svg.append(e); }
    return svg;
  }
  function mItem(label, opts = {}) {
    const r = document.createElement("div"); r.className = "mi" + (opts.cls ? " " + opts.cls : "");
    const c = document.createElement("span"); c.className = "ck";
    const ic = opts.check ? "check" : opts.icon;
    if (ic && ICONS[ic]) c.append(icon(ic)); else c.textContent = ic || "";
    const l = document.createElement("span"); l.className = "lb"; l.textContent = label;
    r.append(c, l);
    if (opts.sc) { const k = document.createElement("span"); k.className = "sc"; if (ICONS[opts.sc]) k.append(icon(opts.sc)); else k.textContent = opts.sc; r.append(k); }
    if (opts.on) r.onclick = (e) => { if (e.isTrusted) opts.on(); };
    return r;
  }
  const mSep = () => { const d = document.createElement("div"); d.className = "ms"; return d; };
  const mHead = (t) => { const d = document.createElement("div"); d.className = "mh"; d.textContent = t; return d; };
  async function showLog() {
    ui.view = "log"; drawMenu();
    let r = null;
    try { r = await api.runtime.sendMessage({ pill: true, ui: "journal", site: true, limit: 20 }); } catch (err) {}
    if (ui.view !== "log") return;
    const jl = ui.m.querySelector(".jl"); if (!jl) return;
    jl.innerHTML = "";
    const list = (r && r.journal) || [];
    if (!list.length) { const p = document.createElement("p"); p.textContent = PT.empty; jl.append(p); }
    for (const x of list) jl.append(journalRow(x, RU, false, (file) => pillSend({ ui: "open", file })));
  }
  function drawMenu() {
    const m = ui.m; m.innerHTML = "";
    if (ui.view === "log") {
      m.append(mItem(PT.back, { icon: "back", on: () => { ui.view = "main"; drawMenu(); } }), mSep());
      const jl = document.createElement("div"); jl.className = "jl"; m.append(jl);
      return;
    }
    const paused = st && st.paused;
    m.append(
      mItem(paused ? PT.resume : PT.pause, { icon: paused ? "play" : "pause", sc: PT.space, on: () => pillSend({ ui: paused ? "resume" : "pause" }) }),
      mItem(PT.stop, { cls: "red", icon: "stop", sc: "esc", on: emergencyStop }),
      mSep(),
      st && st.recording ? mItem(PT.recStop, { cls: "rec", icon: "recStop", on: () => pillSend({ ui: "record", on: false }) })
                         : mItem(PT.rec, { cls: "rec", icon: "rec", on: () => pillSend({ ui: "record", on: true }) }),
      mItem(PT.jn, { icon: "log", sc: "more", on: showLog }),
      mSep(),
      mHead(PT.site + " · " + location.hostname));
    for (const r of ["allow", "ask", "block"]) m.append(mItem(PT[r], { check: st && st.rule === r, on: () => pillSend({ ui: "rule", rule: r }) }));
  }
  // "A tab with this site is already open": Claude asked for a new tab. Enter or the blue button = use the open one,
  // N or "Open new" = a new tab, Esc = neither (the call is refused). Real input only.
  function finishChoice(r) {
    if (!ch) return;
    const c = ch; ch = null; clearTimeout(c.timer); c.resolve(r); drawPill(); scheduleHide();
  }
  // "I'll fill it": focus the field and wait for Done (up to 2 minutes); Done with the field still empty keeps waiting.
  function fillStep() {
    if (!ch || !ch.fill) return;
    let el = null;
    try { el = ch.fill.ref ? byId.get(ch.fill.ref) : null; } catch (e) {}
    if (!ch.self) {
      ch.self = true; clearTimeout(ch.timer); ch.timer = setTimeout(() => finishChoice("timeout"), 120000);
      if (el && el.focus) { try { el.scrollIntoView({ block: "center" }); el.focus(); } catch (e) {} }
      return drawPill();
    }
    if (el && "value" in el && !el.value) { ch.empty = true; drawPill(); setTimeout(() => { if (ch) { ch.empty = false; drawPill(); } }, 2000); return; }
    finishChoice("filled");
  }
  function finishCountdown(r) {
    if (!cd) return;
    const c = cd; cd = null; cdEnded = Date.now(); clearInterval(c.timer); c.resolve(r); drawPill(); scheduleHide();
  }
  function emergencyStop() {
    finishCountdown("cancel");
    pillSend({ ui: "pause" }); // this task, like Space; a pause for everyone is only in the toolbar popup
  }
  function onKey(e) {
    if (!e.isTrusted || !pillShown()) return;
    if (ch && ch.fill) {
      if (e.key === "Escape" && !editable()) { e.preventDefault(); e.stopPropagation(); return finishChoice("cancel"); }
      return;
    }
    if (ch) {
      // Enter and Esc answer the question even when a field has the focus (many sites focus their search box, and Enter there
      // used to submit the page's form instead, which reloaded the page and the question with it). N only outside fields.
      const k = e.key.toLowerCase(), r = e.key === "Enter" ? "use" : e.key === "Escape" ? "cancel" : !editable() && (k === "n" || k === "т") ? "new" : null;
      if (r) { e.preventDefault(); e.stopPropagation(); return finishChoice(r); }
      return;
    }
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); return emergencyStop(); }
    if (editable()) return;
    // Countdown: Enter starts now, Space holds/continues it.
    if (cd && e.key === "Enter") { e.preventDefault(); e.stopPropagation(); return finishCountdown("go"); }
    if (cd && e.key === " ") { e.preventDefault(); e.stopPropagation(); cd.held = !cd.held; cd.heldFor = 0; return drawPill(); }
    // A Space that lands just after the countdown ran out was meant for the countdown: swallow it instead of pausing.
    if (!cd && e.key === " " && Date.now() - cdEnded < 1500) { e.preventDefault(); e.stopPropagation(); return; }
    if (!cd && e.key === " " && st && !st.offline) { e.preventDefault(); e.stopPropagation(); pillSend({ ui: st.paused ? "resume" : "pause" }); }
  }
  function scheduleHide() {
    clearTimeout(markTimer);
    markTimer = setTimeout(() => {
      if (!markHost) return;
      if (hover || cd || ch || ui.m.classList.contains("open")) return scheduleHide();
      markHost.__w.classList.remove("on"); // fade out, then take it out of the way
      setTimeout(() => { if (markHost && !markHost.__w.classList.contains("on")) markHost.style.display = "none"; }, 400);
    }, PILL_IDLE_MS);
  }
  // The pill stays up for as long as Claude is working (the same quiet minute that brings back the countdown), so it does not
  // blink on and off between actions.
  const PILL_IDLE_MS = 60000;
  function agentMark(p) {
    if (!document.documentElement) return true;
    if (p.refresh) { if (markHost && markHost.style.display !== "none") pillSend({}); return true; }
    if (p.end && p.note && markHost && !cd && !ch) { // stopped: say so for 3 s, then away
      ended = p.note; markHost.style.display = "block"; markHost.style.visibility = ""; markHost.__w.classList.add("on"); drawPill();
      setTimeout(() => { ended = null; agentMark({ end: true }); }, 3000);
      return true;
    }
    if (p.end) { // the piece of work is over: away, unless the person is in the middle of a countdown or a question
      if (markHost && !cd && !ch) {
        ui.m.classList.remove("open"); markHost.__w.classList.remove("on");
        setTimeout(() => { if (markHost && !markHost.__w.classList.contains("on")) markHost.style.display = "none"; }, 400);
      }
      return true;
    }
    // Screenshots and OCR: invisible for that one capture, without a fade or a layout change, and back right after.
    if (p.on === false) { if (markHost) markHost.style.visibility = "hidden"; return true; }
    if (p.what) lastWhat = String(p.what);
    ended = null;
    if (!markHost) {
      markHost = document.createElement("div");
      markHost.style.cssText = "all:initial;position:fixed;inset:0;z-index:2147483647;pointer-events:none;display:none";
      const sr = markHost.attachShadow({ mode: "closed" });
      const css = document.createElement("style"); css.textContent = MARK_CSS + PILL_CSS;
      const w = document.createElement("div"); w.className = "w";
      const f = document.createElement("div"); f.className = "f";
      const h = document.createElement("div"); h.className = "h";
      const pill = document.createElement("div"); pill.className = "p";
      const dots = document.createElement("span"); dots.className = "d"; dots.append(document.createElement("i"), document.createElement("i"), document.createElement("i"));
      const t = document.createElement("span"); t.className = "tx";
      if (!matchMedia("(prefers-reduced-motion: reduce)").matches)
        new MutationObserver(() => { try { t.animate([{ opacity: 0.2 }, { opacity: 1 }], { duration: 180, easing: "ease-out" }); } catch (e) {} })
          .observe(t, { childList: true, characterData: true, subtree: true });
      const rd = document.createElement("i"); rd.className = "rd";
      const pb = document.createElement("button"), mb = document.createElement("button"); mb.textContent = "▾";
      const nb = document.createElement("button"); nb.className = "pb"; nb.style.display = "none";
      const sb = document.createElement("button"); sb.className = "pb stop"; sb.append(icon("stop"));
      sb.lastChild.setAttribute("width", 11); sb.lastChild.setAttribute("height", 11); sb.append(PT.end);
      sb.onclick = (e) => { if (e.isTrusted) pillSend({ ui: "stop" }); };
      nb.onclick = (e) => { if (!e.isTrusted) return; if (ch && ch.fill) return finishChoice("claude"); finishChoice("new"); };
      const m = document.createElement("div"); m.className = "m";
      pill.append(dots, rd, t, pb, sb, nb, mb, m); w.append(f, h, pill); sr.append(css, w);
      pb.onclick = (e) => { if (!e.isTrusted) return; if (ch && ch.fill) return fillStep(); if (ch) return finishChoice("use"); if (cd) return finishCountdown("go"); if (st) pillSend({ ui: st.paused ? "resume" : "pause" }); };
      mb.onclick = (e) => { if (!e.isTrusted) return; m.classList.toggle("open"); ui.view = "main"; if (m.classList.contains("open")) pillSend({}); };
      pill.onmouseenter = () => { hover = true; };
      pill.onmouseleave = () => { hover = false; };
      markHost.__w = w;
      ui = { t, rd, pb, sb, nb, mb, m, view: "main" };
      window.addEventListener("keydown", onKey, true);
    }
    if (!markHost.isConnected) document.documentElement.appendChild(markHost);
    markHost.style.visibility = "";
    markHost.style.display = "block";
    if (p.instant) { // a new page of the tab Claude works on: already there, no fade-in
      const w = markHost.__w; w.style.transition = "none"; w.classList.add("on");
      requestAnimationFrame(() => { w.style.transition = ""; });
    } else requestAnimationFrame(() => markHost && markHost.__w.classList.add("on"));
    let wait = true;
    if (p.choice) {
      if (ch) finishChoice("new"); // an older question nobody answered
      wait = new Promise((resolve) => {
        ch = { host: String(p.choice.host || ""), fill: p.choice.fill || null, resolve };
        ch.timer = setTimeout(() => finishChoice("timeout"), p.choice.fill ? 120000 : 30000);
      });
    } else if (p.countdown && !cd) {
      wait = new Promise((resolve) => {
        cd = { n: p.countdown, resolve };
        // A held countdown gives up after 30 s ("hold": the call is refused, nothing done), before the server's 45 s call timeout.
        cd.timer = setInterval(() => {
          if (!cd) return;
          if (cd.held) { if (++cd.heldFor >= 30) finishCountdown("hold"); return; }
          if (--cd.n <= 0) finishCountdown("go"); else drawPill();
        }, 1000);
      });
    } else if (p.countdown && cd) {
      const c = cd; wait = new Promise((resolve) => { const r0 = c.resolve; c.resolve = (v) => { r0(v); resolve(v); }; });
    }
    drawPill();
    pillSend({});
    scheduleHide();
    return wait;
  }

  if (window !== window.top) {
    try { Promise.resolve(api.runtime.sendMessage({ cmd: "frame_hello", url: location.href })).catch(() => {}); } catch (e) {}
  }
  // Passwords never leave the page: whatever a command returns (eval results included), the current values of password
  // fields in this document are replaced with "[hidden password]". The page itself keeps working with the real values.
  function passwordValues() {
    const vals = [];
    const walk = (root) => {
      for (const el of root.querySelectorAll('input[type=password], input[autocomplete$="password"]')) if (el.value && el.value.length >= 3) vals.push(el.value);
      for (const el of root.querySelectorAll("*")) if (el.shadowRoot) walk(el.shadowRoot);
    };
    try { walk(document); } catch (e) {}
    return vals.sort((a, b) => b.length - a.length);
  }
  function scrubPasswords(v, vals) {
    if (!vals.length) return v;
    if (typeof v === "string") { for (const pw of vals) if (v.includes(pw)) v = v.split(pw).join("[hidden password]"); return v; }
    if (Array.isArray(v)) return v.map((x) => scrubPasswords(x, vals));
    if (v && typeof v === "object") { const o = {}; for (const k of Object.keys(v)) o[k] = scrubPasswords(v[k], vals); return o; }
    return v;
  }

  api.runtime.onMessage.addListener((msg) => {
    // A rejected promise never reaches the sender in Safari (it looked like a silent page for 15-45 s): errors go back as __error.
    const fail = (e) => ({ __error: String((e && e.message) || e) });
    let r;
    try { r = answer(msg); } catch (e) { return Promise.resolve(fail(e)); }
    return r && typeof r.then === "function" ? r.then((v) => scrubPasswords(v, passwordValues()), fail) : r;
  });
  // For the recording: where on screen the text Claude typed shows (fields holding it, and the page's own text repeating it,
  // like "Results for …"), as fractions of the view, so the frame is painted over there. Only the rectangles leave the page.
  // A field Claude types into: secret (password, card, one-time code) or not, and its name, for the recording's step.
  // Secret or personal: passwords, cards, codes, and fields for a name, e-mail, phone, address, birth date or ID number
  // (by type, autocomplete, name, id, placeholder or label), whatever was typed into them.
  function privateField(el) {
    const ac = (el.getAttribute("autocomplete") || "").toLowerCase(), ty = (el.type || "").toLowerCase();
    if (ty === "password" || ty === "email" || ty === "tel") return true;
    if (/cc-|one-time-code|password|name|email|tel|address|postal|bday|username/.test(ac)) return true;
    // Date-of-birth pickers are often three bare selects (days, months, years).
    if (el.tagName === "SELECT" && /^(b?days?|months?|years?|dob.*|birth.*)$/i.test(el.name || el.id || "")) return true;
    let lab = "";
    try { lab = Array.from(el.labels || []).map((l) => l.textContent).join(" "); } catch (e) {}
    const words = [el.name, el.id, el.getAttribute("placeholder"), el.getAttribute("aria-label"), lab].join(" ");
    return /card|cvc|cvv|pass|pin\b|name|e-?mail|phone|tel\b|mobile|address|street|city|zip|postal|post ?code|ssn|social|birth|dob|passport|iban|account|имя|фамил|отчеств|почт|телефон|адрес|улиц|город|индекс|паспорт|рожден|снилс|инн\b/i.test(words);
  }
  // "secret" (password, card, one-time code, ID numbers), "personal" (name, e-mail, phone, address, birth date) or "".
  function fieldKind(el) {
    if (!el || !/^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName || "")) return "";
    const ac = (el.getAttribute("autocomplete") || "").toLowerCase(), ty = (el.type || "").toLowerCase();
    let lab = "";
    try { lab = Array.from(el.labels || []).map((l) => l.textContent).join(" "); } catch (e) {}
    const words = [el.name, el.id, el.getAttribute("placeholder"), el.getAttribute("aria-label"), lab].join(" ");
    if (ty === "password" || /cc-|one-time-code|password/.test(ac) || /card|cvc|cvv|passw|pin\b|ssn|social sec|passport|iban|account n|пароль|карт|паспорт|снилс|инн\b|код из|cvv/i.test(words)) return "secret";
    return privateField(el) ? "personal" : "";
  }
  // A control that moves money or deletes something: "money", "delete" or "".
  function actionKind(t) {
    const s = String(t || "").toLowerCase();
    if (/\b(pay|pay now|buy|buy now|purchase|checkout|check out|place order|order now|confirm order|confirm payment|submit payment|send money|send payment|transfer|withdraw|top ?up|donate|subscribe now|complete purchase)\b|оплат|купить|покупк|оформить|заказать|подтвердить заказ|подтвердить оплат|подтвердить платеж|подтвердить платёж|перевест|перевод|отправить деньги|отправить перевод|снять|пополнить|пожертв/.test(s)) return "money";
    // Access and account security: OAuth grants and revokes, password, 2FA, keys, e-mail changes (every time).
    if (/\b(authori[sz]e|grant( access)?|allow access|revoke|disconnect|remove access|deauthori[sz]e|change password|update password|reset password|new password|two[- ]factor|2fa|security key|passkey|recovery codes?|change e-?mail|update e-?mail|transfer ownership|make owner)\b|авториз|разрешить доступ|предоставить доступ|отозвать|отключить доступ|сменить пароль|изменить пароль|новый пароль|сбросить пароль|двухфактор|ключ безопасности|ключ доступа|коды восстановления|сменить (почту|e-?mail)/.test(s)) return "access";
    if (/\b(delete|remove account|close account|deactivate|erase|wipe)\b|удалить|удаление|закрыть сч[её]т|деактив/.test(s)) return "delete";
    // Signing in, any way: e-mail and password, a code or magic link, a passkey, SSO, Google, Apple, GitHub, Microsoft... (once per site for the task).
    if (/\b(sign ?in|log ?in|signin|login|continue with|sign in with|log in with|connect with|use (a )?passkey|send (me )?(a )?(magic )?(link|code)|email me a (link|code)|verify|sso|single sign-on)\b|войти|вход|продолжить (с|через)|войти (через|с)|получить код|отправить код|выслать код|ссылк[уа] для входа|подтвердить вход/.test(s)) return "signin";
    // Acting in the person's name: an account, or anything published or sent (once per site for the task).
    if (/\b(sign ?up|create (an |your |new )?account|register|join( now)?|submit|post|publish|send|comment|reply|tweet|share|invite|save changes|update profile)\b|зарегистр|регистрац|создать (аккаунт|учётную|учетную|профиль)|отправить|опубликовать|разместить|комментир|ответить|поделиться|пригласить|сохранить изменения/.test(s)) return "publish";
    return "";
  }
  // A bank or payment page: a sign-in or payment form with a password or card field on a page that talks about banking.
  const WARN_RE = /cannot be undone|can't be undone|can not be undone|irreversibl|permanently|this will (delete|remove|revoke|disable|erase)|are you sure|can't be recovered|cannot be recovered|will lose access|необратим|безвозвратн|нельзя (будет )?отменить|невозможно отменить|вы уверены|будет удал[её]н|будут удалены|навсегда/i;
  // Visible warnings about irreversible actions (dialogs first, then danger zones and forms), for read_page and snapshot:
  // the agent is told to read them out to the person and get an explicit yes in the chat before pressing anything.
  function pageWarnings() {
    const out = [];
    for (const b of document.querySelectorAll("[role=dialog], [role=alertdialog], [aria-modal=true], dialog[open], form, section")) {
      if (out.length >= 3 || !b.getClientRects().length) continue;
      const t = (b.innerText || "").replace(/\s+/g, " ").slice(0, 1500), m = t.match(WARN_RE);
      if (!m) continue;
      const at = m.index || 0, st = Math.max(t.lastIndexOf(". ", at) + 1, at - 120), w = t.slice(st, st + 200).trim();
      if (!out.includes(w)) out.push(w);
    }
    return out;
  }
  function withWarnings(r) {
    const w = pageWarnings();
    if (w.length) { r.warnings = w; r.warningNote = "This page warns about an action that cannot be undone. Read the warning, explain it to the user and get their explicit yes in the chat before pressing anything; the server will also ask for Touch ID."; }
    return r;
  }
  function riskyPage() {
    const h = location.hostname;
    if (/(^|\.)(paypal|stripe|wise|revolut|sberbank|tinkoff|tbank|vtb|alfabank|raiffeisen|chase|wellsfargo|bankofamerica|citi|hsbc|barclays|santander|ing|n26|monzo|payoneer|venmo|cash\.app|zelle|westernunion|moneygram)\./i.test(h + ".") || /bank|банк/i.test(h)) return true;
    const secret = Array.from(document.querySelectorAll("input")).some((f) => fieldKind(f) === "secret");
    if (!secret) return false;
    const t = (document.title + " " + (document.body ? document.body.innerText.slice(0, 5000) : "")).toLowerCase();
    return /\b(bank|banking|payment|wire transfer|online banking)\b|банк|платёж|платеж|перевод/.test(t);
  }
  function fieldNote(el) {
    if (window !== window.top) return;
    const secret = privateField(el);
    // A private field is named only by its label, placeholder or aria-label (never from what is in it).
    let lab = "";
    try { lab = Array.from(el.labels || []).map((l) => l.textContent).join(" "); } catch (e) {}
    const plain = (lab || el.getAttribute("aria-label") || el.getAttribute("placeholder") || "").replace(/\s+/g, " ").trim();
    try { Promise.resolve(api.runtime.sendMessage({ cmd: "field", secret, name: secret ? plain : stepName(el) })).catch(() => {}); } catch (e) {}
  }
  // Each text: its rectangles as fractions of the view (fields holding it, secret or personal fields always count as holding a secret
  // one, and the page's own text repeating it). Only the rectangles leave the page.
  function typedRects(texts) {
    const W = innerWidth, H = innerHeight, pad = 4;
    return texts.map((t) => {
      const w = String(t || "").trim().toLowerCase(), out = [];
      const add = (r) => {
        if (out.length >= 30 || r.width <= 0 || r.height <= 0 || r.bottom < 0 || r.top > H || r.right < 0 || r.left > W) return;
        out.push([(r.left - pad) / W, (r.top - pad) / H, (r.width + 2 * pad) / W, (r.height + 2 * pad) / H]);
      };
      if (!w) { // secret or personal fields (password, card, name, e-mail, phone, address…) with something in them: their text never leaves the page
        for (const el of document.querySelectorAll("input, textarea, select")) {
          if (el.value && el.type !== "hidden" && el.type !== "checkbox" && el.type !== "radio" && privateField(el)) add(el.getBoundingClientRect());
        }
        return out;
      }
      if (w.length < 2) return out;
      for (const el of document.querySelectorAll("input, textarea, [contenteditable=''], [contenteditable='true']")) {
        const v = (el.isContentEditable ? el.innerText : el.value || "").toLowerCase();
        if (v && v.includes(w)) add(el.getBoundingClientRect());
      }
      const tw = document.createTreeWalker(document.body || document.documentElement, NodeFilter.SHOW_TEXT);
      for (let n = tw.nextNode(); n && out.length < 30; n = tw.nextNode()) {
        const s = n.nodeValue.toLowerCase();
        for (let i = s.indexOf(w); i >= 0 && out.length < 30; i = s.indexOf(w, i + w.length)) {
          const r = document.createRange(); r.setStart(n, i); r.setEnd(n, i + w.length);
          for (const b of r.getClientRects()) add(b);
        }
      }
      return out;
    });
  }
  function answer(msg) {
    const p = msg.params || {};
    // Child frames answer only requests addressed to them (background sets __frame), so the top page keeps answering by default.
    if (window !== window.top && !p.__frame) return;
    try {
      switch (msg.method) {
        case "read_page": return Promise.resolve(withWarnings({ url: location.href, title: document.title, tree: readPage(p.filter, p.query) }));
        case "get_text": return Promise.resolve({ url: location.href, title: document.title, text: pageText() });
        case "click": return Promise.resolve(click(p));
        case "type": return Promise.resolve(type(p));
        case "key": return Promise.resolve(key(p));
        case "scroll": return Promise.resolve(scroll(p));
        case "form_input": return Promise.resolve(formInput(p));
        case "script_clicks": return Promise.resolve({ names: scriptClicks.filter((c) => c.t >= (p.since || 0)).map((c) => c.n).slice(-8) });
        case "field_kind": { // what a type/form_input/click/Enter would touch, so the server can ask the person first
          let el = null;
          try {
            if (p.ref) el = target(p);
            else if (typeof p.x === "number" && typeof p.y === "number") el = pointEl(p.x, p.y);
            else el = document.activeElement;
          } catch (e) {}
          const r = { kind: "", name: "", risky: riskyPage() };
          if (p.act === "script") { r.kind = "script"; r.path = location.pathname; return Promise.resolve(r); }
          if (!el) return Promise.resolve(r);
          if (p.act === "click" || p.act === "key") {
            // The control a click (or Enter in a form) sets off: its text, value, aria-label and title.
            let c = el.closest ? el.closest("button, a, [role=button], input[type=submit], input[type=button], input[type=image]") || el : el;
            if (p.act === "key") c = el.form ? el.form.querySelector("button[type=submit], button:not([type]), input[type=submit]") || el : el;
            const img = c.querySelector ? c.querySelector("img[alt], svg[aria-label]") : null;
            const n = [c.innerText || c.textContent, c.value, c.getAttribute && c.getAttribute("aria-label"), c.getAttribute && c.getAttribute("title"), c.alt, img && (img.getAttribute("alt") || img.getAttribute("aria-label"))].filter((x) => typeof x === "string").join(" ").replace(/\s+/g, " ").trim().slice(0, 80);
            // A link to a sign-in or OAuth page counts as signing in whatever its text (a provider logo, "Continue").
            const href = (c.href || (c.form && c.form.action) || "").toString();
            r.name = n.slice(0, 40);
            r.kind = actionKind(n);
            if (!r.kind && /\/(log-?in|sign-?in|oauth2?|authori[sz]e|sso|saml|auth)(\/|\?|$)|accounts\.google\.com|appleid\.apple\.com|github\.com\/login|login\.microsoftonline\.com|facebook\.com\/dialog\/oauth/i.test(href)) r.kind = "signin";
            // A warning around the button (a dialog, or the form/section it sits in): "cannot be undone", "are you sure"...
            // Pressing it then needs the person every time, and the question quotes the warning.
            const box = c.closest && c.closest("[role=dialog], [role=alertdialog], [aria-modal=true], dialog, form, section");
            const bt = box ? (box.innerText || "").replace(/\s+/g, " ").slice(0, 1500) : "";
            const mm = bt.match(WARN_RE);
            if (mm) {
              const at = mm.index || 0, st = Math.max(bt.lastIndexOf(". ", at) + 1, at - 120);
              r.warning = bt.slice(st, st + 200).trim();
              if (!["money", "access", "delete"].includes(r.kind)) r.kind = "irreversible";
            }
            if (!r.kind && p.act === "key" && el.form && Array.from(el.form.elements).some((f) => f.value && fieldKind(f) === "secret")) r.kind = "signin";
            return Promise.resolve(r);
          }
          r.kind = fieldKind(el);
          r.name = (Array.from(el.labels || []).map((l) => l.textContent).join(" ") || el.getAttribute("aria-label") || el.getAttribute("placeholder") || "").replace(/\s+/g, " ").trim().slice(0, 40);
          return Promise.resolve(r);
        }
        case "wait": return wait(p);
        case "screen_point": return Promise.resolve(screenPoint(p));
        case "eval_page": return evalPage(p).catch((e) => ({ __error: String((e && e.message) || e) }));
        case "console": return Promise.resolve(captured("console", p));
        case "network": return Promise.resolve(captured("network", p));
        case "snapshot": return Promise.resolve(withWarnings(snapshot(p)));
        case "reader": return Promise.resolve(reader(p));
        case "upload_file": return Promise.resolve(uploadFile(p));
        case "drag": return drag(p);
        case "dialog": return Promise.resolve(dialogCmd(p));
        case "element_rect": return Promise.resolve(elementRect(p));
        case "agent_mark": return Promise.resolve(agentMark(p));
        case "typed_rects": return Promise.resolve(typedRects(p.texts || []));
        case "ping": return Promise.resolve(window !== window.top || document.visibilityState !== "visible" ? null : document.hasFocus() ? "focus" : "pong");
        case "scrub": return Promise.resolve(p.value);
      }
    } catch (e) {
      return Promise.reject(e);
    }
  }
})();
