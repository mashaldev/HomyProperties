/* Homy Properties chatbot: books viewings inside the chat and captures the lead.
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
    ".hc-launch{position:fixed;right:20px;bottom:20px;z-index:950;display:flex;align-items:center;gap:8px;border:0;cursor:pointer;background:var(--b);color:#fff;padding:14px 20px;border-radius:999px;font:600 15px/1 inherit;font-family:inherit;box-shadow:0 10px 30px rgba(30,95,168,.35);transition:transform .15s,background .15s}" +
    ".hc-launch:hover{background:var(--b-dark);transform:translateY(-1px)}" +
    ".hc-launch svg{width:20px;height:20px;fill:none;stroke:#fff;stroke-width:2;stroke-linecap:round;stroke-linejoin:round}" +
    "body:has(.cmp-bar:not([hidden])) .hc-launch{bottom:96px}" +
    ".hc{position:fixed;right:20px;bottom:20px;z-index:960;width:380px;max-width:calc(100vw - 24px);height:min(600px,calc(100vh - 40px));height:min(600px,calc(100dvh - 40px));display:flex;flex-direction:column;background:#fff;border:1px solid var(--line);border-radius:18px;box-shadow:0 20px 60px rgba(11,27,58,.25);overflow:hidden}" +
    ".hc[hidden],.hc-launch[hidden]{display:none}" +
    ".hc-head{display:flex;align-items:center;gap:10px;padding:14px 16px;background:var(--navy);color:#fff}" +
    ".hc-head b{font-size:15.5px;font-weight:600;flex:1}.hc-head small{display:block;font-weight:400;font-size:12px;opacity:.75}" +
    ".hc-x{background:none;border:0;color:#fff;font-size:24px;line-height:1;cursor:pointer;padding:4px 8px;border-radius:8px}.hc-x:hover{background:rgba(255,255,255,.12)}" +
    ".hc-log{flex:1;overflow-y:auto;padding:16px;background:var(--grey-bg);display:flex;flex-direction:column;gap:10px}" +
    ".hc-m{max-width:86%;padding:10px 14px;border-radius:14px;font-size:14.5px;line-height:1.45;white-space:pre-wrap;word-wrap:break-word}" +
    ".hc-m.bot{align-self:flex-start;background:#fff;color:var(--navy);border:1px solid var(--line);border-bottom-left-radius:4px}" +
    ".hc-m.me{align-self:flex-end;background:var(--b);color:#fff;border-bottom-right-radius:4px}" +
    ".hc-m.ok{background:var(--tint);border-color:var(--t)}.hc-m.ok .tok{display:block;font-size:22px;font-weight:700;color:var(--t-dark);letter-spacing:.04em;margin:4px 0}" +
    ".hc-chips{display:flex;flex-wrap:wrap;gap:8px;align-self:flex-start;max-width:100%}" +
    ".hc-chip{border:1px solid var(--b);background:#fff;color:var(--b);padding:8px 13px;border-radius:999px;font:500 13.5px/1.2 inherit;font-family:inherit;cursor:pointer;text-align:left}" +
    ".hc-chip:hover{background:var(--b);color:#fff}" +
    ".hc-card{align-self:flex-start;background:#fff;border:1px solid var(--line);border-radius:12px;padding:10px 12px;font-size:13.5px;color:var(--grey);max-width:92%}" +
    ".hc-card b{display:block;color:var(--navy);font-size:14.5px}.hc-card em{font-style:normal;color:var(--b);font-weight:600}" +
    ".hc-form{display:flex;gap:8px;padding:12px;border-top:1px solid var(--line);background:#fff}" +
    ".hc-in{flex:1;border:1px solid var(--line);border-radius:999px;padding:11px 16px;font:400 14.5px/1.2 inherit;font-family:inherit;color:var(--navy);outline:none;min-width:0}.hc-in:focus{border-color:var(--b);box-shadow:0 0 0 3px rgba(30,95,168,.15)}" +
    ".hc-send{border:0;background:var(--t);color:var(--navy);font:600 14.5px/1 inherit;font-family:inherit;padding:0 18px;border-radius:999px;cursor:pointer}.hc-send:hover{background:var(--t-dark);color:#fff}" +
    ".hc-dots{align-self:flex-start;display:flex;gap:4px;padding:12px 14px;background:#fff;border:1px solid var(--line);border-radius:14px}.hc-dots i{width:6px;height:6px;border-radius:50%;background:var(--grey);animation:hcb 1s infinite}.hc-dots i:nth-child(2){animation-delay:.15s}.hc-dots i:nth-child(3){animation-delay:.3s}" +
    "@keyframes hcb{0%,60%,100%{opacity:.3}30%{opacity:1}}" +
    "@media (max-width:520px){.hc{right:0;bottom:0;width:100vw;max-width:100vw;height:100vh;height:100dvh;border-radius:0}}" +
    "@media (prefers-reduced-motion:reduce){.hc-launch,.hc-dots i{transition:none;animation:none}}";

  var el = {}, state = { step: "idle", lead: {}, open: false, greeted: false, busy: false };

  function make(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  }
  function scroll() { el.log.scrollTop = el.log.scrollHeight; }
  function say(text, cls) { var m = make("div", "hc-m bot" + (cls ? " " + cls : ""), text); el.log.appendChild(m); scroll(); return m; }
  function me(text) { el.log.appendChild(make("div", "hc-m me", text)); scroll(); }
  function clearChips() { [].slice.call(el.log.querySelectorAll(".hc-chips")).forEach(function (c) { c.remove(); }); }
  function chips(items) {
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
  function card(l) {
    var c = make("div", "hc-card");
    c.appendChild(make("b", null, l.title));
    c.appendChild(document.createTextNode(l.location + " \u00b7 " + l.area + (l.beds ? " \u00b7 " + l.beds + " beds" : "")));
    c.appendChild(document.createElement("br"));
    c.appendChild(make("em", null, priceText(l)));
    el.log.appendChild(c);
  }
  function typing(ms, fn) {
    var d = make("div", "hc-dots"); d.appendChild(make("i")); d.appendChild(make("i")); d.appendChild(make("i"));
    el.log.appendChild(d); scroll();
    setTimeout(function () { d.remove(); fn(); }, ms);
  }

  /* ---------- conversation ---------- */
  function menu() {
    state.step = "idle"; state.lead = {};
    chips([
      { label: "Book a viewing", go: startBooking },
      { label: "Find a property", go: function () { say("Tell me what you are looking for, for example \"3 bed apartment in Bahria Town\" or \"office in Blue Area under 10 crore\". Roman Urdu works too.", ""); state.step = "search"; } },
      { label: "Talk to an agent", go: agent }
    ]);
  }
  function agent() {
    say("Our team is available Sat\u2013Thu, 9 AM to 6 PM.\nCall " + CONFIG.PHONE + " or chat on WhatsApp: " + CONFIG.WHATSAPP);
    menu();
  }
  function greet() {
    if (state.greeted) return; state.greeted = true;
    say("Assalam o Alaikum! Welcome to Homy Properties.\nI can book a property viewing for you or help you find a property. How can I help?");
    menu();
  }

  function startBooking(prefilled) {
    state.lead = {};
    if (prefilled && prefilled.id) return pickProperty(prefilled);
    state.step = "property";
    say("Which property would you like to see? Pick one or type its name or area.");
    chips(listings().slice(0, 6).map(function (l) {
      return { label: l.title + " \u2013 " + l.location.split(",")[0], go: function () { pickProperty(l); } };
    }));
  }
  function pickProperty(l) {
    state.lead.property = { id: l.id, title: l.title, location: l.location, price: l.price, period: l.period || null };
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
    var d = make("div", "hc-dots"); d.appendChild(make("i")); d.appendChild(make("i")); d.appendChild(make("i")); el.log.appendChild(d); scroll();
    post({ event: "viewing_booked", lead: lead }).then(function (res) {
      return { token: res && res.token, sent: !!res };
    }, function () { return { token: null, sent: false, failed: true }; }).then(function (r) {
      d.remove(); state.busy = false;
      var token = r.token || nextToken();
      var m = say("Your viewing is booked. Your reference is:", "ok");
      var t = make("span", "tok", token); m.appendChild(t);
      m.appendChild(document.createTextNode(L.property.title + "\n" + L.day + " at " + L.slot + "\nWe will call " + L.phone + " to confirm."));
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
    chips(top.map(function (l) { return { label: "Book viewing: " + l.title, go: function () { startBooking(l); } }; })
      .concat([{ label: "See all listings", go: function () { location.href = "listings.html"; } }]));
  }

  function handle(text) {
    var t = text.toLowerCase();
    if (/^(hi|hello|hey|salam|assalam|aoa|slam)/.test(t) && t.length < 25 && state.step === "idle") { say("Assalam o Alaikum! How can I help you today?"); return menu(); }
    if (/\b(agent|human|call me|talk to|whatsapp|contact)\b/.test(t)) return agent();

    switch (state.step) {
      case "property":
        var f = matchListings(text);
        if (f.length === 1 || (f.length && f[0])) { if (f.length === 1) return pickProperty(f[0]); return showResults(f.slice(0, 3), "Which one do you mean?"); }
        say("I could not match that. Please pick from the options or tell me the area (e.g. Bahria Town, DHA, Blue Area)."); return;
      case "day":
        var d = parseDay(text);
        if (d === "closed") { say("We are closed on Friday. Please choose another day, Saturday to Thursday."); return; }
        if (d) return pickDay(d);
        say("Please choose a day from the options, or type a day like \"Saturday\"."); return;
      case "time":
        var s = parseSlot(text);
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

    /* idle / search: viewing intent, otherwise search, otherwise n8n */
    var wantsView = /\b(view|viewing|visit|see|book|appointment|dekh|dekhna|dikhao|dikhana|mulaqat)\b/.test(t);
    var found = matchListings(text);
    if (wantsView) {
      if (found.length === 1) return startBooking(found[0]);
      if (found.length > 1) return showResults(found.slice(0, 3), "Which one would you like to see?");
      return startBooking();
    }
    if (found.length) return showResults(found);
    var over = parseBudget(t) ? matchListings(text, true) : [];
    if (over.length) {
      say("Nothing matches within " + money(parseBudget(t)) + ", but these are the closest options in that area:");
      var near = over.slice().sort(function (a, b) { return a.price - b.price; }).slice(0, 2);
      near.forEach(card);
      return chips(near.map(function (l) { return { label: "Book viewing: " + l.title, go: function () { startBooking(l); } }; }).concat([{ label: "Talk to an agent", go: agent }]));
    }

    if (CONFIG.WEBHOOK) {
      var dots = make("div", "hc-dots"); dots.appendChild(make("i")); dots.appendChild(make("i")); dots.appendChild(make("i")); el.log.appendChild(dots); scroll();
      post({ event: "message", text: text, context: { page: location.pathname, step: state.step } }).then(function (res) {
        dots.remove(); say((res && res.reply) || "I'm not sure about that. Would you like to talk to our team?"); menu();
      }, function () { dots.remove(); say("Sorry, I could not reach our system just now."); agent(); });
      return;
    }
    say("I can book a viewing, help you find a property, or connect you with our team. What would you like?");
    menu();
  }

  function onSubmit(e) {
    e.preventDefault();
    var v = el.input.value.trim();
    if (!v || state.busy) return;
    el.input.value = "";
    clearChips(); me(v.slice(0, 500));
    handle(v.slice(0, 500));
  }

  function openChat() {
    state.open = true; el.box.hidden = false; el.btn.hidden = true;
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
    btn.type = "button"; btn.setAttribute("aria-label", "Chat with Homy Properties"); btn.setAttribute("aria-expanded", "false");
    btn.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12Z"/></svg><span>Chat with us</span>';

    var box = make("section", "hc"); box.id = "homyChat"; box.hidden = true;
    box.setAttribute("role", "dialog"); box.setAttribute("aria-label", "Homy Properties chat");
    var head = make("div", "hc-head");
    var title = make("b", null, "Homy Assistant"); title.appendChild(make("small", null, "Book a viewing \u00b7 Find a property"));
    var x = make("button", "hc-x", "\u00d7"); x.type = "button"; x.setAttribute("aria-label", "Close chat");
    head.appendChild(title); head.appendChild(x);
    var log = make("div", "hc-log"); log.setAttribute("role", "log"); log.setAttribute("aria-live", "polite");
    var form = make("form", "hc-form");
    var input = make("input", "hc-in"); input.type = "text"; input.placeholder = "Type your message\u2026"; input.setAttribute("aria-label", "Message"); input.autocomplete = "off"; input.maxLength = 500;
    var send = make("button", "hc-send", "Send"); send.type = "submit";
    form.appendChild(input); form.appendChild(send);
    box.appendChild(head); box.appendChild(log); box.appendChild(form);
    document.body.appendChild(btn); document.body.appendChild(box);

    el = { btn: btn, box: box, log: log, input: input };
    btn.addEventListener("click", openChat);
    x.addEventListener("click", closeChat);
    form.addEventListener("submit", onSubmit);
    box.addEventListener("keydown", function (e) { if (e.key === "Escape") closeChat(); });
    /* any element with data-homy-book="<listing id>" opens the chat straight into booking */
    document.addEventListener("click", function (e) {
      var b = e.target.closest && e.target.closest("[data-homy-book]");
      if (!b) return;
      e.preventDefault();
      var l = listings().filter(function (x) { return x.id === b.getAttribute("data-homy-book"); })[0];
      openChat(); clearChips();
      if (l) { me("I want to see " + l.title); startBooking(l); }
    });
  }

  window.HomyChat = { open: function () { if (el.box) openChat(); }, _t: { parseBudget: parseBudget, normPhone: normPhone, parseDay: parseDay, parseSlot: parseSlot, matchListings: matchListings, money: money } };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", mount); else mount();
})();
