/* Haya message layout (add-on for homy-chat.js)
   Turns every plain-text reply from Haya into a tidy layout:
   short paragraphs, bullet and numbered lists, bold prices and **bold** words, clickable links.
   Works for scripted messages AND for AI (Gemini) replies, in English and Urdu.
   It only changes how a message LOOKS. Message text, buttons, booking and Urdu translation are untouched. */
(function () {
  "use strict";
  if (window.__homyChatFormat) return;
  window.__homyChatFormat = true;

  var MAX_LINE = 110;   /* lines shorter than this stay as one paragraph */
  var MAX_PARA = 125;   /* when a long line is split, each paragraph stays about this long */

  var URDU_MAX_LINE = 95, URDU_MAX_PARA = 108;   /* Urdu says the same thing in fewer characters */

  var CSS =
    ".hc-m.fmt{white-space:normal}" +
    ".hc-m.fmt.ok{white-space:pre-wrap}" +
    ".hc-m.fmt p{margin:0}" +
    ".hc-m.fmt p+p,.hc-m.fmt p+ul,.hc-m.fmt p+ol,.hc-m.fmt ul+p,.hc-m.fmt ol+p{margin-top:11px}" +
    ".hc-m.fmt ul,.hc-m.fmt ol{list-style:none;margin:9px 0 0;padding:0;counter-reset:hcn}" +
    ".hc-m.fmt li{position:relative;margin-top:8px;padding-inline-start:24px}" +
    ".hc-m.fmt li:first-child{margin-top:0}" +
    ".hc-m.fmt ul>li::before{content:'';position:absolute;inset-inline-start:3px;top:.62em;width:8px;height:8px;border-radius:50%;background:var(--t)}" +
    ".hc-m.fmt ol>li{counter-increment:hcn}" +
    ".hc-m.fmt ol>li::before{content:counter(hcn);position:absolute;inset-inline-start:0;top:.2em;width:19px;height:19px;border-radius:50%;background:var(--b);color:#fff;font-size:11.5px;font-weight:600;line-height:19px;text-align:center}" +
    ".hc.ur .hc-m.fmt ul>li::before{top:.95em}.hc.ur .hc-m.fmt ol>li::before{top:.6em}" +
    ".hc-m.fmt strong{font-weight:600;color:var(--navy)}" +
    ".hc-m.fmt a{color:var(--b);font-weight:600;overflow-wrap:anywhere}";

  /* ---- split a long line into sentences (keeps "e.g." and similar together) ---- */
  var KEEP = /\b(?:e\.g\.|i\.e\.|vs\.|etc\.|approx\.)/gi;
  function sentences(s) {
    var keep = [];
    s = s.replace(KEEP, function (m) { keep.push(m); return "\u0002" + (keep.length - 1) + "\u0003"; });
    s = s.replace(/([.!?\u06d4\u061f])\s+(?=[A-Z0-9"\u201c(\u0600-\u06ff])/g, "$1\u0001");
    return s.split("\u0001").map(function (x) {
      return x.replace(/\u0002(\d+)\u0003/g, function (a, i) { return keep[+i]; }).trim();
    }).filter(Boolean);
  }
  /* group sentences into short paragraphs; a question always gets its own paragraph */
  function pack(sents, max) {
    var out = [], cur = "";
    sents.forEach(function (s) {
      if (/[?\u061f]$/.test(s)) { if (cur) out.push(cur); out.push(s); cur = ""; return; }
      if (cur && (cur + " " + s).length > max) { out.push(cur); cur = s; }
      else cur = cur ? cur + " " + s : s;
    });
    if (cur) out.push(cur);
    return out;
  }

  /* ---- inline: **bold**, prices in bold, safe clickable links ---- */
  var INLINE = /(\*\*[^*\n]+\*\*|\+\d{7,15}|https?:\/\/[^\s)]+|PKR [\d.,]+(?: Crore| Lakh| lac)?|[\d.,]+ (?:\u06a9\u0631\u0648\u0691|\u0644\u0627\u06a9\u06be) \u0631\u0648\u067e\u06d2|[\d,]{4,} \u0631\u0648\u067e\u06d2)/g;
  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  }
  function inline(node, text) {
    var last = 0, m, tok;
    INLINE.lastIndex = 0;
    while ((m = INLINE.exec(text))) {
      tok = m[0];
      if (m.index > last) node.appendChild(document.createTextNode(text.slice(last, m.index)));
      if (tok.slice(0, 2) === "**") node.appendChild(el("strong", null, tok.slice(2, -2)));
      else if (/^https?:/.test(tok)) {
        var u = tok.replace(/[.,;:!?]+$/, ""), a = el("a", null, /wa\.me/.test(u) ? "Open WhatsApp" : u);
        a.href = u; a.target = "_blank"; a.rel = "noopener";
        node.appendChild(a);
        if (u.length < tok.length) node.appendChild(document.createTextNode(tok.slice(u.length)));
      } else if (tok.charAt(0) === "+") {                 /* keeps the + in front of numbers in Urdu */
        var b = el("bdi", null, tok); b.setAttribute("dir", "ltr"); node.appendChild(b);
      } else node.appendChild(el("strong", null, tok));
      last = m.index + tok.length;
    }
    if (last < text.length) node.appendChild(document.createTextNode(text.slice(last)));
  }

  /* true when the text is mainly Urdu (more Urdu letters than English ones) */
  function mostlyUrdu(t) {
    var u = (t.match(/[\u0620-\u06d3]/g) || []).length;
    return u > (t.match(/[A-Za-z]/g) || []).length;
  }

  /* ---- build the structured layout from the plain text ---- */
  function build(parent, text, addNl, urduChat) {
    var list = null, kind = "";
    /* Urdu chat: a reply with Urdu in it is right-to-left throughout, even on lines that start with an English name.
       English chat: each line picks its own direction, so one Urdu line cannot flip the English ones. */
    var allRtl = urduChat && /[\u0600-\u06ff]/.test(text);
    var dir, maxLine, maxPara;
    function setLine(line) {
      var ur = allRtl || mostlyUrdu(line);
      dir = ur ? "rtl" : "ltr";
      maxLine = ur ? URDU_MAX_LINE : MAX_LINE; maxPara = ur ? URDU_MAX_PARA : MAX_PARA;
    }
    function para(t) { var p = el("p"); p.setAttribute("dir", dir); inline(p, t); parent.appendChild(p); list = null; }
    function item(k, t) {
      if (!list || kind !== k) { list = el(k); list.setAttribute("dir", dir); kind = k; parent.appendChild(list); }
      var li = el("li"); li.setAttribute("dir", dir); inline(li, t);
      if (addNl) li.appendChild(document.createTextNode("\n"));   /* keeps copy / read-aloud lines apart */
      list.appendChild(li);
    }
    String(text).split("\n").forEach(function (raw) {
      var ln = raw.replace(/\s+$/, "").replace(/^\s*#{1,4}\s+/, "");
      if (!ln.trim()) { list = null; return; }
      setLine(ln);
      var b = ln.match(/^\s*[\u2022\u2013*\-]\s+(.+)$/), n = ln.match(/^\s*\d{1,2}[.)]\s+(.+)$/);
      if (b) return item("ul", b[1]);
      if (n) return item("ol", n[1]);
      /* "Features: a, b, c." or "Nearby: a 5 min, b 8 min, ..." becomes a heading line plus bullets */
      var lab = ln.match(/^([^:\n]{3,45}):\s+(.+?)[.\u06d4]?$/);
      if (lab) {
        var items = lab[2].split(/\s*[,\u060c]\s+/);
        if (items.length >= 3 && items.every(function (x) { return x.length <= 45; })) {
          para(lab[1] + ":");
          items.forEach(function (x) { item("ul", x); });
          return;
        }
      }
      ln = ln.trim();
      (ln.length > maxLine ? pack(sentences(ln), maxPara) : [ln]).forEach(para);
    });
  }

  function format(m) {
    if (m.getAttribute("data-fmt")) return;
    m.setAttribute("data-fmt", "1");
    var first = m.firstChild;
    if (!first || first.nodeType !== 3 || !first.nodeValue.trim()) return;
    var frag = document.createDocumentFragment();
    var urduChat = !!(m.closest && m.closest(".hc.ur"));
    build(frag, first.nodeValue, !m.classList.contains("ok"), urduChat);
    m.setAttribute("dir", (urduChat && /[\u0600-\u06ff]/.test(m.textContent)) || mostlyUrdu(first.nodeValue) ? "rtl" : "ltr");
    m.replaceChild(frag, first);
    m.classList.add("fmt");
    /* tidy what homy-chat.js appended after the text (line breaks, the Privacy Policy link) */
    [].slice.call(m.childNodes).forEach(function (n) {
      if (n.nodeName === "BR") m.removeChild(n);
      else if (n.nodeName === "A") { var p = el("p"); m.replaceChild(p, n); p.appendChild(n); }
    });
  }

  function start(log) {
    var st = document.createElement("style"); st.textContent = CSS; document.head.appendChild(st);
    function scan(root) {
      var list = [];
      if (root.matches && root.matches(".hc-m.bot")) list.push(root);
      if (root.querySelectorAll) list = list.concat([].slice.call(root.querySelectorAll(".hc-m.bot")));
      list.forEach(format);
      return list.length;
    }
    new MutationObserver(function (muts) {
      var changed = 0;
      muts.forEach(function (mu) {
        [].forEach.call(mu.addedNodes, function (n) { if (n.nodeType === 1) changed += scan(n); });
      });
      if (changed && log.scrollHeight - log.scrollTop - log.clientHeight < 500) log.scrollTop = log.scrollHeight;
    }).observe(log, { childList: true, subtree: true });
    scan(log);
  }

  /* wait until homy-chat.js has built the chat window */
  var tries = 0, timer = setInterval(function () {
    var log = document.querySelector("#homyChat .hc-log");
    if (log) { clearInterval(timer); start(log); }
    else if (++tries > 150) clearInterval(timer);
  }, 100);
})();
