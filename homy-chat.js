/* Homy Bot: books viewings inside the chat, answers questions about a listing and captures the lead.
   Drop-in: <script src="homy-chat.js" defer></script> before </body> on every page.
   Reads HOMY_LISTINGS (index.html inline list or listings-data.js).

   n8n: set WEBHOOK below (or window.HOMY_CHAT_WEBHOOK before this script loads).
   The widget POSTs JSON: { event:"viewing_booked", lead:{...} } on booking and
   { event:"message", text, context } for questions it cannot answer itself.
   n8n may reply { token:"HOMY-0042" } for the booking and { reply:"..." } for messages.
   With no webhook set it runs in demo mode (local token, no lead sent). */
(function () {
  "use strict";
  var CONFIG = {
    WEBHOOK: window.HOMY_CHAT_WEBHOOK || "",   /* e.g. "https://YOUR-N8N/webhook/homy-chat" */
    WHATSAPP: "https://wa.me/923181118989",
    PHONE: "+92 318 111 8989",
    OPEN_DAYS: [6, 0, 1, 2, 3, 4],             /* Sat-Thu; Friday (5) closed */
    SLOTS: ["10:00 AM", "12:00 PM", "2:00 PM", "4:00 PM"]
  };
  var DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
  var SEQ_KEY = "homy:chat-seq";

  function listings() { return (typeof HOMY_LISTINGS !== "undefined" && HOMY_LISTINGS) || []; }

  /* ---------- helpers (also exposed for testing) ---------- */
  function money(n) {
    if (n >= 10000000) return "PKR " + (+(n / 10000000).toFixed(2)) + " Crore";
    if (n >= 100000) return "PKR " + (+(n / 100000).toFixed(2)) + " Lakh";
    return "PKR " + n.toLocaleString("en-PK");
  }
  function priceText(l) { return money(l.price) + (l.period ? " / " + l.period : ""); }
  function isRental(l) { return l.category === "rentals"; }

  /* "2 crore", "2 karor", "50 lakh", "20 million", "35000000" -> number or null */
  function parseBudget(t) {
    t = t.toLowerCase().replace(/,/g, "");
    var m = t.match(/(\d+(?:\.\d+)?)\s*(crore|cr|karor|kror|lakh|lac|lakhs|million|mil|m)\b/);
    if (m) {
      var v = parseFloat(m[1]), u = m[2];
      if (/^(crore|cr|karor|kror)$/.test(u)) return v * 1e7;
      if (/^(lakh|lac|lakhs)$/.test(u)) return v * 1e5;
      return v * 1e6;
    }
    var n = t.match(/\b(\d{6,9})\b/);
    return n ? parseInt(n[1], 10) : null;
  }

  /* Pakistani mobile: 03xx xxxxxxx, +92 3xx xxxxxxx, 0092..., 92... -> "+923xxxxxxxxx" or null */
  function normPhone(t) {
    var d = String(t).replace(/[\s\-().]/g, "");
    var m = d.match(/^(?:\+92|0092|92|0)?(3\d{9})$/);
    return m ? "+92" + m[1] : null;
  }

  function nextOpenDays(n) {
    var out = [], d = new Date(), i = 0;
    d.setHours(0, 0, 0, 0);
    while (out.length < n && i < 14) {
      var x = new Date(d.getTime() + i * 864e5);
      if (CONFIG.OPEN_DAYS.indexOf(x.getDay()) > -1) {
        out.push({
          label: i === 0 ? "Today" : i === 1 ? "Tomorrow" : DAYS[x.getDay()],
          date: x.getFullYear() + "-" + ("0" + (x.getMonth() + 1)).slice(-2) + "-" + ("0" + x.getDate()).slice(-2),
          dow: x.getDay()
        });
      }
      i++;
    }
    return out;
  }

  /* day from free text: "saturday", "sat", "kal", "tomorrow", "aaj" */
  function parseDay(t) {
    t = t.toLowerCase();
    var days = nextOpenDays(7), i;
    if (/\b(today|aaj)\b/.test(t)) return days.filter(function (d) { return d.label === "Today"; })[0] || null;
    if (/\b(tomorrow|kal)\b/.test(t)) return days.filter(function (d) { return d.label === "Tomorrow"; })[0] || null;
    var map = { sun: 0, mon: 1, tue: 2, wed: 3, thu: 4, fri: 5, sat: 6 };
    for (var k in map) {
      if (new RegExp("\\b" + k).test(t)) {
        if (map[k] === 5) return "closed";
        for (i = 0; i < days.length; i++) if (days[i].dow === map[k]) return days[i];
      }
    }
    return null;
  }

  function parseSlot(t) {
    t = t.toLowerCase();
    var m = t.match(/\b(\d{1,2})(?::\d{2})?\s*(am|pm)?\b/);
    if (!m) {
      if (/morning|subah|subha/.test(t)) return CONFIG.SLOTS[0];
      if (/afternoon|dopahar/.test(t)) return CONFIG.SLOTS[2];
      if (/evening|shaam/.test(t)) return CONFIG.SLOTS[3];
      return null;
    }
    var h = parseInt(m[1], 10);
    if (m[2] === "pm" && h < 12) h += 12;
    if (!m[2] && h >= 1 && h <= 6) h += 12;     /* "4" in a 9-6 office means 4 PM */
    var best = null;
    CONFIG.SLOTS.forEach(function (s) {
      var sh = parseInt(s, 10); if (/PM/.test(s) && sh < 12) sh += 12;
      if (sh === h) best = s;
    });
    return best;
  }

  var STOP = /^(a|an|the|ghar|house|flat|in|mein|me|ka|ki|ke|ko|to|see|dekhna|dekh|view|viewing|book|visit|want|i|chahiye|chahta|chahti|hai|hain|for|aur|or|and|town|phase|bed|beds|bedroom|marla|budget|tak|under|near|sale|rent|rental|area|with|within|mujhe|apni|apna|koi|kuch|show|find|looking|need)$/;
  /* score listings against free text; returns best-first array */
  function matchListings(text, ignoreBudget) {
    var t = text.toLowerCase(), words = t.split(/[^a-z0-9]+/).filter(function (w) { return w.length > 2 && !STOP.test(w); });
    var wantRent = /\b(rent|rental|kiraya|kiray)\b/.test(t);
    var kw = [
      [/villa/, function (l) { return /villa/i.test(l.title); }],
      [/apartment|flat/, function (l) { return /apartment/i.test(l.title); }],
      [/office/, function (l) { return /office/i.test(l.title); }],
      [/shop|retail|showroom/, function (l) { return /shop|retail|showroom/i.test(l.title); }],
      [/commercial/, function (l) { return l.type === "commercial"; }],
      [/residential|ghar|house|home/, function (l) { return l.type === "residential"; }]
    ];
    var beds = t.match(/\b(\d)\s*(?:-?\s*bed|bedroom)/);
    var marla = t.match(/\b(\d+)\s*marla\b/);
    var budget = parseBudget(t);
    var cities = ["islamabad", "rawalpindi", "lahore"];
    return listings().map(function (l) {
      var s = 0, hay = (l.title + " " + l.location + " " + l.id).toLowerCase();
      words.forEach(function (w) { if (hay.indexOf(w) > -1) s += 2; });
      kw.forEach(function (k) { if (k[0].test(t) && k[1](l)) s += 2; });
      if (beds && l.beds === +beds[1]) s += 2;
      if (marla && new RegExp("\\b" + marla[1] + " marla", "i").test(l.area)) s += 3;
      cities.forEach(function (c) { if (t.indexOf(c) > -1 && hay.indexOf(c) > -1) s += 2; });
      if (budget && l.price > budget && !ignoreBudget) return { l: l, s: -1 };
      if (wantRent !== isRental(l)) return { l: l, s: -1 };
      if (/\b(ghar|house|home|residential|apartment|flat|villa|bed|marla)\b/.test(t) && l.type === "commercial") return { l: l, s: -1 };
      if (/\b(commercial|office|shop|showroom|retail)\b/.test(t) && l.type === "residential") return { l: l, s: -1 };
      return { l: l, s: s };
    }).filter(function (x) { return x.s > 0; })
      .sort(function (a, b) { return b.s - a.s; })
      .filter(function (x, i, arr) { return x.s >= arr[0].s * 0.4; })
      .map(function (x) { return x.l; });
  }

  function nextToken() {
    var n = 0;
    try { n = parseInt(localStorage.getItem(SEQ_KEY) || "0", 10) || 0; } catch (e) {}
    n++;
    try { localStorage.setItem(SEQ_KEY, String(n)); } catch (e) {}
    return "HOMY-" + ("000" + n).slice(-4);
  }

  /* ---------- UI ---------- */
  var css =
    ".hc,.hc-launch{--b:#1E5FA8;--b-dark:#174f8f;--t:#2EC4B6;--t-dark:#138f84;--tint:#e9f9f7;--grey-bg:#F3F6FA;--grey:#5f6f82;--line:#e3eaf2;--navy:#0b1b3a;font-family:\"Instrument Sans\",system-ui,sans-serif}" +
    ".hc-launch{position:fixed;right:20px;bottom:20px;z-index:950;width:68px;height:68px;padding:0;display:grid;place-items:center;border:3px solid #fff;border-radius:50%;cursor:pointer;background:linear-gradient(145deg,#2f7fd6,var(--b) 60%,var(--b-dark));box-shadow:0 10px 30px rgba(30,95,168,.4);transition:transform .15s,box-shadow .15s}" +
    ".hc-launch:hover{transform:translateY(-2px) scale(1.05);box-shadow:0 14px 34px rgba(30,95,168,.5)}.hc-launch:focus-visible{outline:3px solid var(--t);outline-offset:3px}" +
    ".hc-launch::after,.hc-av::after{content:'';position:absolute;right:1px;bottom:2px;width:14px;height:14px;border-radius:50%;background:#22c55e;border:2.5px solid #fff}" +
    ".hc-mascot{display:block;overflow:visible}.hc-launch .hc-mascot{width:50px;height:48px;animation:hcbob 3.4s ease-in-out infinite}" +
    ".hc-eyes,.hc-arm{transform-box:fill-box}.hc-eyes{transform-origin:center;animation:hcblink 4.6s infinite}.hc-arm{transform-origin:10% 90%}.hc-antdot{animation:hcpulse 2s ease-in-out infinite}" +
    ".hc-launch.hc-wave .hc-arm{animation:hcwave .9s ease-in-out 4}.hc-launch:hover .hc-arm{animation:hcwave .9s ease-in-out infinite}" +
    ".hc-av{position:relative;flex:none;width:44px;height:44px;border-radius:50%;display:grid;place-items:center;border:2px solid rgba(255,255,255,.9);background:linear-gradient(145deg,#2f7fd6,var(--b))}.hc-av::after{width:11px;height:11px;border-width:2px;right:-2px;bottom:-1px}.hc-av .hc-mascot{width:32px;height:31px}.hc-av .hc-arm{display:none}" +
    "@keyframes hcbob{0%,100%{transform:translateY(0)}50%{transform:translateY(-2px)}}@keyframes hcblink{0%,92%,100%{transform:scaleY(1)}95%{transform:scaleY(.08)}}@keyframes hcpulse{0%,100%{opacity:1}50%{opacity:.4}}@keyframes hcwave{0%,100%{transform:rotate(0)}25%{transform:rotate(-24deg)}50%{transform:rotate(6deg)}75%{transform:rotate(-24deg)}}" +
    "@media (max-width:520px){.hc-launch{width:60px;height:60px;right:14px;bottom:14px}.hc-launch .hc-mascot{width:44px;height:42px}}" +
    "body:has(.cmp-bar:not([hidden])) .hc-launch{bottom:96px}" +
    ".hc{position:fixed;right:20px;bottom:20px;z-index:960;width:430px;max-width:calc(100vw - 24px);height:min(700px,calc(100vh - 40px));height:min(700px,calc(100dvh - 40px));display:flex;flex-direction:column;background:#fff;border:1px solid var(--line);border-radius:18px;box-shadow:0 20px 60px rgba(11,27,58,.25);overflow:hidden}" +
    ".hc[hidden],.hc-launch[hidden]{display:none}" +
    ".hc-head{display:flex;align-items:center;gap:10px;padding:14px 16px;background:var(--navy);color:#fff}" +
    ".hc-head b{font-size:17px;font-weight:600;flex:1}.hc-head small{display:block;font-weight:400;font-size:12px;opacity:.75}" +
    ".hc-x{background:none;border:0;color:#fff;font-size:24px;line-height:1;cursor:pointer;padding:4px 8px;border-radius:8px}.hc-x:hover{background:rgba(255,255,255,.12)}" +
    ".hc-log{flex:1;overflow-y:auto;padding:16px;background:var(--grey-bg);display:flex;flex-direction:column;gap:10px}" +
    ".hc-m{max-width:86%;padding:11px 15px;border-radius:14px;font-size:15.5px;line-height:1.5;white-space:pre-wrap;word-wrap:break-word}" +
    ".hc-m.bot{align-self:flex-start;background:#fff;color:var(--navy);border:1px solid var(--line);border-bottom-left-radius:4px}" +
    ".hc-m.me{align-self:flex-end;background:var(--b);color:#fff;border-bottom-right-radius:4px}" +
    ".hc-m.ok{background:var(--tint);border-color:var(--t)}.hc-m.ok .tok{display:block;font-size:22px;font-weight:700;color:var(--t-dark);letter-spacing:.04em;margin:4px 0}" +
    ".hc-chips{display:flex;flex-wrap:wrap;gap:8px;align-self:flex-start;max-width:100%}" +
    ".hc-chip{border:1px solid var(--b);background:#fff;color:var(--b);padding:9px 14px;border-radius:999px;font:500 14.5px/1.2 inherit;font-family:inherit;cursor:pointer;text-align:left}" +
    ".hc-chip:hover{background:var(--b);color:#fff}" +
    ".hc-card{align-self:flex-start;background:#fff;border:1px solid var(--line);border-radius:12px;padding:11px 14px;font-size:14.5px;color:var(--grey);max-width:92%}" +
    ".hc-card b{display:block;color:var(--navy);font-size:15.5px}.hc-card em{font-style:normal;color:var(--b);font-weight:600}" +
    ".hc-form{display:flex;gap:8px;padding:12px;border-top:1px solid var(--line);background:#fff}" +
    ".hc-in{flex:1;border:1px solid var(--line);border-radius:999px;padding:11px 16px;font:400 15.5px/1.2 inherit;font-family:inherit;color:var(--navy);outline:none;min-width:0}.hc-in:focus{border-color:var(--b);box-shadow:0 0 0 3px rgba(30,95,168,.15)}" +
    ".hc-send{border:0;background:var(--t);color:var(--navy);font:600 14.5px/1 inherit;font-family:inherit;padding:0 18px;border-radius:999px;cursor:pointer}.hc-send:hover{background:var(--t-dark);color:#fff}" +
    ".hc-nudge{position:fixed;right:20px;bottom:100px;z-index:955;max-width:300px;background:#fff;color:var(--navy);border:1px solid var(--line);border-radius:16px;border-bottom-right-radius:4px;box-shadow:0 12px 36px rgba(11,27,58,.22);padding:14px 38px 14px 16px;font-size:15px;line-height:1.5;cursor:pointer;animation:hcin .35s ease-out}" +
    ".hc-nudge[hidden]{display:none}" +
    ".hc-nudge .ur{display:block;margin-top:6px;font-size:16px;font-family:\"Noto Nastaliq Urdu\",\"Jameel Noori Nastaleeq\",\"Noto Naskh Arabic\",\"Segoe UI\",Tahoma,serif;line-height:1.9}" +
    ".hc-nudge .hc-nx{position:absolute;top:6px;right:8px;background:none;border:0;font-size:20px;line-height:1;color:var(--grey);cursor:pointer;padding:2px 6px;border-radius:6px}.hc-nudge .hc-nx:hover{background:var(--grey-bg)}" +
    "body:has(.cmp-bar:not([hidden])) .hc-nudge{bottom:176px}" +
    "@keyframes hcin{from{opacity:0;transform:translateY(8px)}to{opacity:1;transform:none}}" +
    "@media (max-width:520px){.hc-nudge{right:12px;max-width:calc(100vw - 100px)}}" +
    "@media (prefers-reduced-motion:reduce){.hc-nudge{animation:none}}" +
    ".hc-dots{align-self:flex-start;display:flex;gap:4px;padding:12px 14px;background:#fff;border:1px solid var(--line);border-radius:14px}.hc-dots i{width:6px;height:6px;border-radius:50%;background:var(--grey);animation:hcb 1s infinite}.hc-dots i:nth-child(2){animation-delay:.15s}.hc-dots i:nth-child(3){animation-delay:.3s}" +
    "@keyframes hcb{0%,60%,100%{opacity:.3}30%{opacity:1}}" +
    "@media (max-width:520px){.hc{right:0;bottom:0;width:100vw;max-width:100vw;height:100vh;height:100dvh;border-radius:0}}" +
    "@media (prefers-reduced-motion:reduce){.hc-launch,.hc-dots i{transition:none;animation:none}.hc-launch .hc-mascot,.hc-eyes,.hc-arm,.hc-antdot{animation:none!important}}";

  var MASCOT = "<svg class=\"hc-mascot\" viewBox=\"0 0 100 96\" aria-hidden=\"true\" focusable=\"false\"><g transform=\"translate(0,3)\"><g class=\"hc-ant\"><line x1=\"50\" y1=\"14\" x2=\"50\" y2=\"8\" stroke=\"#fff\" stroke-width=\"2.4\" stroke-linecap=\"round\"/><circle class=\"hc-antdot\" cx=\"50\" cy=\"6.5\" r=\"3.6\" fill=\"#7DF2E8\"/></g><rect x=\"22\" y=\"44\" width=\"56\" height=\"42\" rx=\"10\" fill=\"#fff\"/><path d=\"M13 49 L50 15 L87 49 Z\" fill=\"#2EC4B6\" stroke=\"#2EC4B6\" stroke-width=\"7\" stroke-linejoin=\"round\"/><path d=\"M27 46 L50 25 L73 46\" fill=\"none\" stroke=\"#fff\" stroke-opacity=\".6\" stroke-width=\"3\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/><circle cx=\"30\" cy=\"75\" r=\"4\" fill=\"#2EC4B6\" fill-opacity=\".4\"/><circle cx=\"70\" cy=\"75\" r=\"4\" fill=\"#2EC4B6\" fill-opacity=\".4\"/><g class=\"hc-eyes\"><ellipse cx=\"38.5\" cy=\"65\" rx=\"4.6\" ry=\"5.6\" fill=\"#1E5FA8\"/><ellipse cx=\"61.5\" cy=\"65\" rx=\"4.6\" ry=\"5.6\" fill=\"#1E5FA8\"/><circle cx=\"40.2\" cy=\"62.8\" r=\"1.7\" fill=\"#fff\"/><circle cx=\"63.2\" cy=\"62.8\" r=\"1.7\" fill=\"#fff\"/></g><path d=\"M43 75 Q50 81.5 57 75\" fill=\"none\" stroke=\"#1E5FA8\" stroke-width=\"3.2\" stroke-linecap=\"round\"/><g class=\"hc-arm\"><path d=\"M77 73 Q87 73 90 63\" fill=\"none\" stroke=\"#fff\" stroke-width=\"5\" stroke-linecap=\"round\"/><circle cx=\"90\" cy=\"60.5\" r=\"4.8\" fill=\"#fff\"/></g></g></svg>";

  var el = {}, state = { step: "idle", lead: {}, open: false, greeted: false, busy: false, focus: null };

  function make(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  }
  function scroll() { el.log.scrollTop = el.log.scrollHeight; }
  /* every bot output goes through a queue so replies always show the typing dots first */
  var Q = [], running = false;
  function q(fn, dotsMs) { Q.push({ fn: fn, ms: dotsMs || 0 }); if (!running) pump(); }
  function pump() {
    var it = Q.shift();
    if (!it) { running = false; return; }
    running = true;
    if (!it.ms) { it.fn(); return pump(); }
    var d = make("div", "hc-dots"); d.appendChild(make("i")); d.appendChild(make("i")); d.appendChild(make("i"));
    el.log.appendChild(d); scroll();
    setTimeout(function () { d.remove(); it.fn(); scroll(); pump(); }, it.ms);
  }
  /* say(text, cls, instant, after): instant skips the dots (used after a wait() that already showed them) */
  function say(text, cls, instant, after) {
    q(function () {
      var m = make("div", "hc-m bot" + (cls ? " " + cls : ""), text);
      m.setAttribute("dir", "auto");
      el.log.appendChild(m);
      if (after) after(m);
      scroll();
    }, instant ? 0 : Math.min(1400, 450 + text.length * 9));
  }
  /* wait(): shows dots (in order) until .done() is called, for async work like the webhook */
  function wait() {
    var h = { node: null, off: false };
    q(function () {
      if (h.off) return;
      var d = make("div", "hc-dots"); d.appendChild(make("i")); d.appendChild(make("i")); d.appendChild(make("i"));
      el.log.appendChild(d); h.node = d; scroll();
    });
    h.done = function () { h.off = true; if (h.node) h.node.remove(); };
    return h;
  }
  function me(text) { var m = make("div", "hc-m me", text); m.setAttribute("dir", "auto"); el.log.appendChild(m); scroll(); }
  function clearChips() { [].slice.call(el.log.querySelectorAll(".hc-chips")).forEach(function (c) { c.remove(); }); }
  function chips(items) { q(function () { renderChips(items); }); }
  function renderChips(items) {
    clearChips();
    var w = make("div", "hc-chips");
    items.forEach(function (it) {
      var b = make("button", "hc-chip", it.label);
      b.type = "button";
      b.addEventListener("click", function () { clearChips(); me(it.label); it.go(); });
      w.appendChild(b);
    });
    el.log.appendChild(w); scroll();
  }
  function card(l) { q(function () { renderCard(l); }); }
  function renderCard(l) {
    var c = make("div", "hc-card");
    c.appendChild(make("b", null, l.title));
    c.appendChild(document.createTextNode(l.location + " \u00b7 " + l.area + (l.beds ? " \u00b7 " + l.beds + " beds" : "")));
    c.appendChild(document.createElement("br"));
    c.appendChild(make("em", null, priceText(l)));
    el.log.appendChild(c);
  }
  /* ---------- Urdu script -> Roman keywords, so the same matching works for both ---------- */
  var UR = [
    ["\u0645\u06c1\u0646\u06af\u0627", "expensive"],
    ["\u0645\u06c1\u0646\u06af\u06cc", "expensive"],
    ["\u0633\u0633\u062a\u0627", "cheap"],
    ["\u0633\u0633\u062a\u06cc", "cheap"],
    ["\u0645\u0646\u0627\u0633\u0628", "fair"],
    ["\u0688\u06cc \u0627\u06cc\u0686 \u0627\u06d2", "dha"], ["\u0628\u0644\u06cc\u0648 \u0627\u06cc\u0631\u06cc\u0627", "blue area"], ["\u0627\u0633\u0644\u0627\u0645 \u0622\u0628\u0627\u062f", "islamabad"],
    ["\u0628\u062d\u0631\u06cc\u06c1", "bahria"], ["\u0631\u0627\u0648\u0644\u067e\u0646\u0688\u06cc", "rawalpindi"], ["\u0644\u0627\u06c1\u0648\u0631", "lahore"], ["\u06af\u0644\u0628\u0631\u06af", "gulberg"],
    ["\u0648\u0644\u0627", "villa"], ["\u0627\u067e\u0627\u0631\u0679\u0645\u0646\u0679", "apartment"], ["\u0641\u0644\u06cc\u0679", "apartment"], ["\u062f\u0641\u062a\u0631", "office"], ["\u062f\u06a9\u0627\u0646", "shop"], ["\u0634\u0648 \u0631\u0648\u0645", "showroom"],
    ["\u06af\u06be\u0631", "ghar"], ["\u06a9\u0631\u0627\u06cc\u06c1", "rent"], ["\u0645\u0631\u0644\u06c1", "marla"], ["\u06a9\u0631\u0648\u0691", "crore"], ["\u0644\u0627\u06a9\u06be", "lakh"], ["\u0645\u0644\u06cc\u0646", "million"],
    ["\u0628\u06cc\u0688", "bed"], ["\u062f\u06cc\u06a9\u06be\u0646\u0627", "dekhna"], ["\u062f\u06cc\u06a9\u06be\u0646\u06d2", "dekhna"], ["\u0648\u0632\u0679", "visit"], ["\u0628\u06a9", "book"], ["\u0627\u06cc\u062c\u0646\u0679", "agent"],
    ["\u06c1\u0641\u062a\u06c1", "saturday"], ["\u0627\u062a\u0648\u0627\u0631", "sunday"], ["\u067e\u06cc\u0631", "monday"], ["\u0645\u0646\u06af\u0644", "tuesday"], ["\u0628\u062f\u06be", "wednesday"], ["\u062c\u0645\u0639\u0631\u0627\u062a", "thursday"], ["\u062c\u0645\u0639\u06c1", "friday"],
    ["\u06a9\u0644", "kal"], ["\u0622\u062c", "aaj"], ["\u0627\u0633\u06a9\u0648\u0644", "school"], ["\u0633\u06a9\u0648\u0644", "school"], ["\u067e\u0627\u0631\u06a9", "park"], ["\u06c1\u0633\u067e\u062a\u0627\u0644", "hospital"], ["\u0645\u0633\u062c\u062f", "masjid"], ["\u0645\u0627\u0631\u06a9\u06cc\u0679", "market"],
    ["\u0642\u06cc\u0645\u062a", "qeemat"], ["\u06a9\u062a\u0646\u0627", "kitna"], ["\u06a9\u062a\u0646\u06cc", "kitni"], ["\u06a9\u06cc\u0627", "kya"], ["\u0633\u0644\u0627\u0645", "salam"], ["\u06c1\u06cc\u0644\u0648", "hello"]
  ];
  function normalizeUrdu(t) {
    t = String(t).replace(/[\u06f0-\u06f9]/g, function (c) { return String(c.charCodeAt(0) - 0x06f0); })
                 .replace(/[\u0660-\u0669]/g, function (c) { return String(c.charCodeAt(0) - 0x0660); });
    if (!/[\u0600-\u06ff]/.test(t)) return t;
    UR.forEach(function (p) { t = t.split(p[0]).join(" " + p[1] + " "); });
    return t.replace(/\s+/g, " ").trim();
  }

  /* ---------- answers about one listing (uses its features / nearby fields) ---------- */
  var NEAR = [
    ["school", /school|skool|college|university/, "a school"], ["park", /park/, "a park"], ["hospital", /hospital|clinic|doctor/, "a hospital"],
    ["market", /market|mall|shopping|bazaar|bazar/, "a market"], ["mosque", /mosque|masjid/, "a mosque"], ["mainroad", /main ?road|highway|motorway|\broad\b/, "the main road"]
  ];
  var FEAT = [
    [/pool|swimming/, /pool/i, "a swimming pool"], [/garden|lawn/, /garden|lawn/i, "a garden"], [/solar/, /solar/i, "solar panels"],
    [/furnish/, /furnish/i, "furnishing"], [/lift|elevator/, /lift/i, "a lift"], [/generator|backup|ups/, /generator|backup/i, "backup power"],
    [/security|guard/, /security/i, "security"], [/gym/, /gym/i, "a gym"], [/balcon|terrace/, /balcony|terrace/i, "a balcony or terrace"],
    [/basement/, /basement/i, "a basement"], [/servant|quarter/, /servant/i, "servant quarters"], [/theat?re|cinema/, /theat/i, "a home theatre"],
    [/parking|garage|porch/, /parking|porch/i, "parking"], [/\bac\b|air ?condition/, /\bAC\b|air/i, "air conditioning"]
  ];
  function answerAbout(l, t) {
    var out = [], i;
    for (i = 0; i < NEAR.length; i++) {
      if (NEAR[i][1].test(t)) {
        var m = l.nearby && l.nearby[NEAR[i][0]];
        out.push(m != null ? "Yes, " + NEAR[i][2] + " is about " + m + " minutes away." : "I don't have the distance to " + NEAR[i][2] + " for this property. Our team can confirm it for you.");
      }
    }
    if (/nearby|near by|around|aas ?paas|kareeb|qareeb|neighbou?rhood|surroundings/.test(t) && !out.length) {
      var n = l.nearby ? Object.keys(l.nearby).map(function (k) { return k.replace("mainroad", "main road") + " " + l.nearby[k] + " min"; }) : [];
      out.push(n.length ? "Nearby (by travel time): " + n.join(", ") + "." : "I don't have nearby details for this property yet. Our team can tell you.");
    }
    for (i = 0; i < FEAT.length; i++) {
      if (FEAT[i][0].test(t)) {
        var hit = (l.features || []).filter(function (f) { return FEAT[i][1].test(f); });
        if (!hit.length && FEAT[i][1].test(l.floor || "") ) hit = [l.floor];
        if (!hit.length && /parking/.test(FEAT[i][2]) && l.parking) hit = [l.parking];
        out.push(hit.length ? "Yes, it has " + FEAT[i][2] + " (" + hit.join(", ") + ")." : "I don't see " + FEAT[i][2] + " listed for this property. Our team can double-check.");
      }
    }
    if (/feature|amenit|facilit|include|specification|khasiyat|kya kya|what does it have|what.s in/.test(t) && !out.length) {
      var f = (l.features || []).slice(); if (l.floor) f.push(l.floor); if (l.parking) f.push("Parking: " + l.parking);
      out.push(f.length ? "Features: " + f.join(", ") + "." : "I don't have a features list for this property yet.");
    }
    if (/install?ment|down ?payment|advance|kist|kisht|payment plan|mortgage|loan/.test(t))
      out.push("Payment and instalment plans depend on the owner. Our team will share the exact options when they call. Would you like to book a viewing?");
    if (/price|cost|qeemat|kitna|kitni|rate|how much|rent|kiraya/.test(t) && !/installment|instalment/.test(t)) out.push(l.title + " is " + priceText(l) + ".");
    if (/fair|reasonable|expensive|cheap|overpriced|costly|worth|good (price|deal)|value for money|sasta|sasti|mehng|mahng/.test(t) && window.HomyFairPrice) out.push(window.HomyFairPrice.answer(l));
    var asking = QWORDS.test(t) || t.split(/\s+/).length <= 4;
    if (/bed(room)?s?\b|kamr/.test(t) && l.beds && asking) out.push(l.title + " has " + l.beds + " bedrooms" + (l.baths ? " and " + l.baths + " bathrooms." : "."));
    else if (/bath|washroom/.test(t) && l.baths && asking) out.push("It has " + l.baths + " bathrooms.");
    if (asking && /\b(size|area|sq ?ft|marla|kanal|square)\b/.test(t)) out.push("The area is " + l.area + ".");
    if (asking && /where|location|address|kahan|located/.test(t)) out.push("It is in " + l.location + ".");
    return out.length ? out.join("\n") : null;
  }

  /* ---------- conversation ---------- */
  function menu() {
    state.step = "idle"; state.lead = {}; state.focus = null;
    chips([
      { label: "Book a viewing", go: startBooking },
      { label: "Find a property", go: function () { say("Tell me what you are looking for, for example \"3 bed apartment in Bahria Town\" or \"office in Blue Area under 10 crore\". Roman Urdu and Urdu work too."); state.step = "search"; } },
      { label: "Ask about a property", go: startAsk },
      { label: "Talk to an agent", go: agent }
    ]);
  }
  function agent() {
    say("Our team is available Sat\u2013Thu, 9 AM to 6 PM.\nCall " + CONFIG.PHONE + " or chat on WhatsApp: " + CONFIG.WHATSAPP);
    menu();
  }
  function greet() {
    if (state.greeted) return; state.greeted = true;
    say("Assalam o Alaikum! I'm Homy Bot, here to help.\nAsk me anything in English or Urdu.\n\u0645\u06cc\u06ba \u06c1\u0648\u0645\u06cc \u0628\u0648\u0679 \u06c1\u0648\u06ba\u060c \u0645\u062f\u062f \u06a9\u06d2 \u0644\u06cc\u06d2 \u062d\u0627\u0636\u0631 \u06c1\u0648\u06ba\u06d4 \u0622\u067e \u0627\u0646\u06af\u0631\u06cc\u0632\u06cc \u06cc\u0627 \u0627\u0631\u062f\u0648 \u0645\u06cc\u06ba \u06a9\u0686\u06be \u0628\u06be\u06cc \u067e\u0648\u0686\u06be \u0633\u06a9\u062a\u06d2 \u06c1\u06cc\u06ba\u06d4");
    say("I can book a viewing, find a property, or answer questions about a listing.");
    menu();
  }

  function propertyChips(cb) {
    chips(listings().slice(0, 6).map(function (l) {
      return { label: l.title + " \u2013 " + l.location.split(",")[0], go: function () { cb(l); } };
    }));
  }

  function startAsk() {
    state.step = "askprop";
    say("Which property would you like to ask about? Pick one or type its name or area.");
    propertyChips(focusOn);
  }
  function focusOn(l) {
    state.focus = l; state.step = "idle";
    card(l);
    say("Ask me anything about it, for example \"Is it near a school?\" or \"What features does it have?\"");
    askChips(l);
  }
  function askChips(l) {
    chips([
      { label: "What features does it have?", go: function () { respondAbout(l, "what features"); } },
      { label: "What's nearby?", go: function () { respondAbout(l, "what is nearby"); } },
      { label: "Is the price fair?", go: function () { respondAbout(l, "is the price fair"); } },
      { label: "Book a viewing", go: function () { startBooking(l); } },
      { label: "Other properties", go: menu }
    ]);
  }
  function respondAbout(l, t) {
    var a = answerAbout(l, t);
    if (!a) { say("I don't have that detail for this property. Our team can confirm it when they call. Would you like a viewing?"); }
    else say(a);
    state.focus = l; state.step = "idle";
    askChips(l);
  }

  function startBooking(prefilled) {
    state.lead = {};
    if (prefilled && prefilled.id) return pickProperty(prefilled);
    state.step = "property";
    say("Which property would you like to see? Pick one or type its name or area.");
    propertyChips(pickProperty);
  }
  function pickProperty(l) {
    state.lead.property = { id: l.id, title: l.title, location: l.location, price: l.price, period: l.period || null };
    state.step = "day";
    card(l);
    askDay();
  }
  function askDay() {
    state.step = "day";
    say("Which day suits you? We show properties Saturday to Thursday.");
    chips(nextOpenDays(4).map(function (d) { return { label: d.label, go: function () { pickDay(d); } }; }));
  }
  function pickDay(d) {
    state.lead.day = d.label; state.lead.date = d.date;
    state.step = "time";
    say("What time on " + d.label + "?");
    chips(CONFIG.SLOTS.map(function (s) { return { label: s, go: function () { pickSlot(s); } }; }));
  }
  function pickSlot(s) {
    state.lead.slot = s;
    state.step = "name";
    say("Great. May I have your name?");
  }
  function askPhone() { state.step = "phone"; say("Thanks, " + state.lead.name + ". What is your phone number? Our agent will call to confirm.\n(e.g. 0300 1234567)"); }
  function confirm() {
    state.step = "confirm";
    var L = state.lead;
    say("Please confirm your viewing:\n\u2022 " + L.property.title + ", " + L.property.location + "\n\u2022 " + L.day + " (" + L.date + ") at " + L.slot + "\n\u2022 " + L.name + ", " + L.phone);
    chips([
      { label: "Confirm booking", go: submit },
      { label: "Change time", go: askDay },
      { label: "Cancel", go: function () { say("No problem, nothing was booked."); menu(); } }
    ]);
  }

  function post(payload) {
    if (!CONFIG.WEBHOOK) return Promise.resolve(null);
    var ctl = ("AbortController" in window) ? new AbortController() : null;
    var to = setTimeout(function () { ctl && ctl.abort(); }, 10000);
    return fetch(CONFIG.WEBHOOK, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload), signal: ctl ? ctl.signal : undefined
    }).then(function (r) { clearTimeout(to); if (!r.ok) throw new Error("http " + r.status); return r.json().catch(function () { return {}; }); });
  }

  function submit() {
    if (state.busy) return; state.busy = true;
    var L = state.lead;
    var lead = {
      name: L.name, phone: L.phone, property: L.property, viewing_date: L.date, viewing_day: L.day, viewing_slot: L.slot,
      source: "website-chatbot", page: location.pathname, submitted_at: new Date().toISOString()
    };
    var w = wait();
    post({ event: "viewing_booked", lead: lead }).then(function (res) {
      return { token: res && res.token };
    }, function () { return { token: null, failed: true }; }).then(function (r) {
      w.done(); state.busy = false;
      var token = r.token || nextToken();
      say("Your viewing is booked. Your reference is:", "ok", true, function (m) {
        m.appendChild(make("span", "tok", token));
        m.appendChild(document.createTextNode(L.property.title + "\n" + L.day + " at " + L.slot + "\nWe will call " + L.phone + " to confirm."));
      });
      if (r.failed) say("Note: I could not reach our booking system just now, so please keep your reference. You can also WhatsApp us: " + CONFIG.WHATSAPP);
      try { window.dispatchEvent(new CustomEvent("homy:viewing-booked", { detail: { token: token, lead: lead } })); } catch (e) {}
      state.step = "idle"; state.lead = {};
      chips([{ label: "Find another property", go: function () { say("What are you looking for?"); state.step = "search"; } }, { label: "I'm done", go: function () { say("Thank you! See you soon."); } }]);
    });
  }

  function showResults(found, intro) {
    if (!found.length) {
      say("I could not find a close match. Try another area or budget, or talk to our team.");
      chips([{ label: "Browse all listings", go: function () { location.href = "listings.html"; } }, { label: "Talk to an agent", go: agent }]);
      return;
    }
    say(intro || "Here is what I found:");
    var top = found.slice(0, 3);
    top.forEach(card);
    chips(top.map(function (l) { return { label: "Ask or book: " + l.title, go: function () { focusOn(l); } }; })
      .concat([{ label: "See all listings", go: function () { location.href = "listings.html"; } }]));
  }

  var QWORDS = /\?|^(does|do|is|are|what|how|where|which|can|any|kya|kitna|kitni|kahan)\b|\b(kya|kitna|kitni|kahan)\b/;

  function handle(text) {
    var t = text.toLowerCase();
    if (/^(hi|hello|hey|salam|assalam|aoa|slam)/.test(t) && t.length < 25 && state.step === "idle") { say("Assalam o Alaikum! How can I help you today?"); return menu(); }
    if (/\b(agent|human|call me|talk to|whatsapp|contact)\b/.test(t)) return agent();

    switch (state.step) {
      case "property":
      case "askprop":
        var f = matchListings(t), pick = state.step === "askprop" ? focusOn : pickProperty;
        if (f.length === 1) return pick(f[0]);
        if (f.length) { say("Which one do you mean?"); chips(f.slice(0, 3).map(function (l) { return { label: l.title + " \u2013 " + l.location.split(",")[0], go: function () { pick(l); } }; })); return; }
        say("I could not match that. Please pick from the options or tell me the area (e.g. Bahria Town, DHA, Blue Area)."); return;
      case "day":
        var d = parseDay(t);
        if (d === "closed") { say("We are closed on Friday. Please choose another day, Saturday to Thursday."); return; }
        if (d) return pickDay(d);
        say("Please choose a day from the options, or type a day like \"Saturday\"."); return;
      case "time":
        var s = parseSlot(t);
        if (s) return pickSlot(s);
        say("Our viewing slots are " + CONFIG.SLOTS.join(", ") + ". Which works?"); return;
      case "name":
        var nm = text.trim().replace(/\s+/g, " ");
        if (nm.length < 2 || nm.length > 60 || /\d{3,}/.test(nm)) { say("Please type your name."); return; }
        state.lead.name = nm; return askPhone();
      case "phone":
        var p = normPhone(text);
        if (!p) { say("That doesn't look like a Pakistani mobile number. Please enter it like 0300 1234567 or +92 300 1234567."); return; }
        state.lead.phone = p; return confirm();
      case "confirm":
        if (/^(yes|y|ok|okay|confirm|haan|han|ji|theek)/.test(t)) return submit();
        if (/^(no|cancel|nahi|nahin)/.test(t)) { say("No problem, nothing was booked."); return menu(); }
        say("Tap \"Confirm booking\" or type yes to confirm."); return;
    }

    /* idle / search */
    var wantsView = /\b(view|viewing|visit|see|book|appointment|dekh|dekhna|dikhao|dikhana|mulaqat)\b/.test(t);
    if (state.focus) {
      if (wantsView) return startBooking(state.focus);
      var a = answerAbout(state.focus, t);
      if (a) { say(a); return askChips(state.focus); }
    }
    var found = matchListings(t);
    if (wantsView) {
      if (found.length === 1) return startBooking(found[0]);
      if (found.length > 1) return showResults(found.slice(0, 3), "Which one would you like to see?");
      return startBooking();
    }
    if (found.length === 1 && QWORDS.test(t)) {
      var a2 = answerAbout(found[0], t);
      if (a2) { state.focus = found[0]; card(found[0]); say(a2); return askChips(found[0]); }
    }
    if (found.length) return showResults(found);
    var over = parseBudget(t) ? matchListings(t, true) : [];
    if (over.length) {
      say("Nothing matches within " + money(parseBudget(t)) + ", but these are the closest options in that area:");
      var near = over.slice().sort(function (a, b) { return a.price - b.price; }).slice(0, 2);
      near.forEach(card);
      return chips(near.map(function (l) { return { label: "Ask or book: " + l.title, go: function () { focusOn(l); } }; }).concat([{ label: "Talk to an agent", go: agent }]));
    }

    if (CONFIG.WEBHOOK) {
      var w = wait();
      post({ event: "message", text: text, context: { page: location.pathname, step: state.step, property: state.focus || null } }).then(function (res) {
        w.done(); say((res && res.reply) || "I'm not sure about that. Would you like to talk to our team?", "", true); menu();
      }, function () { w.done(); say("Sorry, I could not reach our system just now.", "", true); agent(); });
      return;
    }
    say("I can book a viewing, find a property, answer questions about a listing, or connect you with our team. What would you like?");
    menu();
  }

  function onSubmit(e) {
    e.preventDefault();
    var v = el.input.value.trim();
    if (!v || state.busy) return;
    el.input.value = "";
    clearChips(); me(v.slice(0, 500));
    handle(normalizeUrdu(v.slice(0, 500)));
  }


  /* proactive hello a few seconds after the page loads (once per browser session) */
  var NUDGE_KEY = "homy:chat-nudged", NUDGE_DELAY = 7000;
  function nudgeSeen() { try { return sessionStorage.getItem(NUDGE_KEY) === "1"; } catch (e) { return false; } }
  function nudgeMark() { try { sessionStorage.setItem(NUDGE_KEY, "1"); } catch (e) {} }
  function hideNudge() { if (el.nudge) el.nudge.hidden = true; if (el.btn) el.btn.classList.remove("hc-wave"); nudgeMark(); }
  function showNudge() {
    if (state.open || nudgeSeen() || !el.nudge) return;
    var n = el.nudge; n.hidden = false; n.textContent = ""; el.btn.classList.add("hc-wave");
    var x = make("button", "hc-nx", "\u00d7"); x.type = "button"; x.setAttribute("aria-label", "Dismiss");
    x.addEventListener("click", function (e) { e.stopPropagation(); hideNudge(); });
    n.appendChild(x);
    var d = make("div", "hc-dots"); d.style.cssText = "border:0;padding:4px 0"; d.appendChild(make("i")); d.appendChild(make("i")); d.appendChild(make("i"));
    n.appendChild(d);
    setTimeout(function () {
      if (n.hidden) return;
      d.remove();
      n.appendChild(make("div", null, "\ud83d\udc4b I'm here to help. Ask me anything in English or Urdu."));
      var ur = make("span", "ur", "\u0645\u06cc\u06ba \u0645\u062f\u062f \u06a9\u06d2 \u0644\u06cc\u06d2 \u062d\u0627\u0636\u0631 \u06c1\u0648\u06ba\u060c \u06a9\u0686\u06be \u0628\u06be\u06cc \u067e\u0648\u0686\u06be\u06cc\u06ba\u06d4");
      ur.setAttribute("dir", "rtl"); ur.setAttribute("lang", "ur"); n.appendChild(ur);
    }, 1300);
  }

  function openChat() {
    state.open = true; hideNudge(); el.box.hidden = false; el.btn.hidden = true;
    el.btn.setAttribute("aria-expanded", "true");
    greet(); setTimeout(function () { el.input.focus(); }, 50);
  }
  function closeChat() {
    state.open = false; el.box.hidden = true; el.btn.hidden = false;
    el.btn.setAttribute("aria-expanded", "false"); el.btn.focus();
  }

  function mount() {
    if (document.getElementById("homyChat")) return;
    var st = make("style"); st.textContent = css; document.head.appendChild(st);

    var btn = make("button", "hc-launch");
    btn.type = "button"; btn.setAttribute("aria-label", "Chat with Homy Bot"); btn.setAttribute("aria-expanded", "false");
    btn.innerHTML = MASCOT;

    var box = make("section", "hc"); box.id = "homyChat"; box.hidden = true;
    box.setAttribute("role", "dialog"); box.setAttribute("aria-label", "Homy Bot chat");
    var head = make("div", "hc-head");
    var title = make("b", null, "Homy Bot"); title.appendChild(make("small", null, "Ask me anything \u00b7 \u0627\u0631\u062f\u0648 / English"));
    var x = make("button", "hc-x", "\u00d7"); x.type = "button"; x.setAttribute("aria-label", "Close chat");
    var av = make("span", "hc-av"); av.setAttribute("aria-hidden", "true"); av.innerHTML = MASCOT;
    head.appendChild(av); head.appendChild(title); head.appendChild(x);
    var log = make("div", "hc-log"); log.setAttribute("role", "log"); log.setAttribute("aria-live", "polite");
    var form = make("form", "hc-form");
    var input = make("input", "hc-in"); input.type = "text"; input.placeholder = "Type your message\u2026"; input.setAttribute("aria-label", "Message"); input.autocomplete = "off"; input.maxLength = 500;
    var send = make("button", "hc-send", "Send"); send.type = "submit";
    form.appendChild(input); form.appendChild(send);
    box.appendChild(head); box.appendChild(log); box.appendChild(form);
    var nudge = make("div", "hc-nudge"); nudge.hidden = true; nudge.setAttribute("role", "status");
    nudge.addEventListener("click", function () { openChat(); });
    document.body.appendChild(btn); document.body.appendChild(nudge); document.body.appendChild(box);

    el = { btn: btn, box: box, log: log, input: input, nudge: nudge };
    setTimeout(showNudge, NUDGE_DELAY);
    btn.addEventListener("click", openChat);
    x.addEventListener("click", closeChat);
    form.addEventListener("submit", onSubmit);
    box.addEventListener("keydown", function (e) { if (e.key === "Escape") closeChat(); });
    /* data-homy-book="<listing id>" opens the chat straight into booking; data-homy-ask="<id>" opens it in "ask about this property" mode */
    document.addEventListener("click", function (e) {
      var b = e.target.closest && e.target.closest("[data-homy-book],[data-homy-ask]");
      if (!b) return;
      e.preventDefault();
      var ask = b.hasAttribute("data-homy-ask"), id = b.getAttribute(ask ? "data-homy-ask" : "data-homy-book");
      var l = listings().filter(function (x) { return x.id === id; })[0];
      openChat(); clearChips();
      if (l && ask) { me("Tell me about " + l.title); focusOn(l); }
      else if (l) { me("I want to see " + l.title); startBooking(l); }
    });
  }

  window.HomyChat = { open: function () { if (el.box) openChat(); }, _t: { answerAbout: answerAbout, normalizeUrdu: normalizeUrdu, parseBudget: parseBudget, normPhone: normPhone, parseDay: parseDay, parseSlot: parseSlot, matchListings: matchListings, money: money } };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", mount); else mount();
})();
