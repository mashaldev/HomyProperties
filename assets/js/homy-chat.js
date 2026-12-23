/* Haya: books visits inside the chat, answers questions about a listing, runs a guided budget search
   and captures leads for the CRM (Automation 1).
   Drop-in: <script src="assets/js/homy-chat.js" defer></script> before </body> on every page.
   Reads HOMY_LISTINGS (from assets/js/listings-data.js). Each listing may carry
   status: "Available" | "Reserved" | "Sold" (from inventory). The bot only lists and books Available units.

   n8n: set CONFIG.WEBHOOK (or window.HOMY_CHAT_WEBHOOK before this script loads).
   The widget POSTs JSON { event, lead:{...} } for these events:
     viewing_booked  a visit was booked (reply { token:"..." } with the POS queue token; no token = none shown)
     lead_captured   saved search / budget search lead (name, phone, consent, budget, area, property_type)
     handoff         "Talk to an agent": same lead fields + lead.context { property, search, last_questions }
     opt_out         visitor typed STOP / unsubscribe: put lead.phone on the do-not-contact list
   and { event:"message", text, context } for questions it cannot answer (reply { reply:"..." }).
   Every lead carries: name, phone, email (null), budget, area, property_type, property_id, property,
   interest (Buy | Rent | Installment), source ("Chatbot"), consent (true/false), consent_date, consent_source.
   With no webhook set nothing is sent: the bot tells the visitor to call or WhatsApp instead. */
(function () {
  "use strict";
  var CONFIG = {
    WEBHOOK: window.HOMY_CHAT_WEBHOOK || "https://miral.app.n8n.cloud/webhook/homy-leads-v2",   /* e.g. "https://YOUR-N8N/webhook/homy-chat" */
    /* AI layer (Gemini via n8n). Paste the Production URL of the "Haya AI" workflow, or set window.HOMY_CHAT_AI_WEBHOOK.
       Empty = AI off, Haya behaves exactly as before. */
    AI_WEBHOOK: window.HOMY_CHAT_AI_WEBHOOK || "https://poision.app.n8n.cloud/webhook/haya-ai",
    /* Urdu voice (Gemini speech via n8n). Sends { text } and gets { ok, pcm, rate }. Empty = browser voice only. */
    VOICE_WEBHOOK: window.HOMY_CHAT_VOICE_WEBHOOK || "https://poision.app.n8n.cloud/webhook/haya-voice",
    AI_MAX_PER_SESSION: 30,                    /* AI replies per visitor per page session: protects your free quota */
    WHATSAPP: "https://wa.me/923181118989",
    PHONE: "+92 318 111 8989",
    PRIVACY_URL: "/website-pages/privacy-policy.html",
    OPEN_DAYS: [6, 0, 1, 2, 3, 4],             /* Sat-Thu; Friday (5) closed */
    SLOTS: ["10:00 AM", "12:00 PM", "2:00 PM", "4:00 PM"],
    /* budget chips for the guided search (client content: replace with the approved ranges) */
    BUDGETS: {
      buy:  [{ label: "Under 3 Crore", max: 30000000 }, { label: "Under 5 Crore", max: 50000000 }, { label: "Under 8 Crore", max: 80000000 }, { label: "Under 10 Crore", max: 100000000 }],
      rent: [{ label: "Under 1 Lakh", max: 100000 }, { label: "Under 2 Lakh", max: 200000 }, { label: "Under 4 Lakh", max: 400000 }]
    }
  };
  /* wording the client can edit without touching the logic */
  var SCRIPT = {
    welcome: "Hi, I am Haya, Your Homy AI Assistant. How can I help you?",
    welcome2: "I can book a visit, find a property, or answer questions about a listing. You can type or tap the voice button and speak.\n\u0622\u067e \u0627\u0631\u062f\u0648 \u06cc\u0627 \u0627\u0646\u06af\u0631\u06cc\u0632\u06cc \u0645\u06cc\u06ba \u0644\u06a9\u06be \u06cc\u0627 \u0628\u0648\u0644 \u0633\u06a9\u062a\u06d2 \u06c1\u06cc\u06ba\u06d4",
    consent: "I agree to receive property updates from Homy Properties by WhatsApp, SMS or email. Reply STOP anytime to unsubscribe.",
    consentYes: "Yes, I agree",
    consentNo: "No, thanks",
    consentThanks: "Thank you. You will receive property updates, and you can reply STOP anytime.",
    consentDeclined: "No problem. We will only use your details for this request.",
    hours: "Our team is available Sat\u2013Thu, 9 AM to 6 PM.",
    agentAsk: "I can pass your details to an agent, or you can call or WhatsApp us.",
    handoffDone: "Thank you, {name}. An agent will contact you shortly.",
    leadDone: "Thank you, {name}. We have saved your request and our team will be in touch.",
    saveSearch: "I can save your search and have our team contact you when a match comes up. I will ask for your name, phone and your consent to receive updates.",
    noMatch: "I could not find a close match. Try another area or budget, or talk to our team.",
    teamConfirm: "Our team can confirm it when they call. Would you like a visit?",
    sendFailed: "I could not send this to our team just now, so it has not been recorded.",
    optOutDone: "Done. You are unsubscribed and will not receive property updates or campaign messages from us. We will still answer enquiries you send us.",
    notSure: "I'm not sure about that. Would you like to talk to our team?",
    fallback: "I can book a visit, find a property, answer questions about a listing, or connect you with our team. What would you like?"
  };
  var DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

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
  function matchListings(text, ignoreBudget, includeAll) {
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
    return (includeAll ? listings() : listings().filter(isAvail)).map(function (l) {
      var s = 0, hay = (l.title + " " + l.location + " " + l.id).toLowerCase();
      words.forEach(function (w) { if (hay.indexOf(w) > -1) s += 2; });
      kw.forEach(function (k) { if (k[0].test(t) && k[1](l)) s += 2; });
      if (beds && l.beds === +beds[1]) s += 2;
      if (marla && new RegExp("\\b" + marla[1] + " marla", "i").test(l.area)) s += 3;
      cities.forEach(function (c) { if (t.indexOf(c) > -1 && hay.indexOf(c) > -1) s += 2; });
      if (budget && l.price > budget && !ignoreBudget) return { l: l, s: -1 };
      if (wantRent !== isRental(l)) return { l: l, s: -1 };
      if (/\b(ghar|houses?|homes?|residential|apartments?|flats?|villas?|beds?|marla)\b/.test(t) && l.type === "commercial") return { l: l, s: -1 };
      if (/\b(commercial|offices?|shops?|showrooms?|retail)\b/.test(t) && l.type === "residential") return { l: l, s: -1 };
      return { l: l, s: s };
    }).filter(function (x) { return x.s > 0; })
      .sort(function (a, b) { return b.s - a.s; })
      .filter(function (x, i, arr) { return x.s >= arr[0].s * 0.4; })
      .map(function (x) { return x.l; });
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
    ".hc-card a{color:var(--b);font-weight:600;font-size:13.5px;text-decoration:none}.hc-card a:hover{text-decoration:underline}" +
    ".hc-m a{color:var(--b);font-weight:600}" +
    ".hc-card b{display:block;color:var(--navy);font-size:15.5px}.hc-card em{font-style:normal;color:var(--b);font-weight:600}" +
    ".hc-form{display:flex;gap:8px;padding:12px;border-top:1px solid var(--line);background:#fff}" +
    ".hc-in{flex:1;border:1px solid var(--line);border-radius:999px;padding:11px 16px;font:400 15.5px/1.2 inherit;font-family:inherit;color:var(--navy);outline:none;min-width:0}.hc-in:focus{border-color:var(--b);box-shadow:0 0 0 3px rgba(30,95,168,.15)}" +
    ".hc-send{border:0;background:var(--t);color:var(--navy);font:600 14.5px/1 inherit;font-family:inherit;padding:0 18px;border-radius:999px;cursor:pointer}.hc-send:hover{background:var(--t-dark);color:#fff}" +
    ".hc-nudge{position:fixed;right:20px;bottom:100px;z-index:955;max-width:300px;background:#fff;color:var(--navy);border:1px solid var(--line);border-radius:16px;border-bottom-right-radius:4px;box-shadow:0 12px 36px rgba(11,27,58,.22);padding:14px 38px 14px 16px;font-size:15px;line-height:1.5;cursor:pointer;animation:hcin .35s ease-out}" +
    ".hc-nudge[hidden]{display:none}" +
    ".hc-nudge .ur{display:block;margin-top:6px;font-size:16px;font-family:\"Noto Nastaliq Urdu\",\"Jameel Noori Nastaleeq\",\"Noto Naskh Arabic\",\"Segoe UI\",Tahoma,serif;line-height:1.9}" +
    ".hc-nudge .hc-nx{position:absolute;top:4px;right:6px;background:none;border:0;font-size:24px;line-height:1;color:#0B1B3A;cursor:pointer;padding:4px 8px;border-radius:6px}.hc-nudge .hc-nx:hover{background:var(--grey-bg)}" +
    "body:has(.cmp-bar:not([hidden])) .hc-nudge{bottom:176px}" +
    "@keyframes hcin{from{opacity:0;transform:translateY(8px)}to{opacity:1;transform:none}}" +
    "@media (max-width:520px){.hc-nudge{right:12px;max-width:calc(100vw - 100px)}}" +
    "@media (prefers-reduced-motion:reduce){.hc-nudge{animation:none}}" +
    ".hc-dots{align-self:flex-start;display:flex;gap:4px;padding:12px 14px;background:#fff;border:1px solid var(--line);border-radius:14px}.hc-dots i{width:6px;height:6px;border-radius:50%;background:var(--grey);animation:hcb 1s infinite}.hc-dots i:nth-child(2){animation-delay:.15s}.hc-dots i:nth-child(3){animation-delay:.3s}" +
    "@keyframes hcb{0%,60%,100%{opacity:.3}30%{opacity:1}}" +
    "@media (max-width:520px){.hc{right:10px;bottom:10px;left:10px;width:auto;max-width:none;height:min(540px,calc(100vh - 96px));height:min(540px,calc(100dvh - 96px));border-radius:16px}}" +
    "@media (prefers-reduced-motion:reduce){.hc-launch,.hc-dots i{transition:none;animation:none}.hc-launch .hc-mascot,.hc-eyes,.hc-arm,.hc-antdot{animation:none!important}}";

  var MASCOT = "<svg class=\"hc-mascot\" viewBox=\"0 0 100 96\" aria-hidden=\"true\" focusable=\"false\"><g transform=\"translate(0,3)\"><g class=\"hc-ant\"><line x1=\"50\" y1=\"14\" x2=\"50\" y2=\"8\" stroke=\"#fff\" stroke-width=\"2.4\" stroke-linecap=\"round\"/><circle class=\"hc-antdot\" cx=\"50\" cy=\"6.5\" r=\"3.6\" fill=\"#7DF2E8\"/></g><rect x=\"22\" y=\"44\" width=\"56\" height=\"42\" rx=\"10\" fill=\"#fff\"/><path d=\"M13 49 L50 15 L87 49 Z\" fill=\"#2EC4B6\" stroke=\"#2EC4B6\" stroke-width=\"7\" stroke-linejoin=\"round\"/><path d=\"M27 46 L50 25 L73 46\" fill=\"none\" stroke=\"#fff\" stroke-opacity=\".6\" stroke-width=\"3\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/><circle cx=\"30\" cy=\"75\" r=\"4\" fill=\"#2EC4B6\" fill-opacity=\".4\"/><circle cx=\"70\" cy=\"75\" r=\"4\" fill=\"#2EC4B6\" fill-opacity=\".4\"/><g class=\"hc-eyes\"><ellipse cx=\"38.5\" cy=\"65\" rx=\"4.6\" ry=\"5.6\" fill=\"#1E5FA8\"/><ellipse cx=\"61.5\" cy=\"65\" rx=\"4.6\" ry=\"5.6\" fill=\"#1E5FA8\"/><circle cx=\"40.2\" cy=\"62.8\" r=\"1.7\" fill=\"#fff\"/><circle cx=\"63.2\" cy=\"62.8\" r=\"1.7\" fill=\"#fff\"/></g><path d=\"M43 75 Q50 81.5 57 75\" fill=\"none\" stroke=\"#1E5FA8\" stroke-width=\"3.2\" stroke-linecap=\"round\"/><g class=\"hc-arm\"><path d=\"M77 73 Q87 73 90 63\" fill=\"none\" stroke=\"#fff\" stroke-width=\"5\" stroke-linecap=\"round\"/><circle cx=\"90\" cy=\"60.5\" r=\"4.8\" fill=\"#fff\"/></g></g></svg>";


  css += ".hc-launch{width:72px;height:72px;border:0;border-radius:0;background:none;box-shadow:none;filter:drop-shadow(0 0 1.5px #fff) drop-shadow(0 8px 14px rgba(30,95,168,.45))}" +
    ".hc-launch:hover{box-shadow:none}.hc-launch::after{right:4px;bottom:6px}" +
    ".hc-ic{display:block;width:100%;height:100%;overflow:visible}.hc-launch .hc-ic{width:64px;height:64px}" +
    ".hc-launch .hc-d{animation:hcdot 1.6s ease-in-out infinite;transform-box:fill-box;transform-origin:center}.hc-launch .hc-d2{animation-delay:.15s}.hc-launch .hc-d3{animation-delay:.3s}" +
    "@keyframes hcdot{0%,60%,100%{transform:translateY(0)}30%{transform:translateY(-5px)}}" +
    "@media (max-width:520px){.hc-launch{width:64px;height:64px}.hc-launch .hc-ic{width:56px;height:56px}}" +
    ".hc-av{width:42px;height:42px;border:0;border-radius:0;background:none}.hc-av::after{right:-1px;bottom:1px}" +
    ".hc-head .hc-ic-h{fill:#fff;stroke:#fff}.hc-head .hc-d{fill:#1E5FA8}.hc-head .hc-d2{fill:#2EC4B6}" +
    ".hc-log{background:#fff;gap:14px}" +
    ".hc-row{display:flex;align-items:flex-start;gap:10px;max-width:100%}.hc-row.me{align-self:flex-end}" +
    ".hc-mav{flex:none;width:34px;height:34px;margin-top:2px}" +
    ".hc-col{display:flex;flex-direction:column;gap:6px;min-width:0;max-width:calc(100% - 44px)}.hc-row.me .hc-col{align-items:flex-end;max-width:94%}" +
    ".hc-row .hc-m{max-width:100%}" +
    ".hc-m.bot{background:#E8EEF6;color:#3d5170;border:0;border-radius:14px;padding:14px 18px;font-size:16px}" +
    ".hc-m.bot.ok{background:var(--tint);border:1px solid var(--t)}.hc-m.me{border-radius:14px;padding:14px 18px;font-size:16px}" +
    ".hc-ts{font-size:13px;color:#6b7a90}" +
    ".hc-card,.hc-dots{margin-left:44px}.hc-chips{margin-left:44px;max-width:calc(100% - 44px)}.hc-dots{background:#E8EEF6;border:0}" +
    ".hc-note{align-self:center;text-align:center;font-size:13px;color:var(--grey);max-width:90%}" +
    ".hc-form{align-items:center}" +
    ".hc-mic{flex:none;width:44px;height:44px;padding:0;display:grid;place-items:center;border:1px solid var(--b);background:#fff;color:var(--b);border-radius:14px;cursor:pointer}.hc-mic:hover{background:var(--tint)}" +
    ".hc-mic.on{background:#e5484d;border-color:#e5484d;color:#fff;animation:hcrec 1.2s ease-in-out infinite}" +
    "@keyframes hcrec{0%,100%{box-shadow:0 0 0 0 rgba(229,72,77,.45)}50%{box-shadow:0 0 0 8px rgba(229,72,77,0)}}" +
    ".hc-lang{flex:none;display:flex;gap:2px;padding:3px;border:0;border-radius:10px;background:rgba(255,255,255,.16);cursor:pointer;font-family:inherit}" +
    ".hc-lg{padding:5px 9px;border-radius:8px;font-size:12.5px;font-weight:600;line-height:1.3;color:#fff}.hc-lg.on{background:#fff;color:var(--navy)}" +
    ".hc-head b{min-width:0}.hc-head small{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}" +
    ".hc.ur .hc-m,.hc.ur .hc-chip,.hc.ur .hc-card,.hc.ur .hc-in,.hc.ur .hc-note,.hc.ur .hc-head small{font-family:\"Noto Nastaliq Urdu\",\"Jameel Noori Nastaleeq\",\"Noto Naskh Arabic\",\"Segoe UI\",Tahoma,serif}" +
    ".hc.ur .hc-m{line-height:2.1;font-size:15.5px}.hc.ur .hc-chip{line-height:1.9;font-size:14px}.hc.ur .hc-card{line-height:1.9}" +
    ".hc-spk{display:grid;place-items:center;background:none;border:0;color:#fff;padding:6px 8px;border-radius:8px;cursor:pointer}.hc-spk:hover{background:rgba(255,255,255,.12)}" +
    ".hc-spk[aria-pressed=false] .hc-w{display:none}.hc-spk[aria-pressed=true] .hc-sl{display:none}" +
    "@media (prefers-reduced-motion:reduce){.hc-launch .hc-d,.hc-mic.on{animation:none}}";

  css += ".hc-av{background:#fff;border-radius:12px;padding:4px;width:44px;height:44px}.hc-av::after{right:-3px;bottom:-3px}" +
    ".hc-launch .hc-ic{animation:hcbob 3.4s ease-in-out infinite}.hc-launch:hover .hc-ic{animation-duration:1.2s}" +
    ".hc-mav .hc-ic{width:100%;height:100%}.hc-av .hc-ic{width:100%;height:100%}" +
    "@media (prefers-reduced-motion:reduce){.hc-launch .hc-ic{animation:none}}";
  /* chimney smoke, eyes that look around, and options shown as stacked buttons inside the message */
  css += ".hc-sm{fill:#E3EFFB;opacity:0;transform-box:fill-box;transform-origin:center;animation:hcsmoke 3.6s ease-out infinite}" +
    ".hc-sm2{animation-delay:1.2s}.hc-sm3{animation-delay:2.4s}" +
    "@keyframes hcsmoke{0%{opacity:0;transform:translate(0,0) scale(.5)}15%{opacity:1}100%{opacity:0;transform:translate(90px,-300px) scale(2.1)}}" +
    ".hc-mav .hc-smoke{display:none}" +
    ".hc-look{transform:translate(var(--hx,0px),var(--hy,0px));transition:transform .35s ease-out}" +
    ".hc-chips{flex-direction:column;flex-wrap:nowrap;align-items:stretch;gap:10px}" +
    ".hc-chip{display:block;width:100%;box-sizing:border-box;background:#fff;color:var(--navy);border:1px solid #d5dce7;border-radius:10px;padding:13px 16px;font-family:inherit;font-size:15.5px;font-weight:500;line-height:1.35;text-align:start;white-space:normal;transition:border-color .15s,color .15s,box-shadow .15s}" +
    ".hc-chip:hover{background:#fff;color:var(--b);border-color:var(--b);box-shadow:0 2px 8px rgba(30,95,168,.15)}" +
    ".hc-chip:focus-visible{outline:2px solid var(--b);outline-offset:2px}" +
    ".hc-m .hc-chips{margin:14px 0 0;max-width:none;width:100%}" +
    ".hc-m.hc-has-chips{align-self:stretch}" +
    "@media (prefers-reduced-motion:reduce){.hc-sm{animation:none;opacity:0}.hc-look{transition:none}}";

  css += ".hc{width:640px;max-width:calc(100vw - 24px);height:min(580px,calc(100vh - 40px));height:min(580px,calc(100dvh - 40px));border-radius:16px}" +
    ".hc-head{padding:16px 22px}" +
    ".hc-log{padding:22px 26px;gap:20px}" +
    ".hc-row{gap:12px}.hc-col{gap:8px;max-width:calc(100% - 46px)}.hc-row.me .hc-col{max-width:92%}" +
    ".hc-m.bot,.hc-m.me{padding:16px 22px;font-size:16px;line-height:1.65;border-radius:16px}" +
    ".hc-m.bot{border-bottom-left-radius:6px}.hc-m.me{border-bottom-right-radius:6px}" +
    ".hc-ts{margin-top:2px;padding:0 4px}" +
    ".hc-card,.hc-dots{margin-left:46px}.hc-card{padding:14px 18px;line-height:1.6;max-width:80%}" +
    ".hc-chips{margin-left:46px;max-width:calc(100% - 46px);gap:10px}.hc-chip{padding:11px 18px}" +
    ".hc-form{padding:14px 20px;gap:10px}.hc-in{padding:13px 20px}" +
    "@media (max-width:520px){.hc{right:10px;bottom:10px;left:10px;width:auto;max-width:none;height:min(540px,calc(100vh - 96px));height:min(540px,calc(100dvh - 96px));border-radius:16px}.hc-log{padding:16px 14px;gap:16px}.hc-m.bot,.hc-m.me{padding:14px 16px}.hc-row.me .hc-col{max-width:94%}.hc-form{padding:12px}}";
  /* Haya: the full-body looping video IS the chat launcher (transparent WebM; animated WebP on Safari/iOS; still poster for reduced motion) */
  var FACE = "<img class='hc-face' src='/assets/images/haya/homy-haya-face.png' alt='' width='80' height='80' decoding='async'>";
  var MASCOT_VIDEO = (function () {
    var ua = navigator.userAgent || "", webkit = /iPad|iPhone|iPod/.test(ua) || (/^((?!chrome|android|crios|fxios|edg).)*safari/i.test(ua));
    var still = window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (still) return "<img class='hc-vid' src='/assets/images/haya/homy-haya-poster.png' alt='' width='150' height='225'>";
    if (webkit) return "<img class='hc-vid' src='/assets/images/haya/homy-haya-loop.webp' alt='' width='150' height='225'>";
    return "<video class='hc-vid' src='/assets/videos/haya/homy-haya-loop.webm' poster='/assets/images/haya/homy-haya-poster.png' width='150' height='225' autoplay loop muted playsinline preload='auto' disablepictureinpicture tabindex='-1' aria-hidden='true'></video>";
  })();
  css += ".hc-launch{width:150px;height:225px;right:-20px;bottom:0;padding:0;border:0;border-radius:0;background:none;box-shadow:none;overflow:visible;filter:drop-shadow(0 10px 12px rgba(11,27,58,.28));transition:transform .18s}" +
    ".hc-launch:hover{transform:translateY(-4px) scale(1.04);box-shadow:none}.hc-launch::after{display:none}" +
    ".hc-launch .hc-vid{display:block;width:100%;height:100%;object-fit:contain;pointer-events:none;background:none}" +
    "body:has(.cmp-bar:not([hidden])) .hc-launch{bottom:90px}" +
    ".hc-nudge{right:16px;bottom:230px}body:has(.cmp-bar:not([hidden])) .hc-nudge{bottom:320px}" +
    ".hc-av,.hc-mav{background:#dbeafe;border-radius:50%;padding:0;overflow:hidden}.hc-av{width:44px;height:44px}.hc-av::after{display:none}" +
    ".hc-face{display:block;width:100%;height:100%;object-fit:cover;object-position:50% 20%}" +
    "@media (max-width:520px){.hc-launch{width:108px;height:162px;right:6px;bottom:4px}.hc-nudge{right:12px;bottom:172px;max-width:calc(100vw - 40px)}body:has(.cmp-bar:not([hidden])) .hc-launch{bottom:84px}body:has(.cmp-bar:not([hidden])) .hc-nudge{bottom:252px}}";


  /* chat polish: user messages use the full width, language toggle + send icons, no layout jump when Urdu loads */
  css += ".hc-log{overflow-x:hidden}" +
    ".hc-row{width:100%;box-sizing:border-box}.hc-row.me{align-self:stretch;justify-content:flex-end}" +
    ".hc-col{max-width:calc(100% - 46px);min-width:0}.hc-row.me .hc-col{max-width:calc(100% - 46px);align-items:flex-end}" +
    ".hc-m{width:fit-content;max-width:100%;box-sizing:border-box;overflow-wrap:break-word;word-break:normal}.hc-row .hc-m{max-width:100%}" +
    ".hc-m.me{text-align:start}" +
    ".hc-uav{flex:none;width:34px;height:34px;margin-top:2px;border-radius:50%;display:grid;place-items:center;background:var(--b);color:#fff}" +
    ".hc-lang{align-items:center;gap:2px;padding:3px;transition:opacity .2s}" +
    ".hc-lang.busy{opacity:.6;pointer-events:none;animation:hcpulse 1s ease-in-out infinite}" +
    ".hc-lg{min-width:34px;text-align:center}.hc-lg[lang=ur]{font-family:\"Noto Nastaliq Urdu\",\"Noto Naskh Arabic\",\"Segoe UI\",Tahoma,sans-serif;line-height:1.5}" +
    ".hc-send{display:inline-flex;align-items:center;gap:7px;padding:0 18px}.hc-sic{display:grid;place-items:center}" +
    ".hc.ur .hc-sic svg{transform:scaleX(-1)}" +
    ".hc.ur .hc-m,.hc.ur .hc-chip{overflow-wrap:break-word}.hc.ur .hc-m.bot,.hc.ur .hc-m.me{padding:14px 20px}" +
    ".hc.ur .hc-ts{direction:rtl;unicode-bidi:isolate}" +
    "@media (max-width:520px){.hc-row.me .hc-col,.hc-col{max-width:calc(100% - 44px)}.hc-uav{width:32px;height:32px}.hc-send .hc-sic{display:none}}";
  /* composer: text on top, voice + send buttons underneath */
  css += ".hc-form{display:block;padding:10px 14px 14px;border-top:0;background:#fff}" +
    ".hc-box{display:flex;flex-direction:column;gap:6px;border:1px solid #d5dce7;border-radius:20px;padding:6px 10px 10px;background:#fff;box-shadow:0 2px 10px rgba(11,27,58,.07);cursor:text;transition:border-color .15s,box-shadow .15s}" +
    ".hc-box:focus-within{border-color:var(--b);box-shadow:0 0 0 3px rgba(30,95,168,.14)}" +
    ".hc-box .hc-in{flex:none;width:100%;box-sizing:border-box;border:0;border-radius:0;padding:10px 8px;background:none;font-family:inherit;font-size:16px}.hc-box .hc-in:focus{box-shadow:none}" +
    ".hc-tools{display:flex;justify-content:flex-end;align-items:center;gap:8px}" +
    ".hc-box .hc-mic,.hc-box .hc-send{flex:none;width:38px;height:38px;padding:0;display:grid;place-items:center;border:0;border-radius:11px;transition:background .15s,color .15s}" +
    ".hc-box .hc-mic{background:none;color:var(--grey);cursor:pointer}.hc-box .hc-mic:hover{background:var(--grey-bg);color:var(--b)}.hc-box .hc-mic.on{background:#e5484d;color:#fff}" +
    ".hc-box .hc-send{background:var(--b);color:#fff;cursor:pointer}.hc-box .hc-send:hover{background:var(--b-dark)}" +
    ".hc-box .hc-send:disabled{background:#d8dee7;color:#fff;cursor:default}";
  css += ".hc-acts{display:flex;align-items:center;gap:2px}.hc-acts .hc-ts{margin:0;padding:0 8px}" +
    ".hc-act{display:grid;place-items:center;width:30px;height:30px;padding:0;border:0;border-radius:8px;background:none;color:#6b7a90;cursor:pointer}" +
    ".hc-act:hover{background:var(--grey-bg);color:var(--b)}.hc-act:focus-visible{outline:2px solid var(--b)}";
  var GLOBE_SVG = "<svg viewBox=\"0 0 24 24\" width=\"18\" height=\"18\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.8\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><circle cx=\"12\" cy=\"12\" r=\"9\"/><path d=\"M3 12h18M12 3c2.5 2.6 3.8 5.6 3.8 9s-1.3 6.4-3.8 9c-2.5-2.6-3.8-5.6-3.8-9S9.5 5.6 12 3z\"/></svg>";
  var SEND_SVG = "<svg viewBox=\"0 0 24 24\" width=\"20\" height=\"20\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2.4\" stroke-linecap=\"round\" stroke-linejoin=\"round\" aria-hidden=\"true\"><path d=\"M12 19V5M6 11l6-6 6 6\"/></svg>";
  var USER_SVG = "<svg viewBox=\"0 0 24 24\" width=\"20\" height=\"20\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><circle cx=\"12\" cy=\"8\" r=\"4\"/><path d=\"M4 21c0-4.4 3.6-7 8-7s8 2.6 8 7\"/></svg>";
  var ICON = "<svg class='hc-ic' viewBox='240 255 1120 1090' aria-hidden='true' focusable='false'><path d='M1057 330a51 51 0 0 1 102 0V520H1057Z' fill='#083358'/><g class='hc-smoke'><circle class='hc-sm hc-sm1' cx='1108' cy='318' r='38'/><circle class='hc-sm hc-sm2' cx='1108' cy='318' r='38'/><circle class='hc-sm hc-sm3' cx='1108' cy='318' r='38'/></g><path d='M305 672L800 339L1295 672' fill='none' stroke='#083358' stroke-width='112' stroke-linecap='round' stroke-linejoin='round'/><path d='M755 502Q800 470 845 502L1205 745Q1240 770 1240 815L1240 1255Q1240 1330 1170 1330L430 1330Q360 1330 360 1255L360 815Q360 770 395 745Z' fill='#3FA4F8'/><g class='hc-eyes' fill='#083358'><g class='hc-look'><path d='M560 885C560 858 580 837 607 837C634 837 654 858 654 885C654 895 647 895 640 892C628 886 618 880 607 880C596 880 586 886 574 892C567 895 560 895 560 885Z'/><path transform='translate(437 8)' d='M560 885C560 858 580 837 607 837C634 837 654 858 654 885C654 895 647 895 640 892C628 886 618 880 607 880C596 880 586 886 574 892C567 895 560 895 560 885Z'/></g></g><path d='M752 980C752 958 790 947 835 947C880 947 919 958 919 980C919 1030 880 1066 835 1066C790 1066 752 1030 752 980Z' fill='#083358'/></svg>";
  var MIC_SVG = "<svg viewBox=\"0 0 24 24\" width=\"22\" height=\"22\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" aria-hidden=\"true\"><path d=\"M3 10v4M7.5 6v12M12 3v18M16.5 7v10M21 10v4\"/></svg>";
  var SPK_SVG = "<svg viewBox=\"0 0 24 24\" width=\"22\" height=\"22\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\" aria-hidden=\"true\"><path d=\"M4 9v6h4l5 4V5L8 9H4z\"/><path class=\"hc-w\" d=\"M16.5 8.5a5 5 0 0 1 0 7M19 6a8.5 8.5 0 0 1 0 12\"/><path class=\"hc-sl\" d=\"M17 9l5 6M22 9l-5 6\"/></svg>";

  function stamp() {
    var d = new Date(), h = d.getHours(), m = d.getMinutes(), ap = h >= 12 ? "pm" : "am";
    h = h % 12 || 12;
    if (state.lang === "ur") return "\u0622\u062c\u060c " + h + ":" + (m < 10 ? "0" : "") + m + " " + (ap === "am" ? "\u0635\u0628\u062d" : (d.getHours() < 16 ? "\u062f\u0648\u067e\u06c1\u0631" : "\u0634\u0627\u0645"));
    return (h < 10 ? "0" : "") + h + ":" + (m < 10 ? "0" : "") + m + " " + ap + ", Today";
  }
  function wrapMsg(m, who) {
    var r = make("div", "hc-row " + who), c = make("div", "hc-col");
    if (who === "bot") { var a = make("span", "hc-mav"); a.setAttribute("aria-hidden", "true"); a.innerHTML = FACE; r.appendChild(a); }
    c.appendChild(m); c.appendChild(who === "bot" ? actions(m) : make("div", "hc-ts", stamp())); r.appendChild(c);
    if (who === "me") { var u = make("span", "hc-uav"); u.setAttribute("aria-hidden", "true"); u.innerHTML = USER_SVG; r.appendChild(u); }
    return r;
  }
  /* copy + read aloud under each of Haya's messages */
  function svg(d) { return "<svg viewBox='0 0 24 24' width='17' height='17' fill='none' stroke='currentColor' stroke-width='2' stroke-linecap='round' stroke-linejoin='round' aria-hidden='true'>" + d + "</svg>"; }
  var COPY_SVG = svg("<rect x='9' y='9' width='11' height='11' rx='2'/><path d='M5 15V6a2 2 0 0 1 2-2h9'/>"),
      DONE_SVG = svg("<path d='M5 13l4 4L19 7'/>"),
      READ_SVG = svg("<path d='M4 9v6h4l5 4V5L8 9H4z'/><path d='M16.5 8.5a5 5 0 0 1 0 7M19 6a8.5 8.5 0 0 1 0 12'/>"),
      STOP_SVG = svg("<rect x='6' y='6' width='12' height='12' rx='2'/>");
  var reading = null;   /* the button whose message is being read */
  function msgText(m) {
    return [].filter.call(m.childNodes, function (n) { return !(n.classList && n.classList.contains("hc-chips")); })
      .map(function (n) { return n.textContent; }).filter(Boolean).join("\n");
  }
  function actBtn(icon, en, ur) {
    var b = make("button", "hc-act"); b.type = "button"; b.innerHTML = icon;
    b.title = state.lang === "ur" ? ur : en; b.setAttribute("aria-label", b.title);
    return b;
  }
  function doneReading(b) { b.innerHTML = READ_SVG; if (reading === b) reading = null; }
  function copyText(t, ok) {
    function old() {
      var a = make("textarea"); a.value = t; a.style.cssText = "position:fixed;opacity:0"; document.body.appendChild(a); a.select();
      try { if (document.execCommand("copy")) ok(); } catch (e) {}
      a.remove();
    }
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(t).then(ok, old); else old();
  }
  function actions(m) {
    var row = make("div", "hc-acts");
    var cp = actBtn(COPY_SVG, "Copy", "\u06a9\u0627\u067e\u06cc \u06a9\u0631\u06cc\u06ba");
    cp.addEventListener("click", function () {
      copyText(msgText(m), function () { cp.innerHTML = DONE_SVG; setTimeout(function () { cp.innerHTML = COPY_SVG; }, 1500); });
    });
    row.appendChild(cp);
    if ((TTS && typeof SpeechSynthesisUtterance !== "undefined") || (serverVoice() && hasUrdu(m.getAttribute("data-speech") || m.textContent))) {
      var rd = actBtn(READ_SVG, "Read aloud", "\u0628\u0648\u0644 \u06a9\u0631 \u0633\u0646\u06cc\u06ba");
      rd.addEventListener("click", function () {
        unlockAudio();
        var stop = reading === rd;
        stopSpeaking(); voice.speak = false;
        if (stop) return;
        reading = rd; rd.innerHTML = STOP_SVG;
        speakText(m.getAttribute("data-speech") || msgText(m), true, function () { doneReading(rd); });
      });
      row.appendChild(rd);
    }
    row.appendChild(make("span", "hc-ts", stamp()));
    return row;
  }
  function note(text) { el.log.appendChild(make("div", "hc-note", tr(text))); scroll(); }

  /* ---------- voice: speech-to-text (mic) and text-to-speech (speaker), built into the browser ---------- */
  var SR = window.SpeechRecognition || window.webkitSpeechRecognition, TTS = window.speechSynthesis || null;
  var voice = { rec: null, listening: false, speak: false, fromMic: false, uttering: false, utterId: 0, utterMax: 0, lang: "en-US" };
  function hasUrdu(t) { return /[\u0600-\u06FF]/.test(t); }
  function stopSpeaking() { stopClips(); voice.uttering = false; try { if (TTS) TTS.cancel(); } catch (e) {} if (reading) doneReading(reading); }

  /* ---- Urdu voice from the server. All bubbles of one answer are joined into as few clips as possible;
     if the server cannot make a clip, the browser voice reads it instead. ---- */
  var AC = window.AudioContext || window.webkitAudioContext, actx = null;
  var clips = { pending: [], timer: null, chain: Promise.resolve(), gen: 0, src: null, ctl: null, cache: {} };
  var CLIP_CHARS = 600, CLIP_MAX = 3;
  function serverVoice() { return !!(CONFIG.VOICE_WEBHOOK && AC); }
  /* phones only allow sound after a tap, so the audio output is opened during one */
  function unlockAudio() {
    if (!serverVoice()) return;
    try {
      if (!actx) actx = new AC();
      if (actx.state === "suspended") actx.resume();
      var s = actx.createBufferSource(); s.buffer = actx.createBuffer(1, 1, 22050); s.connect(actx.destination); s.start(0);
    } catch (e) {}
  }
  function stopClips() {
    clips.gen++; clips.pending = []; clearTimeout(clips.timer); clips.timer = null; clips.chain = Promise.resolve();
    try { if (clips.ctl) clips.ctl.abort(); } catch (e) {}
    try { if (clips.src) clips.src.stop(); } catch (e) {}
    clips.ctl = null; clips.src = null;
  }
  /* phone numbers and the visitor's name are never sent to the voice service */
  function voiceText(t) {
    var s = String(t).replace(/https?:\/\/\S+/g, "").replace(/\+?\d[\d\s\-()]{7,}\d/g, " ");
    [state.lead && state.lead.name, state.known.name].forEach(function (n) { if (n) s = s.split(n).join(" "); });
    return s.replace(/[*_#`\u2022]/g, "").replace(/[ \t]+/g, " ").trim();
  }
  function splitClips(t) {
    var parts = t.match(/[^.!?\u06d4\u061f\n]+[.!?\u06d4\u061f\n]*/g) || [t], out = [], cur = "";
    parts.forEach(function (p) {
      if (cur && (cur + p).length > CLIP_CHARS) { out.push(cur); cur = ""; }
      cur += p;
    });
    if (cur) out.push(cur);
    return out.map(function (x) { return x.replace(/\s+/g, " ").trim().slice(0, CLIP_CHARS); }).filter(hasUrdu).slice(0, CLIP_MAX);
  }
  function fetchClip(text) {
    if (clips.cache[text]) return Promise.resolve(clips.cache[text]);
    var ctl = ("AbortController" in window) ? new AbortController() : null;
    var to = setTimeout(function () { if (ctl) ctl.abort(); }, 35000);
    clips.ctl = ctl;
    return fetch(CONFIG.VOICE_WEBHOOK, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text: text }), signal: ctl ? ctl.signal : undefined
    }).then(function (r) { if (!r.ok) throw new Error("http " + r.status); return r.json(); })
      .then(function (res) {
        clearTimeout(to);
        if (!res || !res.ok || !res.pcm) throw new Error("no audio");
        return (clips.cache[text] = { pcm: res.pcm, rate: res.rate || 24000 });
      });
  }
  /* the audio is raw 16-bit mono PCM in base64 */
  function playClip(c) {
    return new Promise(function (resolve, reject) {
      try {
        if (!actx) actx = new AC();
        if (actx.state === "suspended") actx.resume();
        var bin = atob(c.pcm), n = Math.floor(bin.length / 2), buf = actx.createBuffer(1, n, c.rate), d = buf.getChannelData(0), i, v;
        for (i = 0; i < n; i++) { v = bin.charCodeAt(2 * i) | (bin.charCodeAt(2 * i + 1) << 8); d[i] = (v > 32767 ? v - 65536 : v) / 32768; }
        if (actx.state !== "running") return reject(new Error("audio blocked"));
        var src = actx.createBufferSource(); src.buffer = buf; src.connect(actx.destination);
        src.onended = function () { resolve(); };
        clips.src = src; voice.utterMax = Date.now() + Math.ceil(buf.duration * 1000) + 1000; src.start(0);
      } catch (e) { reject(e); }
    });
  }
  function queueClips(text, done) {
    var gen = clips.gen, list = splitClips(text), myId = ++voice.utterId;
    if (!list.length) return done();
    voice.uttering = true; voice.utterMax = Date.now() + 20000;
    list.forEach(function (part) {
      clips.chain = clips.chain.then(function () {
        if (gen !== clips.gen) return;
        return fetchClip(part).then(function (c) { if (gen === clips.gen) return playClip(c); })
          .catch(function () {
            if (gen !== clips.gen) return;
            return new Promise(function (resolve) { browserSpeak(part, true, resolve); });
          });
      });
    });
    clips.chain = clips.chain.then(function () {
      if (gen !== clips.gen) return;
      if (voice.utterId === myId) voice.uttering = false;
      done();
    });
  }
  /* automatic replies: wait until Haya has shown every bubble of the answer, then make one request */
  function collectClip(s) {
    clips.pending.push(s);
    voice.uttering = true; voice.utterMax = Date.now() + 20000;
    clearTimeout(clips.timer);
    (function flush() {
      clips.timer = setTimeout(function () {
        if (running || Q.length) return flush();
        var all = clips.pending.join("\n"); clips.pending = [];
        if (all) queueClips(all, function () {});
      }, 250);
    })();
  }
  var FEMALE = /female|woman|uzma|gul\b|zira|aria|jenny|samantha|karen|moira|tessa|victoria|fiona|veena|heera|neerja|hazel|susan|sonia|libby|natasha|clara|michelle|ava\b|allison|serena|kate\b|google us english/i;
  var MALE = /\bmale\b|david|mark\b|guy\b|ryan|george|daniel|alex\b|fred\b|asad|salman|ravi|prabhat|thomas|james|rishi|aaron|arthur/i;
  /* best female voice for the language, else any voice that is not known to be male */
  function pickVoice(vs, lang) {
    var same = vs.filter(function (v) { return v.lang.replace("_", "-").toLowerCase().indexOf(lang) === 0; });
    return same.filter(function (v) { return FEMALE.test(v.name); })[0] || same.filter(function (v) { return !MALE.test(v.name); })[0] || same[0] || null;
  }
  function speakText(t, asked, done) {
    done = done || function () {};
    if (!(asked || voice.speak)) return;
    if (serverVoice() && hasUrdu(String(t))) {
      var clean = voiceText(t);
      if (asked) return queueClips(clean, done);
      return collectClip(clean);
    }
    browserSpeak(t, asked, done);
  }
  function browserSpeak(t, asked, done) {
    if (!TTS || typeof SpeechSynthesisUtterance === "undefined") return done();
    var s = String(t).replace(/https?:\/\/\S+/g, "").replace(/[*_#`]/g, "").replace(/\s+/g, " ").trim();
    if (!s) return done();
    try {
      var u = new SpeechSynthesisUtterance(s.slice(0, asked ? 900 : 400)), ur = hasUrdu(s);
      u.lang = ur ? "ur-PK" : "en-US"; u.rate = 1;
      var myId = ++voice.utterId;   /* only the newest utterance may clear the "speaking" flag */
      u.onend = u.onerror = function () { if (voice.utterId === myId) voice.uttering = false; done(); };
      var vs = TTS.getVoices ? TTS.getVoices() : [];
      if (ur && vs.length) {
        var hasUrVoice = false;
        for (var k = 0; k < vs.length; k++) { if (vs[k].lang.replace("_", "-").toLowerCase().indexOf("ur") === 0) { hasUrVoice = true; break; } }
        if (!hasUrVoice) { if (!voice.noUrNote) { voice.noUrNote = true; note("Your device has no Urdu voice, so I cannot read Urdu aloud. Replies stay in text."); } return done(); }
      }
      var v = pickVoice(vs, u.lang.slice(0, 2));
      if (v) u.voice = v;
      u.pitch = v && FEMALE.test(v.name) ? 1.05 : 1.3;   /* unnamed or male voice: raise the pitch */
      voice.uttering = true; voice.utterMax = Date.now() + Math.max(4000, s.length * 120);   /* safety: some phones never fire onend */
      TTS.speak(u);
    } catch (e) { voice.uttering = false; done(); }
  }
  function setSpeaker(on) {
    voice.speak = on;
    if (el.spk) { el.spk.setAttribute("aria-pressed", on ? "true" : "false"); el.spk.setAttribute("aria-label", state.lang === "ur" ? (on ? "\u0622\u0648\u0627\u0632 \u0648\u0627\u0644\u06d2 \u062c\u0648\u0627\u0628\u0627\u062a \u0628\u0646\u062f \u06a9\u0631\u06cc\u06ba" : "\u0622\u0648\u0627\u0632 \u0648\u0627\u0644\u06d2 \u062c\u0648\u0627\u0628\u0627\u062a \u0686\u0644\u0627\u0626\u06cc\u06ba") : (on ? "Turn voice replies off" : "Turn voice replies on")); el.spk.title = el.spk.getAttribute("aria-label"); }
    if (!on) stopSpeaking();
  }
  function stopListening() { if (voice.rec) { try { voice.rec.stop(); } catch (e) {} } }
  /* Voice input: keeps listening through short pauses, fills the message box, and stops after VOICE_SILENCE_MS of quiet
     or when the mic is tapped again. VOICE_AUTOSEND=false: the visitor checks the words and taps Send. */
  var VOICE_AUTOSEND = false, VOICE_SILENCE_MS = 2800, VOICE_MAX_MS = 60000;
  function startListening(langOverride) {
    if (!SR) return;
    stopSpeaking();
    var r = new SR(), parts = [], silence = null, hard = null, failed = false;
    var lang = langOverride || (voice.lang === "en-US" ? "en-PK" : voice.lang);   /* en-PK suits Pakistani accents; falls back to en-US */
    voice.rec = r; r.lang = lang; r.interimResults = true; r.continuous = true; r.maxAlternatives = 1;
    function text() { return parts.join(" ").replace(/\s+/g, " ").trim(); }
    function arm() { clearTimeout(silence); silence = setTimeout(function () { try { r.stop(); } catch (e) {} }, VOICE_SILENCE_MS); }
    r.onstart = function () {
      voice.listening = true; el.mic.classList.add("on"); el.mic.setAttribute("aria-pressed", "true");
      el.input.placeholder = state.lang === "ur" ? "\u0628\u0648\u0644\u06cc\u06ba\u060c \u0631\u06a9\u0646\u06d2 \u06a9\u06d2 \u0644\u06cc\u06d2 \u0645\u0627\u0626\u06cc\u06a9 \u062f\u0628\u0627\u0626\u06cc\u06ba\u2026" : "Listening\u2026 tap the mic when you are done";
      hard = setTimeout(function () { try { r.stop(); } catch (e) {} }, VOICE_MAX_MS); arm();
    };
    r.onresult = function (ev) {
      parts = [];
      for (var i = 0; i < ev.results.length; i++) {
        var t = ev.results[i][0].transcript.trim();
        if (!t) continue;
        /* some phones return each result as a growing copy of the last: keep only the longest */
        if (parts.length && t.indexOf(parts[parts.length - 1]) === 0) parts[parts.length - 1] = t; else parts.push(t);
      }
      el.input.value = text(); syncSend(); arm();
    };
    r.onerror = function (ev) {
      if (ev.error === "language-not-supported" && lang !== "en-US" && !langOverride && state.lang !== "ur") { failed = true; setTimeout(function () { startListening("en-US"); }, 50); return; }
      if (ev.error === "not-allowed" || ev.error === "service-not-allowed") note("The microphone is blocked. Allow microphone access in your browser, then tap the mic again.");
      else if (ev.error === "no-speech") note("I did not hear anything. Tap the mic and try again.");
      else if (ev.error !== "aborted") note("Voice input did not work this time. You can type instead.");
    };
    r.onend = function () {
      clearTimeout(silence); clearTimeout(hard);
      if (failed) return;
      voice.listening = false; voice.rec = null;
      el.mic.classList.remove("on"); el.mic.setAttribute("aria-pressed", "false"); el.input.placeholder = ph();
      var said = text();
      if (!said) return;
      el.input.value = said; syncSend(); el.input.focus(); voice.fromMic = true;   /* Haya answers this one out loud too */
      if (VOICE_AUTOSEND && state.step !== "name" && state.step !== "phone") { setSpeaker(true); onSubmit({ preventDefault: function () {} }); }
    };
    try { r.start(); } catch (e) { voice.rec = null; }
  }

  function stopVoice() { stopListening(); stopSpeaking(); }


  /* ---------- Urdu mode: replies, buttons and cards are shown in Urdu ---------- */
  var URDU = {"Hi, I am Haya, Your Homy AI Assistant. How can I help you?": "\u06c1\u06cc\u0644\u0648! \u0645\u06cc\u06ba \u062d\u06cc\u0627 \u06c1\u0648\u06ba\u060c \u0622\u067e \u06a9\u06cc \u06c1\u0648\u0645\u06cc \u0627\u06d2 \u0622\u0626\u06cc \u0627\u0633\u0633\u0679\u0646\u0679\u06d4 \u0645\u06cc\u06ba \u0622\u067e \u06a9\u06cc \u06a9\u0633 \u0637\u0631\u062d \u0645\u062f\u062f \u06a9\u0631\u0648\u06ba\u061f", "I agree to receive property updates from Homy Properties by WhatsApp, SMS or email. Reply STOP anytime to unsubscribe.": "\u0645\u06cc\u0631\u06cc \u0631\u0636\u0627\u0645\u0646\u062f\u06cc \u06c1\u06d2 \u06a9\u06c1 \u06c1\u0648\u0645\u06cc \u067e\u0631\u0627\u067e\u0631\u0679\u06cc\u0632 \u0645\u062c\u06be\u06d2 \u0648\u0627\u0679\u0633 \u0627\u06cc\u067e\u060c \u0627\u06cc\u0633 \u0627\u06cc\u0645 \u0627\u06cc\u0633 \u06cc\u0627 \u0627\u06cc \u0645\u06cc\u0644 \u06a9\u06d2 \u0630\u0631\u06cc\u0639\u06d2 \u067e\u0631\u0627\u067e\u0631\u0679\u06cc \u0627\u067e \u0688\u06cc\u0679\u0633 \u0628\u06be\u06cc\u062c\u06d2\u06d4 \u06a9\u0633\u06cc \u0628\u06be\u06cc \u0648\u0642\u062a STOP \u0644\u06a9\u06be \u06a9\u0631 \u0627\u0633\u06d2 \u0628\u0646\u062f \u06a9\u06cc\u0627 \u062c\u0627 \u0633\u06a9\u062a\u0627 \u06c1\u06d2\u06d4", "Yes, I agree": "\u062c\u06cc \u06c1\u0627\u06ba\u060c \u0645\u062c\u06be\u06d2 \u0645\u0646\u0638\u0648\u0631 \u06c1\u06d2", "No, thanks": "\u0646\u06c1\u06cc\u06ba\u060c \u0634\u06a9\u0631\u06cc\u06c1", "Thank you. You will receive property updates, and you can reply STOP anytime.": "\u0634\u06a9\u0631\u06cc\u06c1\u06d4 \u0622\u067e \u06a9\u0648 \u067e\u0631\u0627\u067e\u0631\u0679\u06cc \u0627\u067e \u0688\u06cc\u0679\u0633 \u0645\u0648\u0635\u0648\u0644 \u06c1\u0648\u06ba \u06af\u06cc\u060c \u0627\u0648\u0631 \u0622\u067e \u06a9\u0633\u06cc \u0628\u06be\u06cc \u0648\u0642\u062a STOP \u0644\u06a9\u06be \u06a9\u0631 \u0627\u0646\u06c1\u06cc\u06ba \u0628\u0646\u062f \u06a9\u0631 \u0633\u06a9\u062a\u06d2 \u06c1\u06cc\u06ba\u06d4", "No problem. We will only use your details for this request.": "\u06a9\u0648\u0626\u06cc \u0628\u0627\u062a \u0646\u06c1\u06cc\u06ba\u06d4 \u06c1\u0645 \u0622\u067e \u06a9\u06cc \u0645\u0639\u0644\u0648\u0645\u0627\u062a \u0635\u0631\u0641 \u0627\u0633 \u062f\u0631\u062e\u0648\u0627\u0633\u062a \u06a9\u06d2 \u0644\u06cc\u06d2 \u0627\u0633\u062a\u0639\u0645\u0627\u0644 \u06a9\u0631\u06cc\u06ba \u06af\u06d2\u06d4", "Our team is available Sat\u2013Thu, 9 AM to 6 PM.": "\u06c1\u0645\u0627\u0631\u06cc \u0679\u06cc\u0645 \u06c1\u0641\u062a\u06c1 \u0633\u06d2 \u062c\u0645\u0639\u0631\u0627\u062a\u060c \u0635\u0628\u062d 9 \u0628\u062c\u06d2 \u0633\u06d2 \u0634\u0627\u0645 6 \u0628\u062c\u06d2 \u062a\u06a9 \u062f\u0633\u062a\u06cc\u0627\u0628 \u06c1\u06d2\u06d4", "I can pass your details to an agent, or you can call or WhatsApp us.": "\u0622\u067e \u06a9\u06cc \u062a\u0641\u0635\u06cc\u0644\u0627\u062a \u0627\u06cc\u062c\u0646\u0679 \u06a9\u0648 \u0628\u06be\u062c\u0648\u0627\u0626\u06cc \u062c\u0627 \u0633\u06a9\u062a\u06cc \u06c1\u06cc\u06ba\u060c \u06cc\u0627 \u0622\u067e \u06c1\u0645\u06cc\u06ba \u06a9\u0627\u0644 \u06cc\u0627 \u0648\u0627\u0679\u0633 \u0627\u06cc\u067e \u06a9\u0631 \u0633\u06a9\u062a\u06d2 \u06c1\u06cc\u06ba\u06d4", "I can save your search and have our team contact you when a match comes up. I will ask for your name, phone and your consent to receive updates.": "\u0622\u067e \u06a9\u06cc \u062a\u0644\u0627\u0634 \u0645\u062d\u0641\u0648\u0638 \u06a9\u06cc \u062c\u0627 \u0633\u06a9\u062a\u06cc \u06c1\u06d2\u060c \u0627\u0648\u0631 \u062c\u0628 \u06a9\u0648\u0626\u06cc \u0645\u0646\u0627\u0633\u0628 \u067e\u0631\u0627\u067e\u0631\u0679\u06cc \u0622\u0626\u06d2 \u06af\u06cc \u062a\u0648 \u06c1\u0645\u0627\u0631\u06cc \u0679\u06cc\u0645 \u0622\u067e \u0633\u06d2 \u0631\u0627\u0628\u0637\u06c1 \u06a9\u0631\u06d2 \u06af\u06cc\u06d4 \u0627\u0633 \u06a9\u06d2 \u0644\u06cc\u06d2 \u0622\u067e \u06a9\u0627 \u0646\u0627\u0645\u060c \u0641\u0648\u0646 \u0646\u0645\u0628\u0631 \u0627\u0648\u0631 \u0627\u067e \u0688\u06cc\u0679\u0633 \u06a9\u06d2 \u0644\u06cc\u06d2 \u0631\u0636\u0627\u0645\u0646\u062f\u06cc \u062f\u0631\u06a9\u0627\u0631 \u06c1\u0648\u06af\u06cc\u06d4", "I could not find a close match. Try another area or budget, or talk to our team.": "\u06a9\u0648\u0626\u06cc \u0642\u0631\u06cc\u0628\u06cc \u0645\u0645\u0627\u062b\u0644 \u067e\u0631\u0627\u067e\u0631\u0679\u06cc \u0646\u06c1\u06cc\u06ba \u0645\u0644\u06cc\u06d4 \u06a9\u0648\u0626\u06cc \u0627\u0648\u0631 \u0639\u0644\u0627\u0642\u06c1 \u06cc\u0627 \u0628\u062c\u0679 \u0622\u0632\u0645\u0627\u0626\u06cc\u06ba\u060c \u06cc\u0627 \u06c1\u0645\u0627\u0631\u06cc \u0679\u06cc\u0645 \u0633\u06d2 \u0628\u0627\u062a \u06a9\u0631\u06cc\u06ba\u06d4", "Our team can confirm it when they call. Would you like a visit?": "\u06c1\u0645\u0627\u0631\u06cc \u0679\u06cc\u0645 \u06a9\u0627\u0644 \u067e\u0631 \u0627\u0633 \u06a9\u06cc \u062a\u0635\u062f\u06cc\u0642 \u06a9\u0631 \u062f\u06d2 \u06af\u06cc\u06d4 \u06a9\u06cc\u0627 \u0622\u067e \u0648\u0632\u0679 \u06a9\u0631\u0646\u0627 \u0686\u0627\u06c1\u06cc\u06ba \u06af\u06d2\u061f", "I could not send this to our team just now, so it has not been recorded.": "\u06cc\u06c1 \u0627\u0628\u06be\u06cc \u06c1\u0645\u0627\u0631\u06cc \u0679\u06cc\u0645 \u06a9\u0648 \u0646\u06c1\u06cc\u06ba \u0628\u06be\u06cc\u062c\u0627 \u062c\u0627 \u0633\u06a9\u0627\u060c \u0627\u0633 \u0644\u06cc\u06d2 \u0627\u0633\u06d2 \u0631\u06cc\u06a9\u0627\u0631\u0688 \u0646\u06c1\u06cc\u06ba \u06a9\u06cc\u0627 \u06af\u06cc\u0627\u06d4", "Done. You are unsubscribed and will not receive property updates or campaign messages from us. We will still answer enquiries you send us.": "\u06c1\u0648 \u06af\u06cc\u0627\u06d4 \u0622\u067e \u06a9\u06cc \u0633\u0628\u0633\u06a9\u0631\u067e\u0634\u0646 \u062e\u062a\u0645 \u06a9\u0631 \u062f\u06cc \u06af\u0626\u06cc \u06c1\u06d2 \u0627\u0648\u0631 \u0622\u067e \u06a9\u0648 \u06c1\u0645\u0627\u0631\u06cc \u0637\u0631\u0641 \u0633\u06d2 \u067e\u0631\u0627\u067e\u0631\u0679\u06cc \u0627\u067e \u0688\u06cc\u0679\u0633 \u06cc\u0627 \u0645\u06c1\u0645 \u06a9\u06d2 \u067e\u06cc\u063a\u0627\u0645\u0627\u062a \u0645\u0648\u0635\u0648\u0644 \u0646\u06c1\u06cc\u06ba \u06c1\u0648\u06ba \u06af\u06d2\u06d4 \u0622\u067e \u06a9\u06cc \u0628\u06be\u06cc\u062c\u06cc \u06c1\u0648\u0626\u06cc \u067e\u0648\u0686\u06be \u06af\u0686\u06be \u06a9\u0627 \u062c\u0648\u0627\u0628 \u06c1\u0645 \u067e\u06be\u0631 \u0628\u06be\u06cc \u062f\u06cc\u06ba \u06af\u06d2\u06d4", "I'm not sure about that. Would you like to talk to our team?": "\u0645\u062c\u06be\u06d2 \u0627\u0633 \u0628\u0627\u0631\u06d2 \u0645\u06cc\u06ba \u06cc\u0642\u06cc\u0646 \u0646\u06c1\u06cc\u06ba \u06c1\u06d2\u06d4 \u06a9\u06cc\u0627 \u0622\u067e \u06c1\u0645\u0627\u0631\u06cc \u0679\u06cc\u0645 \u0633\u06d2 \u0628\u0627\u062a \u06a9\u0631\u0646\u0627 \u0686\u0627\u06c1\u06cc\u06ba \u06af\u06d2\u061f", "I can book a visit, find a property, answer questions about a listing, or connect you with our team. What would you like?": "\u0622\u067e \u0648\u0632\u0679 \u0628\u06a9 \u06a9\u0631\u0648\u0627 \u0633\u06a9\u062a\u06d2 \u06c1\u06cc\u06ba\u060c \u067e\u0631\u0627\u067e\u0631\u0679\u06cc \u062a\u0644\u0627\u0634 \u06a9\u0631 \u0633\u06a9\u062a\u06d2 \u06c1\u06cc\u06ba\u060c \u06a9\u0633\u06cc \u0644\u0633\u0679\u0646\u06af \u06a9\u06d2 \u0628\u0627\u0631\u06d2 \u0645\u06cc\u06ba \u0633\u0648\u0627\u0644 \u067e\u0648\u0686\u06be \u0633\u06a9\u062a\u06d2 \u06c1\u06cc\u06ba\u060c \u06cc\u0627 \u06c1\u0645\u0627\u0631\u06cc \u0679\u06cc\u0645 \u0633\u06d2 \u0631\u0627\u0628\u0637\u06c1 \u06a9\u0631 \u0633\u06a9\u062a\u06d2 \u06c1\u06cc\u06ba\u06d4 \u0622\u067e \u06a9\u06cc\u0627 \u0686\u0627\u06c1\u06cc\u06ba \u06af\u06d2\u061f", "Book a visit": "\u0648\u0632\u0679 \u0628\u06a9 \u06a9\u0631\u06cc\u06ba", "Find a property": "\u067e\u0631\u0627\u067e\u0631\u0679\u06cc \u062a\u0644\u0627\u0634 \u06a9\u0631\u06cc\u06ba", "Ask about a property": "\u067e\u0631\u0627\u067e\u0631\u0679\u06cc \u06a9\u06d2 \u0628\u0627\u0631\u06d2 \u0645\u06cc\u06ba \u067e\u0648\u0686\u06be\u06cc\u06ba", "Talk to an agent": "\u0627\u06cc\u062c\u0646\u0679 \u0633\u06d2 \u0628\u0627\u062a \u06a9\u0631\u06cc\u06ba", "Let's find your property. Are you looking to buy or rent?": "\u0622\u0626\u06cc\u06d2 \u0622\u067e \u06a9\u06cc \u067e\u0631\u0627\u067e\u0631\u0679\u06cc \u062a\u0644\u0627\u0634 \u06a9\u0631\u06cc\u06ba\u06d4 \u0622\u067e \u062e\u0631\u06cc\u062f\u0646\u0627 \u0686\u0627\u06c1\u062a\u06d2 \u06c1\u06cc\u06ba \u06cc\u0627 \u06a9\u0631\u0627\u0626\u06d2 \u067e\u0631 \u0644\u06cc\u0646\u0627\u061f", "Buy": "\u062e\u0631\u06cc\u062f\u06cc\u06ba", "Rent": "\u06a9\u0631\u0627\u0626\u06d2 \u067e\u0631 \u0644\u06cc\u06ba", "What type of property?": "\u06a9\u0633 \u0642\u0633\u0645 \u06a9\u06cc \u067e\u0631\u0627\u067e\u0631\u0679\u06cc\u061f", "Residential": "\u0631\u06c1\u0627\u0626\u0634\u06cc", "Commercial": "\u06a9\u0645\u0631\u0634\u0644", "Any type": "\u06a9\u0648\u0626\u06cc \u0628\u06be\u06cc \u0642\u0633\u0645", "What is your budget? Pick a range or type an amount, for example \"2 crore\".": "\u0622\u067e \u06a9\u0627 \u0628\u062c\u0679 \u06a9\u06cc\u0627 \u06c1\u06d2\u061f \u06a9\u0648\u0626\u06cc \u0631\u06cc\u0646\u062c \u0645\u0646\u062a\u062e\u0628 \u06a9\u0631\u06cc\u06ba \u06cc\u0627 \u0631\u0642\u0645 \u0644\u06a9\u06be\u06cc\u06ba\u060c \u0645\u062b\u0644\u0627\u064b \"2 \u06a9\u0631\u0648\u0691\"\u06d4", "What is your budget? Pick a range or type an amount, for example \"2 crore\" or \"80000\".": "\u0622\u067e \u06a9\u0627 \u0628\u062c\u0679 \u06a9\u06cc\u0627 \u06c1\u06d2\u061f \u06a9\u0648\u0626\u06cc \u0631\u06cc\u0646\u062c \u0645\u0646\u062a\u062e\u0628 \u06a9\u0631\u06cc\u06ba \u06cc\u0627 \u0631\u0642\u0645 \u0644\u06a9\u06be\u06cc\u06ba\u060c \u0645\u062b\u0644\u0627\u064b \"2 \u06a9\u0631\u0648\u0691\" \u06cc\u0627 \"80000\"\u06d4", "No limit": "\u06a9\u0648\u0626\u06cc \u062d\u062f \u0646\u06c1\u06cc\u06ba", "Any preferred area? This is optional.": "\u06a9\u0648\u0626\u06cc \u067e\u0633\u0646\u062f\u06cc\u062f\u06c1 \u0639\u0644\u0627\u0642\u06c1\u061f \u06cc\u06c1 \u0627\u062e\u062a\u06cc\u0627\u0631\u06cc \u06c1\u06d2\u06d4", "Any area": "\u06a9\u0648\u0626\u06cc \u0628\u06be\u06cc \u0639\u0644\u0627\u0642\u06c1", "Islamabad": "\u0627\u0633\u0644\u0627\u0645 \u0622\u0628\u0627\u062f", "Rawalpindi": "\u0631\u0627\u0648\u0644\u067e\u0646\u0688\u06cc", "Lahore": "\u0644\u0627\u06c1\u0648\u0631", "The closest available options are:": "\u0642\u0631\u06cc\u0628 \u062a\u0631\u06cc\u0646 \u062f\u0633\u062a\u06cc\u0627\u0628 \u0622\u067e\u0634\u0646\u0632 \u06cc\u06c1 \u06c1\u06cc\u06ba:", "Save my search": "\u0645\u06cc\u0631\u06cc \u062a\u0644\u0627\u0634 \u0645\u062d\u0641\u0648\u0638 \u06a9\u0631\u06cc\u06ba", "Save this search": "\u06cc\u06c1 \u062a\u0644\u0627\u0634 \u0645\u062d\u0641\u0648\u0638 \u06a9\u0631\u06cc\u06ba", "Browse all listings": "\u062a\u0645\u0627\u0645 \u0644\u0633\u0679\u0646\u06af\u0632 \u062f\u06cc\u06a9\u06be\u06cc\u06ba", "See all listings": "\u062a\u0645\u0627\u0645 \u0644\u0633\u0679\u0646\u06af\u0632 \u062f\u06cc\u06a9\u06be\u06cc\u06ba", "Here is what I found:": "\u06cc\u06c1 \u067e\u0631\u0627\u067e\u0631\u0679\u06cc\u0632 \u062f\u0633\u062a\u06cc\u0627\u0628 \u06c1\u06cc\u06ba:", "Which one would you like to see?": "\u0622\u067e \u06a9\u0648\u0646 \u0633\u06cc \u062f\u06cc\u06a9\u06be\u0646\u0627 \u0686\u0627\u06c1\u06cc\u06ba \u06af\u06d2\u061f", "Which property would you like to ask about? Pick one or type its name or area.": "\u0622\u067e \u06a9\u0633 \u067e\u0631\u0627\u067e\u0631\u0679\u06cc \u06a9\u06d2 \u0628\u0627\u0631\u06d2 \u0645\u06cc\u06ba \u067e\u0648\u0686\u06be\u0646\u0627 \u0686\u0627\u06c1\u06cc\u06ba \u06af\u06d2\u061f \u0627\u06cc\u06a9 \u0645\u0646\u062a\u062e\u0628 \u06a9\u0631\u06cc\u06ba \u06cc\u0627 \u0627\u0633 \u06a9\u0627 \u0646\u0627\u0645 \u06cc\u0627 \u0639\u0644\u0627\u0642\u06c1 \u0644\u06a9\u06be\u06cc\u06ba\u06d4", "Ask me anything about it, for example \"Is it near a school?\" or \"What features does it have?\"": "\u0627\u0633 \u06a9\u06d2 \u0628\u0627\u0631\u06d2 \u0645\u06cc\u06ba \u06a9\u0686\u06be \u0628\u06be\u06cc \u067e\u0648\u0686\u06be\u06cc\u06ba\u060c \u0645\u062b\u0644\u0627\u064b \"\u06a9\u06cc\u0627 \u06cc\u06c1 \u0627\u0633\u06a9\u0648\u0644 \u06a9\u06d2 \u0642\u0631\u06cc\u0628 \u06c1\u06d2\u061f\" \u06cc\u0627 \"\u0627\u0633 \u0645\u06cc\u06ba \u06a9\u06cc\u0627 \u062e\u0635\u0648\u0635\u06cc\u0627\u062a \u06c1\u06cc\u06ba\u061f\"", "What features does it have?": "\u0627\u0633 \u0645\u06cc\u06ba \u06a9\u06cc\u0627 \u062e\u0635\u0648\u0635\u06cc\u0627\u062a \u06c1\u06cc\u06ba\u061f", "What's nearby?": "\u0622\u0633 \u067e\u0627\u0633 \u06a9\u06cc\u0627 \u06c1\u06d2\u061f", "Is the price fair?": "\u06a9\u06cc\u0627 \u0642\u06cc\u0645\u062a \u0645\u0646\u0627\u0633\u0628 \u06c1\u06d2\u061f", "Other properties": "\u062f\u0648\u0633\u0631\u06cc \u067e\u0631\u0627\u067e\u0631\u0679\u06cc\u0632", "Would you like to see other properties or talk to our team?": "\u06a9\u06cc\u0627 \u0622\u067e \u062f\u0648\u0633\u0631\u06cc \u067e\u0631\u0627\u067e\u0631\u0679\u06cc\u0632 \u062f\u06cc\u06a9\u06be\u0646\u0627 \u0686\u0627\u06c1\u06cc\u06ba \u06af\u06d2 \u06cc\u0627 \u06c1\u0645\u0627\u0631\u06cc \u0679\u06cc\u0645 \u0633\u06d2 \u0628\u0627\u062a \u06a9\u0631\u0646\u0627 \u0686\u0627\u06c1\u06cc\u06ba \u06af\u06d2\u061f", "These similar properties are available:": "\u0627\u0633\u06cc \u0637\u0631\u062d \u06a9\u06cc \u06cc\u06c1 \u067e\u0631\u0627\u067e\u0631\u0679\u06cc\u0632 \u062f\u0633\u062a\u06cc\u0627\u0628 \u06c1\u06cc\u06ba:", "Which property would you like to see? Pick one or type its name or area.": "\u0622\u067e \u06a9\u0648\u0646 \u0633\u06cc \u067e\u0631\u0627\u067e\u0631\u0679\u06cc \u062f\u06cc\u06a9\u06be\u0646\u0627 \u0686\u0627\u06c1\u06cc\u06ba \u06af\u06d2\u061f \u0627\u06cc\u06a9 \u0645\u0646\u062a\u062e\u0628 \u06a9\u0631\u06cc\u06ba \u06cc\u0627 \u0627\u0633 \u06a9\u0627 \u0646\u0627\u0645 \u06cc\u0627 \u0639\u0644\u0627\u0642\u06c1 \u0644\u06a9\u06be\u06cc\u06ba\u06d4", "Which day suits you? We show properties Saturday to Thursday.": "\u0622\u067e \u06a9\u06d2 \u0644\u06cc\u06d2 \u06a9\u0648\u0646 \u0633\u0627 \u062f\u0646 \u0645\u0646\u0627\u0633\u0628 \u06c1\u06d2\u061f \u06c1\u0645 \u06c1\u0641\u062a\u06c1 \u0633\u06d2 \u062c\u0645\u0639\u0631\u0627\u062a \u062a\u06a9 \u067e\u0631\u0627\u067e\u0631\u0679\u06cc\u0632 \u062f\u06a9\u06be\u0627\u062a\u06d2 \u06c1\u06cc\u06ba\u06d4", "Great. May I have your name?": "\u0628\u06c1\u062a \u0627\u0686\u06be\u0627\u06d4 \u0628\u0631\u0627\u06c1\u0650 \u06a9\u0631\u0645 \u0627\u067e\u0646\u0627 \u0646\u0627\u0645 \u0628\u062a\u0627\u0626\u06cc\u06ba\u06d4", "May I have your name so our team can reach you?": "\u0628\u0631\u0627\u06c1\u0650 \u06a9\u0631\u0645 \u0627\u067e\u0646\u0627 \u0646\u0627\u0645 \u0628\u062a\u0627\u0626\u06cc\u06ba \u062a\u0627\u06a9\u06c1 \u06c1\u0645\u0627\u0631\u06cc \u0679\u06cc\u0645 \u0622\u067e \u0633\u06d2 \u0631\u0627\u0628\u0637\u06c1 \u06a9\u0631 \u0633\u06a9\u06d2\u06d4", "(e.g. 0300 1234567)": "(\u0645\u062b\u0644\u0627\u064b 0300 1234567)", "Please confirm your visit:": "\u0628\u0631\u0627\u06c1\u0650 \u06a9\u0631\u0645 \u0627\u067e\u0646\u06d2 \u0648\u0632\u0679 \u06a9\u06cc \u062a\u0635\u062f\u06cc\u0642 \u06a9\u0631\u06cc\u06ba:", "Confirm booking": "\u0628\u06a9\u0646\u06af \u06a9\u06cc \u062a\u0635\u062f\u06cc\u0642 \u06a9\u0631\u06cc\u06ba", "Change time": "\u0648\u0642\u062a \u062a\u0628\u062f\u06cc\u0644 \u06a9\u0631\u06cc\u06ba", "Cancel": "\u0645\u0646\u0633\u0648\u062e \u06a9\u0631\u06cc\u06ba", "No problem, nothing was booked.": "\u06a9\u0648\u0626\u06cc \u0628\u0627\u062a \u0646\u06c1\u06cc\u06ba\u060c \u06a9\u0686\u06be \u0628\u06a9 \u0646\u06c1\u06cc\u06ba \u06c1\u0648\u0627\u06d4", "Your visit is booked. Your reference is:": "\u0622\u067e \u06a9\u0627 \u0648\u0632\u0679 \u0628\u06a9 \u06c1\u0648 \u06af\u06cc\u0627 \u06c1\u06d2\u06d4 \u0622\u067e \u06a9\u0627 \u0631\u06cc\u0641\u0631\u0646\u0633 \u0646\u0645\u0628\u0631 \u06cc\u06c1 \u06c1\u06d2:", "Request received. We will confirm your visit shortly.": "\u062f\u0631\u062e\u0648\u0627\u0633\u062a \u0645\u0648\u0635\u0648\u0644 \u06c1\u0648 \u06af\u0626\u06cc \u06c1\u06d2\u06d4 \u06c1\u0645 \u062c\u0644\u062f \u0622\u067e \u06a9\u06d2 \u0648\u0632\u0679 \u06a9\u06cc \u062a\u0635\u062f\u06cc\u0642 \u06a9\u0631\u06cc\u06ba \u06af\u06d2\u06d4", "Find another property": "\u062f\u0648\u0633\u0631\u06cc \u067e\u0631\u0627\u067e\u0631\u0679\u06cc \u062a\u0644\u0627\u0634 \u06a9\u0631\u06cc\u06ba", "I'm done": "\u0628\u0633\u060c \u0634\u06a9\u0631\u06cc\u06c1", "Thank you! See you soon.": "\u0634\u06a9\u0631\u06cc\u06c1! \u062c\u0644\u062f \u0645\u0644\u0627\u0642\u0627\u062a \u06c1\u0648\u06af\u06cc\u06d4", "Have an agent contact me": "\u0627\u06cc\u062c\u0646\u0679 \u0645\u062c\u06be \u0633\u06d2 \u0631\u0627\u0628\u0637\u06c1 \u06a9\u0631\u06d2", "Call or WhatsApp": "\u06a9\u0627\u0644 \u06cc\u0627 \u0648\u0627\u0679\u0633 \u0627\u06cc\u067e", "I'm sorry to see you go. Please type the phone number you gave us so I can stop all messages to it.": "\u0622\u067e \u06a9\u06d2 \u062c\u0627\u0646\u06d2 \u06a9\u0627 \u0627\u0641\u0633\u0648\u0633 \u06c1\u06d2\u06d4 \u0628\u0631\u0627\u06c1\u0650 \u06a9\u0631\u0645 \u0648\u06c1 \u0641\u0648\u0646 \u0646\u0645\u0628\u0631 \u0644\u06a9\u06be\u06cc\u06ba \u062c\u0648 \u0622\u067e \u0646\u06d2 \u06c1\u0645\u06cc\u06ba \u062f\u06cc\u0627 \u062a\u06be\u0627 \u062a\u0627\u06a9\u06c1 \u0627\u0633 \u067e\u0631 \u062a\u0645\u0627\u0645 \u067e\u06cc\u063a\u0627\u0645\u0627\u062a \u0628\u0646\u062f \u06a9\u06cc\u06d2 \u062c\u0627 \u0633\u06a9\u06cc\u06ba\u06d4", "Assalam o Alaikum! How can I help you today?": "\u0627\u0644\u0633\u0644\u0627\u0645 \u0639\u0644\u06cc\u06a9\u0645! \u0645\u06cc\u06ba \u0622\u062c \u0622\u067e \u06a9\u06cc \u06a9\u0633 \u0637\u0631\u062d \u0645\u062f\u062f \u06a9\u0631\u0648\u06ba\u061f", "Which one do you mean?": "\u0622\u067e \u06a9\u0648\u0646 \u0633\u06cc \u067e\u0631\u0627\u067e\u0631\u0679\u06cc \u0645\u0631\u0627\u062f \u0644\u06d2 \u0631\u06c1\u06d2 \u06c1\u06cc\u06ba\u061f", "I could not match that. Please pick from the options or tell me the area (e.g. Bahria Town, DHA, Blue Area).": "\u06cc\u06c1 \u0645\u062c\u06be\u06d2 \u0633\u0645\u062c\u06be \u0646\u06c1\u06cc\u06ba \u0622\u06cc\u0627\u06d4 \u0628\u0631\u0627\u06c1\u0650 \u06a9\u0631\u0645 \u0622\u067e\u0634\u0646\u0632 \u0645\u06cc\u06ba \u0633\u06d2 \u0645\u0646\u062a\u062e\u0628 \u06a9\u0631\u06cc\u06ba \u06cc\u0627 \u0639\u0644\u0627\u0642\u06c1 \u0628\u062a\u0627\u0626\u06cc\u06ba (\u0645\u062b\u0644\u0627\u064b \u0628\u062d\u0631\u06cc\u06c1 \u0679\u0627\u0624\u0646\u060c \u0688\u06cc \u0627\u06cc\u0686 \u0627\u06d2\u060c \u0628\u0644\u06cc\u0648 \u0627\u06cc\u0631\u06cc\u0627)\u06d4", "Please choose Buy or Rent.": "\u0628\u0631\u0627\u06c1\u0650 \u06a9\u0631\u0645 \u062e\u0631\u06cc\u062f\u06cc\u06ba \u06cc\u0627 \u06a9\u0631\u0627\u0626\u06d2 \u067e\u0631 \u0644\u06cc\u06ba \u0645\u06cc\u06ba \u0633\u06d2 \u0627\u0646\u062a\u062e\u0627\u0628 \u06a9\u0631\u06cc\u06ba\u06d4", "Please choose Residential, Commercial or Any type.": "\u0628\u0631\u0627\u06c1\u0650 \u06a9\u0631\u0645 \u0631\u06c1\u0627\u0626\u0634\u06cc\u060c \u06a9\u0645\u0631\u0634\u0644 \u06cc\u0627 \u06a9\u0648\u0626\u06cc \u0628\u06be\u06cc \u0642\u0633\u0645 \u0645\u0646\u062a\u062e\u0628 \u06a9\u0631\u06cc\u06ba\u06d4", "Please pick a range, or type an amount like \"2 crore\" or \"50 lakh\".": "\u0628\u0631\u0627\u06c1\u0650 \u06a9\u0631\u0645 \u06a9\u0648\u0626\u06cc \u0631\u06cc\u0646\u062c \u0645\u0646\u062a\u062e\u0628 \u06a9\u0631\u06cc\u06ba\u060c \u06cc\u0627 \u0631\u0642\u0645 \u0644\u06a9\u06be\u06cc\u06ba \u062c\u06cc\u0633\u06d2 \"2 \u06a9\u0631\u0648\u0691\" \u06cc\u0627 \"50 \u0644\u0627\u06a9\u06be\"\u06d4", "We are closed on Friday. Please choose another day, Saturday to Thursday.": "\u062c\u0645\u0639\u06c1 \u06a9\u0648 \u06c1\u0645 \u0628\u0646\u062f \u06c1\u0648\u062a\u06d2 \u06c1\u06cc\u06ba\u06d4 \u0628\u0631\u0627\u06c1\u0650 \u06a9\u0631\u0645 \u06c1\u0641\u062a\u06c1 \u0633\u06d2 \u062c\u0645\u0639\u0631\u0627\u062a \u06a9\u06d2 \u062f\u0631\u0645\u06cc\u0627\u0646 \u06a9\u0648\u0626\u06cc \u0627\u0648\u0631 \u062f\u0646 \u0645\u0646\u062a\u062e\u0628 \u06a9\u0631\u06cc\u06ba\u06d4", "Please choose a day from the options, or type a day like \"Saturday\".": "\u0628\u0631\u0627\u06c1\u0650 \u06a9\u0631\u0645 \u0622\u067e\u0634\u0646\u0632 \u0645\u06cc\u06ba \u0633\u06d2 \u062f\u0646 \u0645\u0646\u062a\u062e\u0628 \u06a9\u0631\u06cc\u06ba\u060c \u06cc\u0627 \u062f\u0646 \u0644\u06a9\u06be\u06cc\u06ba \u062c\u06cc\u0633\u06d2 \"\u06c1\u0641\u062a\u06c1\"\u06d4", "Please type your name.": "\u0628\u0631\u0627\u06c1\u0650 \u06a9\u0631\u0645 \u0627\u067e\u0646\u0627 \u0646\u0627\u0645 \u0644\u06a9\u06be\u06cc\u06ba\u06d4", "That doesn't look like a Pakistani mobile number. Please enter it like 0300 1234567 or +92 300 1234567.": "\u06cc\u06c1 \u067e\u0627\u06a9\u0633\u062a\u0627\u0646\u06cc \u0645\u0648\u0628\u0627\u0626\u0644 \u0646\u0645\u0628\u0631 \u0646\u06c1\u06cc\u06ba \u0644\u06af\u062a\u0627\u06d4 \u0628\u0631\u0627\u06c1\u0650 \u06a9\u0631\u0645 \u0627\u0633\u06d2 \u0627\u0633 \u0637\u0631\u062d \u0644\u06a9\u06be\u06cc\u06ba: 0300 1234567 \u06cc\u0627 +92 300 1234567\u06d4", "That doesn't look like a Pakistani mobile number. Please enter it like 0300 1234567.": "\u06cc\u06c1 \u067e\u0627\u06a9\u0633\u062a\u0627\u0646\u06cc \u0645\u0648\u0628\u0627\u0626\u0644 \u0646\u0645\u0628\u0631 \u0646\u06c1\u06cc\u06ba \u0644\u06af\u062a\u0627\u06d4 \u0628\u0631\u0627\u06c1\u0650 \u06a9\u0631\u0645 \u0627\u0633\u06d2 \u0627\u0633 \u0637\u0631\u062d \u0644\u06a9\u06be\u06cc\u06ba: 0300 1234567\u06d4", "Tap \"Confirm booking\" or type yes to confirm.": "\u0628\u0631\u0627\u06c1\u0650 \u06a9\u0631\u0645 \"\u0628\u06a9\u0646\u06af \u06a9\u06cc \u062a\u0635\u062f\u06cc\u0642 \u06a9\u0631\u06cc\u06ba\" \u062f\u0628\u0627\u0626\u06cc\u06ba \u06cc\u0627 \u062a\u0635\u062f\u06cc\u0642 \u06a9\u06d2 \u0644\u06cc\u06d2 \u06c1\u0627\u06ba \u0644\u06a9\u06be\u06cc\u06ba\u06d4", "Sorry, I could not reach our system just now.": "\u0645\u0639\u0630\u0631\u062a\u060c \u0627\u0628\u06be\u06cc \u06c1\u0645\u0627\u0631\u06d2 \u0633\u0633\u0679\u0645 \u0633\u06d2 \u0631\u0627\u0628\u0637\u06c1 \u0646\u06c1\u06cc\u06ba \u06c1\u0648 \u0633\u06a9\u0627\u06d4", "View property": "\u067e\u0631\u0627\u067e\u0631\u0679\u06cc \u062f\u06cc\u06a9\u06be\u06cc\u06ba", "I don't have nearby details for this property yet. Our team can tell you.": "\u0627\u0633 \u067e\u0631\u0627\u067e\u0631\u0679\u06cc \u06a9\u06d2 \u0622\u0633 \u067e\u0627\u0633 \u06a9\u06cc \u062a\u0641\u0635\u06cc\u0644\u0627\u062a \u0627\u0628\u06be\u06cc \u0645\u06cc\u0631\u06d2 \u067e\u0627\u0633 \u0646\u06c1\u06cc\u06ba \u06c1\u06cc\u06ba\u06d4 \u06c1\u0645\u0627\u0631\u06cc \u0679\u06cc\u0645 \u0628\u062a\u0627 \u0633\u06a9\u062a\u06cc \u06c1\u06d2\u06d4", "I don't have a features list for this property yet.": "\u0627\u0633 \u067e\u0631\u0627\u067e\u0631\u0679\u06cc \u06a9\u06cc \u062e\u0635\u0648\u0635\u06cc\u0627\u062a \u06a9\u06cc \u0641\u06c1\u0631\u0633\u062a \u0627\u0628\u06be\u06cc \u0645\u06cc\u0631\u06d2 \u067e\u0627\u0633 \u0646\u06c1\u06cc\u06ba \u06c1\u06d2\u06d4", "I don't have a typical rate for this area yet, so I can't say how the price compares. Our team can tell you.": "\u0627\u0633 \u0639\u0644\u0627\u0642\u06d2 \u06a9\u0627 \u0639\u0627\u0645 \u0631\u06cc\u0679 \u0627\u0628\u06be\u06cc \u0645\u06cc\u0631\u06d2 \u067e\u0627\u0633 \u0646\u06c1\u06cc\u06ba \u06c1\u06d2\u060c \u0627\u0633 \u0644\u06cc\u06d2 \u0642\u06cc\u0645\u062a \u06a9\u0627 \u0645\u0648\u0627\u0632\u0646\u06c1 \u0645\u0645\u06a9\u0646 \u0646\u06c1\u06cc\u06ba\u06d4 \u06c1\u0645\u0627\u0631\u06cc \u0679\u06cc\u0645 \u0628\u062a\u0627 \u0633\u06a9\u062a\u06cc \u06c1\u06d2\u06d4", "On selected properties you can pay in installments. Business Square units are booked with a small amount, then paid over 18 monthly installments with the balance on possession. Pasban Business Centre offices start from PKR 80 lac on a 2-year plan. Our team will confirm the plan for this property in writing. Would you like an agent to contact you?": "\u0645\u0646\u062a\u062e\u0628 \u067e\u0631\u0627\u067e\u0631\u0679\u06cc\u0632 \u067e\u0631 \u0622\u067e \u0627\u0642\u0633\u0627\u0637 \u0645\u06cc\u06ba \u0627\u062f\u0627\u0626\u06cc\u06af\u06cc \u06a9\u0631 \u0633\u06a9\u062a\u06d2 \u06c1\u06cc\u06ba\u06d4 \u0628\u0632\u0646\u0633 \u0627\u0633\u06a9\u0648\u0627\u0626\u0631 \u06a9\u06d2 \u06cc\u0648\u0646\u0679 \u062a\u06be\u0648\u0691\u06cc \u0631\u0642\u0645 \u0633\u06d2 \u0628\u06a9 \u06c1\u0648\u062a\u06d2 \u06c1\u06cc\u06ba\u060c \u067e\u06be\u0631 18 \u0645\u0627\u06c1\u0627\u0646\u06c1 \u0627\u0642\u0633\u0627\u0637 \u0645\u06cc\u06ba \u0627\u062f\u0627\u0626\u06cc\u06af\u06cc \u06c1\u0648\u062a\u06cc \u06c1\u06d2 \u0627\u0648\u0631 \u0628\u0627\u0642\u06cc \u0631\u0642\u0645 \u0642\u0628\u0636\u06d2 \u067e\u0631 \u062f\u06cc \u062c\u0627\u062a\u06cc \u06c1\u06d2\u06d4 \u067e\u0627\u0633\u0628\u0627\u0646 \u0628\u0632\u0646\u0633 \u0633\u06cc\u0646\u0679\u0631 \u06a9\u06d2 \u062f\u0641\u0627\u062a\u0631 80 \u0644\u0627\u06a9\u06be \u0631\u0648\u067e\u06d2 \u0633\u06d2 \u0634\u0631\u0648\u0639 \u06c1\u0648\u062a\u06d2 \u06c1\u06cc\u06ba \u0627\u0648\u0631 2 \u0633\u0627\u0644 \u06a9\u06d2 \u067e\u0644\u0627\u0646 \u067e\u0631 \u062f\u0633\u062a\u06cc\u0627\u0628 \u06c1\u06cc\u06ba\u06d4 \u06c1\u0645\u0627\u0631\u06cc \u0679\u06cc\u0645 \u0627\u0633 \u067e\u0631\u0627\u067e\u0631\u0679\u06cc \u06a9\u0627 \u067e\u0644\u0627\u0646 \u062a\u062d\u0631\u06cc\u0631\u06cc \u0637\u0648\u0631 \u067e\u0631 \u062a\u0635\u062f\u06cc\u0642 \u06a9\u0631\u06d2 \u06af\u06cc\u06d4 \u06a9\u06cc\u0627 \u0622\u067e \u0686\u0627\u06c1\u06cc\u06ba \u06af\u06d2 \u06a9\u06c1 \u0627\u06cc\u062c\u0646\u0679 \u0622\u067e \u0633\u06d2 \u0631\u0627\u0628\u0637\u06c1 \u06a9\u0631\u06d2\u061f", "Okay, I will reply in Urdu now.": "\u0679\u06be\u06cc\u06a9 \u06c1\u06d2\u060c \u0627\u0628 \u062c\u0648\u0627\u0628\u0627\u062a \u0627\u0631\u062f\u0648 \u0645\u06cc\u06ba \u062f\u06cc\u06d2 \u062c\u0627\u0626\u06cc\u06ba \u06af\u06d2\u06d4 \u0622\u067e \u0627\u0631\u062f\u0648 \u0645\u06cc\u06ba \u0644\u06a9\u06be \u0628\u06be\u06cc \u0633\u06a9\u062a\u06d2 \u06c1\u06cc\u06ba \u0627\u0648\u0631 \u0645\u0627\u0626\u06cc\u06a9 \u062f\u0628\u0627 \u06a9\u0631 \u0628\u0648\u0644 \u0628\u06be\u06cc \u0633\u06a9\u062a\u06d2 \u06c1\u06cc\u06ba\u06d4", "The microphone is blocked. Allow microphone access in your browser, then tap the mic again.": "\u0645\u0627\u0626\u06cc\u06a9 \u0628\u0646\u062f \u06c1\u06d2\u06d4 \u0627\u067e\u0646\u06d2 \u0628\u0631\u0627\u0624\u0632\u0631 \u0645\u06cc\u06ba \u0645\u0627\u0626\u06cc\u06a9 \u06a9\u06cc \u0627\u062c\u0627\u0632\u062a \u062f\u06cc\u06ba\u060c \u067e\u06be\u0631 \u062f\u0648\u0628\u0627\u0631\u06c1 \u0645\u0627\u0626\u06cc\u06a9 \u062f\u0628\u0627\u0626\u06cc\u06ba\u06d4", "I did not hear anything. Tap the mic and try again.": "\u06a9\u0686\u06be \u0633\u0646\u0627\u0626\u06cc \u0646\u06c1\u06cc\u06ba \u062f\u06cc\u0627\u06d4 \u0645\u0627\u0626\u06cc\u06a9 \u062f\u0628\u0627 \u06a9\u0631 \u062f\u0648\u0628\u0627\u0631\u06c1 \u06a9\u0648\u0634\u0634 \u06a9\u0631\u06cc\u06ba\u06d4", "Voice input did not work this time. You can type instead.": "\u0627\u0633 \u0628\u0627\u0631 \u0622\u0648\u0627\u0632 \u0633\u06d2 \u0627\u0646 \u067e\u0679 \u06a9\u0627\u0645 \u0646\u06c1\u06cc\u06ba \u06a9\u0631 \u0633\u06a9\u0627\u06d4 \u0622\u067e \u0644\u06a9\u06be \u06a9\u0631 \u0628\u06be\u06cc \u0628\u06be\u06cc\u062c \u0633\u06a9\u062a\u06d2 \u06c1\u06cc\u06ba\u06d4", "Your device has no Urdu voice, so I cannot read Urdu aloud. Replies stay in text.": "\u0622\u067e \u06a9\u06d2 \u0688\u06cc\u0648\u0627\u0626\u0633 \u0645\u06cc\u06ba \u0627\u0631\u062f\u0648 \u0622\u0648\u0627\u0632 \u0645\u0648\u062c\u0648\u062f \u0646\u06c1\u06cc\u06ba\u060c \u0627\u0633 \u0644\u06cc\u06d2 \u062c\u0648\u0627\u0628\u0627\u062a \u0628\u0648\u0644 \u06a9\u0631 \u0646\u06c1\u06cc\u06ba \u0633\u0646\u0627\u0626\u06d2 \u062c\u0627 \u0633\u06a9\u062a\u06d2\u06d4 \u062c\u0648\u0627\u0628\u0627\u062a \u062a\u062d\u0631\u06cc\u0631\u06cc \u0631\u06c1\u06cc\u06ba \u06af\u06d2\u06d4", "Today": "\u0622\u062c", "Tomorrow": "\u06a9\u0644", "Sunday": "\u0627\u062a\u0648\u0627\u0631", "Monday": "\u067e\u06cc\u0631", "Tuesday": "\u0645\u0646\u06af\u0644", "Wednesday": "\u0628\u062f\u06be", "Thursday": "\u062c\u0645\u0639\u0631\u0627\u062a", "Friday": "\u062c\u0645\u0639\u06c1", "Saturday": "\u06c1\u0641\u062a\u06c1", "Available": "\u062f\u0633\u062a\u06cc\u0627\u0628", "Sold": "\u0641\u0631\u0648\u062e\u062a \u06c1\u0648 \u0686\u06a9\u06cc", "Rented": "\u06a9\u0631\u0627\u0626\u06d2 \u067e\u0631 \u062f\u06cc \u062c\u0627 \u0686\u06a9\u06cc", "Reserved": "\u0645\u062d\u0641\u0648\u0638 \u0634\u062f\u06c1", "Booked": "\u0628\u06a9 \u06c1\u0648 \u0686\u06a9\u06cc", "Under Offer": "\u0622\u0641\u0631 \u067e\u0631"};
  var DAY_UR = {"Today": "\u0622\u062c", "Tomorrow": "\u06a9\u0644", "Sunday": "\u0627\u062a\u0648\u0627\u0631", "Monday": "\u067e\u06cc\u0631", "Tuesday": "\u0645\u0646\u06af\u0644", "Wednesday": "\u0628\u062f\u06be", "Thursday": "\u062c\u0645\u0639\u0631\u0627\u062a", "Friday": "\u062c\u0645\u0639\u06c1", "Saturday": "\u06c1\u0641\u062a\u06c1"}, STATUS_UR = {"Available": "\u062f\u0633\u062a\u06cc\u0627\u0628", "Sold": "\u0641\u0631\u0648\u062e\u062a \u06c1\u0648 \u0686\u06a9\u06cc", "Rented": "\u06a9\u0631\u0627\u0626\u06d2 \u067e\u0631 \u062f\u06cc \u062c\u0627 \u0686\u06a9\u06cc", "Reserved": "\u0645\u062d\u0641\u0648\u0638 \u0634\u062f\u06c1", "Booked": "\u0628\u06a9 \u06c1\u0648 \u0686\u06a9\u06cc", "Under Offer": "\u0622\u0641\u0631 \u067e\u0631"}, NEAR_UR = {"a school": "\u0627\u0633\u06a9\u0648\u0644", "a park": "\u067e\u0627\u0631\u06a9", "a hospital": "\u06c1\u0633\u067e\u062a\u0627\u0644", "a market": "\u0645\u0627\u0631\u06a9\u06cc\u0679", "a mosque": "\u0645\u0633\u062c\u062f", "the main road": "\u0645\u06cc\u0646 \u0631\u0648\u0688", "school": "\u0627\u0633\u06a9\u0648\u0644", "park": "\u067e\u0627\u0631\u06a9", "hospital": "\u06c1\u0633\u067e\u062a\u0627\u0644", "market": "\u0645\u0627\u0631\u06a9\u06cc\u0679", "mosque": "\u0645\u0633\u062c\u062f", "main road": "\u0645\u06cc\u0646 \u0631\u0648\u0688"}, FEAT_UR = {"a swimming pool": "\u0633\u0648\u0626\u0645\u0646\u06af \u067e\u0648\u0644", "a garden": "\u0628\u0627\u063a", "solar panels": "\u0633\u0648\u0644\u0631 \u067e\u06cc\u0646\u0644", "furnishing": "\u0641\u0631\u0646\u06cc\u0686\u0631", "a lift": "\u0644\u0641\u0679", "backup power": "\u0628\u06cc\u06a9 \u0627\u067e \u067e\u0627\u0648\u0631", "security": "\u0633\u06cc\u06a9\u06cc\u0648\u0631\u0679\u06cc", "a gym": "\u062c\u0645", "a balcony or terrace": "\u0628\u0627\u0644\u06a9\u0646\u06cc \u06cc\u0627 \u0679\u06cc\u0631\u0633", "a basement": "\u0628\u06cc\u0633\u0645\u0646\u0679", "servant quarters": "\u0633\u0631\u0648\u0646\u0679 \u06a9\u0648\u0627\u0631\u0679\u0631", "a home theatre": "\u06c1\u0648\u0645 \u062a\u06be\u06cc\u0679\u0631", "parking": "\u067e\u0627\u0631\u06a9\u0646\u06af", "air conditioning": "\u0627\u06cc\u0626\u0631 \u06a9\u0646\u0688\u06cc\u0634\u0646\u0646\u06af"}, TIER_UR = {"Good price": "\u0627\u0686\u06be\u06cc \u0642\u06cc\u0645\u062a", "Fair price": "\u0645\u0646\u0627\u0633\u0628 \u0642\u06cc\u0645\u062a", "Above average": "\u0627\u0648\u0633\u0637 \u0633\u06d2 \u0632\u06cc\u0627\u062f\u06c1", "Premium price": "\u067e\u0631\u06cc\u0645\u06cc\u0645 \u0642\u06cc\u0645\u062a"};
  URDU[SCRIPT.welcome2] = "\u0622\u067e \u0645\u062c\u06be \u0633\u06d2 \u0648\u0632\u0679 \u0628\u06a9 \u06a9\u0631\u0648\u0627 \u0633\u06a9\u062a\u06d2 \u06c1\u06cc\u06ba\u060c \u067e\u0631\u0627\u067e\u0631\u0679\u06cc \u062a\u0644\u0627\u0634 \u06a9\u0631 \u0633\u06a9\u062a\u06d2 \u06c1\u06cc\u06ba\u060c \u06cc\u0627 \u06a9\u0633\u06cc \u0644\u0633\u0679\u0646\u06af \u06a9\u06d2 \u0628\u0627\u0631\u06d2 \u0645\u06cc\u06ba \u0633\u0648\u0627\u0644 \u067e\u0648\u0686\u06be \u0633\u06a9\u062a\u06d2 \u06c1\u06cc\u06ba\u06d4 \u0622\u067e \u0644\u06a9\u06be \u0633\u06a9\u062a\u06d2 \u06c1\u06cc\u06ba \u06cc\u0627 \u0622\u0648\u0627\u0632 \u06a9\u0627 \u0628\u0679\u0646 \u062f\u0628\u0627 \u06a9\u0631 \u0628\u0648\u0644 \u0633\u06a9\u062a\u06d2 \u06c1\u06cc\u06ba\u06d4";
  var MORE_UR = {"Explore the website": "\u0648\u06cc\u0628 \u0633\u0627\u0626\u0679 \u062f\u06cc\u06a9\u06be\u06cc\u06ba", "Sorry, I could not process that just now.": "\u0645\u0639\u0630\u0631\u062a\u060c \u0645\u06cc\u06ba \u0627\u0628\u06be\u06cc \u0627\u0633 \u067e\u0631 \u06a9\u0627\u0631\u0631\u0648\u0627\u0626\u06cc \u0646\u06c1\u06cc\u06ba \u06a9\u0631 \u0633\u06a9\u06cc\u06d4", "Privacy Policy": "\u067e\u0631\u0627\u0626\u06cc\u0648\u06cc\u0633\u06cc \u067e\u0627\u0644\u06cc\u0633\u06cc"};
  for (var mk in MORE_UR) URDU[mk] = MORE_UR[mk];
  /* the general "We will call X." rule must not catch this longer sentence, so it goes first */
  var CALL_CONFIRM_UR = [/^We will call (.+) to confirm\.$/, function (m) { return "\u06c1\u0645 \u062a\u0635\u062f\u06cc\u0642 \u06a9\u06d2 \u0644\u06cc\u06d2 " + m[1] + " \u067e\u0631 \u06a9\u0627\u0644 \u06a9\u0631\u06cc\u06ba \u06af\u06d2\u06d4"; }];
  /* units and parking wording; listing names and addresses stay in English */
  function unitsUr(x) {
    return String(x).replace(/\bmarla\b/gi, "\u0645\u0631\u0644\u06c1").replace(/\bkanal\b/gi, "\u06a9\u0646\u0627\u0644").replace(/\bsq\.? ?ft\.?/gi, "\u0645\u0631\u0628\u0639 \u0641\u0679")
      .replace(/(\d+) cars?\b/gi, "$1 \u06af\u0627\u0691\u06cc\u0627\u06ba").replace(/^Parking:/i, "\u067e\u0627\u0631\u06a9\u0646\u06af:");
  }
  function featUr(f) {
    var t = f.trim(), i;
    for (i = 0; i < FEAT.length; i++) if (/^[a-z ]+$/i.test(t) && t.split(" ").length <= 2 && FEAT[i][1].test(t) && FEAT_UR[FEAT[i][2]]) return FEAT_UR[FEAT[i][2]];
    return unitsUr(t);
  }
  function dUr(x) { return DAY_UR[x] || x; }
  function onDay(x) { return dUr(x) + (x === "Today" || x === "Tomorrow" ? "" : " \u06a9\u0648"); }
  function sUr(x) { return STATUS_UR[x] || x; }
  var URDU_RULES = [
    [/^Call (.+) or WhatsApp us: (.+)$/, function (m) { return "\u06a9\u0627\u0644 \u06a9\u0631\u06cc\u06ba: " + m[1] + " \u06cc\u0627 \u0648\u0627\u0679\u0633 \u0627\u06cc\u067e \u06a9\u0631\u06cc\u06ba: " + m[2]; }],
    [/^Need us sooner\? Call (.+) or WhatsApp: (.+)$/, function (m) { return "\u062c\u0644\u062f\u06cc \u0631\u0627\u0628\u0637\u06c1 \u06a9\u0631\u0646\u0627 \u06c1\u0648 \u062a\u0648 \u06a9\u0627\u0644 \u06a9\u0631\u06cc\u06ba: " + m[1] + " \u06cc\u0627 \u0648\u0627\u0679\u0633 \u0627\u06cc\u067e \u06a9\u0631\u06cc\u06ba: " + m[2]; }],
    [/^Call (.+) or chat on WhatsApp: (.+)$/, function (m) { return "\u06a9\u0627\u0644 \u06a9\u0631\u06cc\u06ba: " + m[1] + " \u06cc\u0627 \u0648\u0627\u0679\u0633 \u0627\u06cc\u067e \u067e\u0631 \u0686\u06cc\u0679 \u06a9\u0631\u06cc\u06ba: " + m[2]; }],
    [/^Thank you, (.+)\. An agent will contact you shortly\.$/, function (m) { return "\u0634\u06a9\u0631\u06cc\u06c1\u060c " + m[1] + "\u06d4 \u06c1\u0645\u0627\u0631\u0627 \u0627\u06cc\u062c\u0646\u0679 \u062c\u0644\u062f \u0622\u067e \u0633\u06d2 \u0631\u0627\u0628\u0637\u06c1 \u06a9\u0631\u06d2 \u06af\u0627\u06d4"; }],
    [/^Thank you, (.+)\. We have saved your request and our team will be in touch\.$/, function (m) { return "\u0634\u06a9\u0631\u06cc\u06c1\u060c " + m[1] + "\u06d4 \u06c1\u0645 \u0646\u06d2 \u0622\u067e \u06a9\u06cc \u062f\u0631\u062e\u0648\u0627\u0633\u062a \u0645\u062d\u0641\u0648\u0638 \u06a9\u0631 \u0644\u06cc \u06c1\u06d2 \u0627\u0648\u0631 \u06c1\u0645\u0627\u0631\u06cc \u0679\u06cc\u0645 \u062c\u0644\u062f \u0631\u0627\u0628\u0637\u06c1 \u06a9\u0631\u06d2 \u06af\u06cc\u06d4"; }],
    [/^Thanks, (.+)\. What is your phone number\? Our agent will use it to contact you\.$/, function (m) { return "\u0634\u06a9\u0631\u06cc\u06c1\u060c " + m[1] + "\u06d4 \u0622\u067e \u06a9\u0627 \u0641\u0648\u0646 \u0646\u0645\u0628\u0631 \u06a9\u06cc\u0627 \u06c1\u06d2\u061f \u06c1\u0645\u0627\u0631\u0627 \u0627\u06cc\u062c\u0646\u0679 \u0627\u0633\u06cc \u067e\u0631 \u0631\u0627\u0628\u0637\u06c1 \u06a9\u0631\u06d2 \u06af\u0627\u06d4"; }],
    [/^Ask or book: (.+)$/, function (m) { return "\u067e\u0648\u0686\u06be\u06cc\u06ba \u06cc\u0627 \u0628\u06a9 \u06a9\u0631\u06cc\u06ba: " + m[1]; }],
    [/^Book: (.+)$/, function (m) { return "\u0628\u06a9 \u06a9\u0631\u06cc\u06ba: " + m[1]; }],
    [/^What time on (.+)\?$/, function (m) { return onDay(m[1]) + " \u06a9\u0633 \u0648\u0642\u062a\u061f"; }],
    [/^This property is currently (.+)\. You can still ask about it, but I can't book a visit for it\.$/, function (m) { return "\u06cc\u06c1 \u067e\u0631\u0627\u067e\u0631\u0679\u06cc \u0627\u0633 \u0648\u0642\u062a " + sUr(m[1]) + " \u06c1\u06d2\u06d4 \u0622\u067e \u0627\u0633 \u06a9\u06d2 \u0628\u0627\u0631\u06d2 \u0645\u06cc\u06ba \u067e\u06be\u0631 \u0628\u06be\u06cc \u067e\u0648\u0686\u06be \u0633\u06a9\u062a\u06d2 \u06c1\u06cc\u06ba\u060c \u0644\u06cc\u06a9\u0646 \u0627\u0633 \u06a9\u06d2 \u0644\u06cc\u06d2 \u0648\u0632\u0679 \u0628\u06a9 \u0646\u06c1\u06cc\u06ba \u06c1\u0648 \u0633\u06a9\u062a\u0627\u06d4"; }],
    [/^(.+) is currently (.+), so I can't book a visit for it\.$/, function (m) { return m[1] + " \u0627\u0633 \u0648\u0642\u062a " + sUr(m[2]) + " \u06c1\u06d2\u060c \u0627\u0633 \u0644\u06cc\u06d2 \u0627\u0633 \u06a9\u0627 \u0648\u0632\u0679 \u0628\u06a9 \u0646\u06c1\u06cc\u06ba \u06c1\u0648 \u0633\u06a9\u062a\u0627\u06d4"; }],
    [/^I don't have that detail for this property\. (.+)$/, function (m) { return "\u0627\u0633 \u067e\u0631\u0627\u067e\u0631\u0679\u06cc \u06a9\u06d2 \u0628\u0627\u0631\u06d2 \u0645\u06cc\u06ba \u06cc\u06c1 \u062a\u0641\u0635\u06cc\u0644 \u0645\u06cc\u0631\u06d2 \u067e\u0627\u0633 \u0646\u06c1\u06cc\u06ba \u06c1\u06d2\u06d4 " + trLine(m[1]); }],
    [/^Nothing available matches (.+?)(?: in (.+?))? right now\.$/, function (m) { return "\u0627\u0633 \u0648\u0642\u062a " + (m[2] ? (URDU[m[2]] || m[2]) + " \u0645\u06cc\u06ba " : "") + (m[1] === "any budget" ? "" : m[1] + " \u06a9\u06d2 \u0628\u062c\u0679 \u0645\u06cc\u06ba ") + "\u06a9\u0648\u0626\u06cc \u067e\u0631\u0627\u067e\u0631\u0679\u06cc \u062f\u0633\u062a\u06cc\u0627\u0628 \u0646\u06c1\u06cc\u06ba\u06d4"; }],
    [/^Nothing matches within (.+), but these are the closest options in that area:$/, function (m) { return m[1] + " \u06a9\u06d2 \u0627\u0646\u062f\u0631 \u06a9\u0686\u06be \u0646\u06c1\u06cc\u06ba \u0645\u0644\u0627\u060c \u0644\u06cc\u06a9\u0646 \u0627\u0633 \u0639\u0644\u0627\u0642\u06d2 \u0645\u06cc\u06ba \u06cc\u06c1 \u0642\u0631\u06cc\u0628 \u062a\u0631\u06cc\u0646 \u0622\u067e\u0634\u0646\u0632 \u06c1\u06cc\u06ba:"; }],
    [/^Here are available (?:(residential|commercial) )?(property|rental) options within (.+?)(?: in ([^:]+))?:$/, function (m) { return (m[3] === "any budget" ? "" : m[3] + " \u06a9\u06d2 \u0627\u0646\u062f\u0631 ") + "\u062f\u0633\u062a\u06cc\u0627\u0628 " + (m[1] ? (m[1] === "residential" ? "\u0631\u06c1\u0627\u0626\u0634\u06cc " : "\u06a9\u0645\u0631\u0634\u0644 ") : "") + (m[2] === "rental" ? "\u06a9\u0631\u0627\u0626\u06d2 \u06a9\u06cc \u067e\u0631\u0627\u067e\u0631\u0679\u06cc\u0632" : "\u067e\u0631\u0627\u067e\u0631\u0679\u06cc\u0632") + (m[4] ? " (" + (URDU[m[4]] || m[4]) + "):" : ":"); }],
    [/^Our visit slots are (.+)\. Which works\?$/, function (m) { return "\u06c1\u0645\u0627\u0631\u06d2 \u0648\u0632\u0679 \u06a9\u06d2 \u0627\u0648\u0642\u0627\u062a \u06cc\u06c1 \u06c1\u06cc\u06ba: " + m[1].replace(/, /g, "\u060c ") + "\u06d4 \u0622\u067e \u06a9\u06d2 \u0644\u06cc\u06d2 \u06a9\u0648\u0646 \u0633\u0627 \u0645\u0646\u0627\u0633\u0628 \u06c1\u06d2\u061f"; }],
    [/^\u2022 (.+) \((.+)\) at (.+)$/, function (m) { return "\u2022 " + dUr(m[1]) + " (" + m[2] + ") \u06a9\u0648 " + m[3]; }],
    [/^(Today|Tomorrow|Sunday|Monday|Tuesday|Wednesday|Thursday|Friday|Saturday) at (.+)$/, function (m) { return onDay(m[1]) + " " + m[2]; }],
    [/^We will call (.+)\.$/, function (m) { return "\u06c1\u0645 \u0622\u067e \u06a9\u0648 " + m[1] + " \u067e\u0631 \u06a9\u0627\u0644 \u06a9\u0631\u06cc\u06ba \u06af\u06d2\u06d4"; }],
    [/^I could not record that just now\. Please WhatsApp us the word STOP at (.+) and we will stop all messages\.$/, function (m) { return "\u06cc\u06c1 \u0627\u0628\u06be\u06cc \u0631\u06cc\u06a9\u0627\u0631\u0688 \u0646\u06c1\u06cc\u06ba \u06c1\u0648 \u0633\u06a9\u0627\u06d4 \u0628\u0631\u0627\u06c1\u0650 \u06a9\u0631\u0645 " + m[1] + " \u067e\u0631 \u06c1\u0645\u06cc\u06ba \u0648\u0627\u0679\u0633 \u0627\u06cc\u067e \u067e\u0631 STOP \u0644\u06a9\u06be \u0628\u06be\u06cc\u062c\u06cc\u06ba\u060c \u06c1\u0645 \u062a\u0645\u0627\u0645 \u067e\u06cc\u063a\u0627\u0645\u0627\u062a \u0628\u0646\u062f \u06a9\u0631 \u062f\u06cc\u06ba \u06af\u06d2\u06d4"; }],
    [/^Please tap "(.+)" or "(.+)" \(or type yes or no\)\. Choosing No still lets us handle your request\.$/, function (m) { return "\u0628\u0631\u0627\u06c1\u0650 \u06a9\u0631\u0645 \"" + trLine(m[1]) + "\" \u06cc\u0627 \"" + trLine(m[2]) + "\" \u062f\u0628\u0627\u0626\u06cc\u06ba (\u06cc\u0627 \u06c1\u0627\u06ba \u06cc\u0627 \u0646\u06c1\u06cc\u06ba \u0644\u06a9\u06be\u06cc\u06ba)\u06d4 \u0646\u06c1\u06cc\u06ba \u0645\u0646\u062a\u062e\u0628 \u06a9\u0631\u0646\u06d2 \u067e\u0631 \u0628\u06be\u06cc \u06c1\u0645 \u0622\u067e \u06a9\u06cc \u062f\u0631\u062e\u0648\u0627\u0633\u062a \u067e\u0631 \u06a9\u0627\u0645 \u06a9\u0631\u06cc\u06ba \u06af\u06d2\u06d4"; }],
    [/^Under (\d+(?:\.\d+)?) (Crore|Lakh)$/, function (m) { return m[1] + " " + (m[2] === "Crore" ? "\u06a9\u0631\u0648\u0691" : "\u0644\u0627\u06a9\u06be") + " \u0633\u06d2 \u06a9\u0645"; }],
    [/^Yes, (a school|a park|a hospital|a market|a mosque|the main road) is about (\S+) minutes away\.$/, function (m) { return "\u062c\u06cc \u06c1\u0627\u06ba\u060c " + NEAR_UR[m[1]] + " \u062a\u0642\u0631\u06cc\u0628\u0627\u064b " + m[2] + " \u0645\u0646\u0679 \u06a9\u06d2 \u0641\u0627\u0635\u0644\u06d2 \u067e\u0631 \u06c1\u06d2\u06d4"; }],
    [/^I don't have the distance to (.+) for this property\. Our team can confirm it for you\.$/, function (m) { return "\u0627\u0633 \u067e\u0631\u0627\u067e\u0631\u0679\u06cc \u0633\u06d2 " + (NEAR_UR[m[1]] || m[1]) + " \u06a9\u0627 \u0641\u0627\u0635\u0644\u06c1 \u0645\u06cc\u0631\u06d2 \u067e\u0627\u0633 \u0646\u06c1\u06cc\u06ba \u06c1\u06d2\u06d4 \u06c1\u0645\u0627\u0631\u06cc \u0679\u06cc\u0645 \u0627\u0633 \u06a9\u06cc \u062a\u0635\u062f\u06cc\u0642 \u06a9\u0631 \u0633\u06a9\u062a\u06cc \u06c1\u06d2\u06d4"; }],
    [/^Nearby \(by travel time\): (.+)\.$/, function (m) { return "\u0622\u0633 \u067e\u0627\u0633 (\u0633\u0641\u0631 \u06a9\u06d2 \u0648\u0642\u062a \u06a9\u06d2 \u0644\u062d\u0627\u0638 \u0633\u06d2): " + m[1].split(", ").map(function (x) { var k = x.match(/^(.+) (\d+) min$/); return k ? (NEAR_UR[k[1]] || k[1]) + " " + k[2] + " \u0645\u0646\u0679" : x; }).join("\u060c ") + "\u06d4"; }],
    [/^Yes, it has (.+?) \((.+)\)\.$/, function (m) { return "\u062c\u06cc \u06c1\u0627\u06ba\u060c \u0627\u0633 \u0645\u06cc\u06ba " + (FEAT_UR[m[1]] || m[1]) + " \u0645\u0648\u062c\u0648\u062f \u06c1\u06d2 (" + m[2].split(", ").map(featUr).join("\u060c ") + ")\u06d4"; }],
    [/^I don't see (.+?) listed for this property\. Our team can double-check\.$/, function (m) { return "\u0627\u0633 \u067e\u0631\u0627\u067e\u0631\u0679\u06cc \u06a9\u06d2 \u0644\u06cc\u06d2 " + (FEAT_UR[m[1]] || m[1]) + " \u062f\u0631\u062c \u0646\u06c1\u06cc\u06ba \u06c1\u06d2\u06d4 \u06c1\u0645\u0627\u0631\u06cc \u0679\u06cc\u0645 \u062f\u0648\u0628\u0627\u0631\u06c1 \u0686\u06cc\u06a9 \u06a9\u0631 \u0633\u06a9\u062a\u06cc \u06c1\u06d2\u06d4"; }],
    [/^Features: (.+)\.$/, function (m) { return "\u062e\u0635\u0648\u0635\u06cc\u0627\u062a: " + m[1].split(", ").map(featUr).join("\u060c ") + "\u06d4"; }],
    [/^At about Rs ([\d,]+) (per sq ft(?: per month)?), this is (within the typical range|(\d+)% (below|above) the typical rate) for (.+?) \(typically Rs ([\d,]+) to ([\d,]+)\), so I would rate it \u201c(.+?)\u201d\. It is a guide, not a valuation\.( These are demo rates for now\.)?$/, function (m) {
      var unit = "\u0641\u06cc \u0645\u0631\u0628\u0639 \u0641\u0679" + (/month/.test(m[2]) ? " \u0645\u0627\u06c1\u0627\u0646\u06c1" : "");
      var where = m[3] === "within the typical range" ? "\u0639\u0627\u0645 \u0631\u06cc\u0646\u062c \u06a9\u06d2 \u0627\u0646\u062f\u0631 \u06c1\u06d2" : "\u0639\u0627\u0645 \u0631\u06cc\u0679 \u0633\u06d2 " + m[4] + "% " + (m[5] === "below" ? "\u06a9\u0645" : "\u0632\u06cc\u0627\u062f\u06c1") + " \u06c1\u06d2";
      return "\u062a\u0642\u0631\u06cc\u0628\u0627\u064b " + m[1] + " \u0631\u0648\u067e\u06d2 " + unit + " \u06a9\u06d2 \u062d\u0633\u0627\u0628 \u0633\u06d2\u060c \u06cc\u06c1 " + m[6] + " \u06a9\u06d2 \u0644\u06cc\u06d2 " + where + " (\u0639\u0627\u0645 \u0637\u0648\u0631 \u067e\u0631 " + m[7] + " \u0633\u06d2 " + m[8] + " \u0631\u0648\u067e\u06d2)\u060c \u0627\u0633 \u0644\u06cc\u06d2 \u0627\u0633\u06d2 \u201c" + (TIER_UR[m[9]] || m[9]) + "\u201d \u06a9\u06d2 \u062f\u0631\u062c\u06d2 \u0645\u06cc\u06ba \u0631\u06a9\u06be\u0627 \u062c\u0627 \u0633\u06a9\u062a\u0627 \u06c1\u06d2\u06d4 \u06cc\u06c1 \u0635\u0631\u0641 \u0631\u06c1\u0646\u0645\u0627\u0626\u06cc \u06c1\u06d2\u060c \u0628\u0627\u0642\u0627\u0639\u062f\u06c1 \u0648\u06cc\u0644\u06cc\u0648\u06cc\u0634\u0646 \u0646\u06c1\u06cc\u06ba\u06d4" + (m[10] ? " \u0641\u06cc \u0627\u0644\u062d\u0627\u0644 \u06cc\u06c1 \u0646\u0645\u0648\u0646\u06d2 \u06a9\u06d2 \u0631\u06cc\u0679\u0633 \u06c1\u06cc\u06ba\u06d4" : ""); }],
    [/^(.+) has (\d+) bedrooms and (\d+) bathrooms\.$/, function (m) { return m[1] + " \u0645\u06cc\u06ba " + m[2] + " \u0628\u06cc\u0688 \u0631\u0648\u0645 \u0627\u0648\u0631 " + m[3] + " \u0628\u0627\u062a\u06be \u0631\u0648\u0645 \u06c1\u06cc\u06ba\u06d4"; }],
    [/^(.+) has (\d+) bedrooms\.$/, function (m) { return m[1] + " \u0645\u06cc\u06ba " + m[2] + " \u0628\u06cc\u0688 \u0631\u0648\u0645 \u06c1\u06cc\u06ba\u06d4"; }],
    [/^It has (\d+) bathrooms\.$/, function (m) { return "\u0627\u0633 \u0645\u06cc\u06ba " + m[1] + " \u0628\u0627\u062a\u06be \u0631\u0648\u0645 \u06c1\u06cc\u06ba\u06d4"; }],
    [/^The area is (.+)\.$/, function (m) { return "\u0631\u0642\u0628\u06c1 " + unitsUr(m[1]) + " \u06c1\u06d2\u06d4"; }],
    [/^It is in (.+)\.$/, function (m) { return "\u06cc\u06c1 " + m[1] + " \u0645\u06cc\u06ba \u06c1\u06d2\u06d4"; }],
    [/^(.+) is (PKR .+)\.$/, function (m) { return m[1] + " \u06a9\u06cc \u0642\u06cc\u0645\u062a " + m[2] + " \u06c1\u06d2\u06d4"; }]
  ];
  URDU_RULES.push([/^Got it, I have changed your name to (.+)\. What is your phone number\?$/, function (m) { return "\u0679\u06be\u06cc\u06a9 \u06c1\u06d2\u060c \u0622\u067e \u06a9\u0627 \u0646\u0627\u0645 " + m[1] + " \u06a9\u0631 \u062f\u06cc\u0627 \u06c1\u06d2\u06d4 \u0622\u067e \u06a9\u0627 \u0641\u0648\u0646 \u0646\u0645\u0628\u0631 \u06a9\u06cc\u0627 \u06c1\u06d2\u061f"; }]);
  /* the name exactly as the person means it: strips "my name is ...", "mera naam ... hai", trailing dots, and tidies lowercase names */
  function cleanName(raw) {
    var s = String(raw).trim().replace(/\s+/g, " ").replace(/[.,!?;:\u06d4\u061f]+$/, "");
    var stripped = s
      .replace(/^(?:(?:no+|nope|nahi+|nahin|nai|actually|sorry|wait|oops|wrong|correction)[\s,.!:;\-]+)+/i, "")
      .replace(/^(?:(?:hi|hello|hey|salam|assalam o alaikum|assalamualaikum|aoa)[\s,!.]+)?(?:my name is|my name's|my name|name is|i am|i'm|this is|it is|it's|its|call me|mera naam|mera name|mera nam|naam|name|main|mein)(?:\s*[:\-]\s*|\s+)/i, "")
      .replace(/\s+(?:hai|hy|hain)$/i, "")
      .replace(/^(?:\u0645\u06cc\u0631\u0627 \u0646\u0627\u0645|\u0646\u0627\u0645)\s+/, "")
      .replace(/\s+\u06c1\u06d2$/, "")
      .trim();
    if (stripped.length >= 2) s = stripped;
    if (/^[a-z\s.'\-]+$/.test(s)) s = s.replace(/(^|[\s\-'])([a-z])/g, function (a, b, c) { return b + c.toUpperCase(); });
    return s;
  }
  function validName(n) { return n.length >= 2 && n.length <= 60 && !/\d{3,}/.test(n) && /[A-Za-z\u0600-\u06ff]/.test(n); }
  URDU_RULES.unshift(CALL_CONFIRM_UR);
  function trLine(l) {
    if (URDU[l] != null) return URDU[l];
    for (var i = 0; i < URDU_RULES.length; i++) { var m = l.match(URDU_RULES[i][0]); if (m) return URDU_RULES[i][1](m); }
    return l;
  }
  function trPost(x) {
    return x.replace(/PKR ([\d.,]+) Crore/g, "$1 \u06a9\u0631\u0648\u0691 \u0631\u0648\u067e\u06d2").replace(/PKR ([\d.,]+) Lakh/g, "$1 \u0644\u0627\u06a9\u06be \u0631\u0648\u067e\u06d2").replace(/PKR ([\d,]+)/g, "$1 \u0631\u0648\u067e\u06d2")
      .replace(/ \/ month/g, " \u0645\u0627\u06c1\u0627\u0646\u06c1").replace(/ \/ year/g, " \u0633\u0627\u0644\u0627\u0646\u06c1")
      .replace(/(\d{1,2}):(\d{2}) (AM|PM)/g, function (a, h, mi, ap) { var H = +h; return h + ":" + mi + " " + (ap === "AM" ? "\u0635\u0628\u062d" : (H === 12 || H < 4 ? "\u062f\u0648\u067e\u06c1\u0631" : "\u0634\u0627\u0645")); });
  }
  function tr(x) {
    if (state.lang !== "ur" || x == null) return x;
    x = String(x);
    if (URDU[x] != null) return trPost(URDU[x]);
    return trPost(x.split("\n").map(trLine).join("\n"));
  }
  function ph() { return state.lang === "ur" ? "\u0627\u067e\u0646\u0627 \u067e\u06cc\u063a\u0627\u0645 \u0644\u06a9\u06be\u06cc\u06ba\u2026" : "Type your message\u2026"; }
  var urFontOk = false, urFontWait = [], urFontStarted = false;
  function ensureUrduFont(cb) {
    if (urFontOk) return cb && cb();
    if (cb) urFontWait.push(cb);
    if (urFontStarted) return;
    urFontStarted = true;
    var fin = function () { if (urFontOk) return; urFontOk = true; var w = urFontWait; urFontWait = []; w.forEach(function (f) { try { f(); } catch (e) {} }); };
    var loadFace = function () { try { document.fonts.load('400 16px "Noto Nastaliq Urdu"', "\u0627\u0631\u062f\u0648").then(fin, fin); } catch (e) { fin(); } };
    var l = make("link"); l.id = "hcUrFont"; l.rel = "stylesheet"; l.href = "https://fonts.googleapis.com/css2?family=Noto+Nastaliq+Urdu:wght@400;500&display=swap";
    l.onload = loadFace; l.onerror = fin;
    document.head.appendChild(l);
    setTimeout(fin, 4500);
  }
  function loadUrduFont() { ensureUrduFont(); }
  function applyLang() {
    var ur = state.lang === "ur";
    voice.lang = ur ? "ur-PK" : "en-US";
    if (!el.box) return;
    if (ur) { el.box.classList.add("ur"); loadUrduFont(); } else el.box.classList.remove("ur");
    el.input.placeholder = ph();
    el.input.setAttribute("aria-label", ur ? "\u067e\u06cc\u063a\u0627\u0645" : "Message");
    el.x.setAttribute("aria-label", ur ? "\u0686\u06cc\u0679 \u0628\u0646\u062f \u06a9\u0631\u06cc\u06ba" : "Close chat");
    el.box.setAttribute("aria-label", ur ? "\u062d\u06cc\u0627 \u0686\u06cc\u0679" : "Haya chat");
    el.send.title = ur ? "\u0628\u06be\u06cc\u062c\u06cc\u06ba" : "Send"; el.send.setAttribute("aria-label", el.send.title);
    el.sub.textContent = ur ? "\u0622\u067e \u06a9\u06cc \u06c1\u0648\u0645\u06cc \u0627\u06d2 \u0622\u0626\u06cc \u0627\u0633\u0633\u0679\u0646\u0679" : "Your Homy AI Assistant";
    el.btn.setAttribute("aria-label", ur ? "\u062d\u06cc\u0627 \u0633\u06d2 \u0686\u06cc\u0679 \u06a9\u0631\u06cc\u06ba" : "Chat with Haya");
    var ml = ur ? "\u0628\u0648\u0644 \u06a9\u0631 \u067e\u06cc\u063a\u0627\u0645 \u0628\u06be\u06cc\u062c\u06cc\u06ba" : "Speak your message";
    el.mic.setAttribute("aria-label", ml); el.mic.title = ml;
    el.lang.setAttribute("aria-label", ur ? "\u0632\u0628\u0627\u0646: \u0627\u0631\u062f\u0648\u06d4 \u0627\u0646\u06af\u0631\u06cc\u0632\u06cc \u06a9\u06d2 \u0644\u06cc\u06d2 \u062f\u0628\u0627\u0626\u06cc\u06ba" : "Language: English. Tap for Urdu");
    el.lang.title = ur ? "Switch to English" : "\u0627\u0631\u062f\u0648 \u0645\u06cc\u06ba \u0628\u062f\u0644\u06cc\u06ba";
    el.lgEn.className = "hc-lg" + (ur ? "" : " on"); el.lgUr.className = "hc-lg" + (ur ? " on" : "");
    setSpeaker(voice.speak);
  }
  function setLang(l, announce) {
    if (state.lang === l) return;
    if (l === "ur" && !urFontOk) {
      if (el.lang) { if (el.lang.classList.contains("busy")) return; el.lang.classList.add("busy"); }
      ensureUrduFont(function () { if (el.lang) el.lang.classList.remove("busy"); setLang(l, announce); });
      return;
    }
    stopListening(); stopSpeaking();
    state.lang = l; applyLang();
    if (announce) {
      say(l === "ur" ? "Okay, I will reply in Urdu now." : "Okay, I will reply in English now.");
      if (state.step === "idle") menu(); else if (lastChipItems) chips(lastChipItems);
    }
  }
  var lastChipItems = null;
  var el = {}, state = { lang: "en", step: "idle", lead: {}, open: false, greeted: false, busy: false, focus: null, search: null, known: {}, history: [], installment: false, flow: null, aiCount: 0 };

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
  function say(text, cls, instant, after, asIs, speech) {
    q(function () {
      var shown = asIs ? text : tr(text), m = make("div", "hc-m bot" + (cls ? " " + cls : ""), shown);
      m.setAttribute("dir", "auto");
      if (speech) m.setAttribute("data-speech", speech);   /* Urdu-script version for the voice (Roman Urdu cannot be read by an Urdu voice) */
      el.log.appendChild(wrapMsg(m, "bot"));
      speakText(speech || shown);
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
  function me(text) { var m = make("div", "hc-m me", text); m.setAttribute("dir", "auto"); el.log.appendChild(wrapMsg(m, "me")); scroll(); }
  function clearChips() { lastChipItems = null; [].slice.call(el.log.querySelectorAll(".hc-chips")).forEach(function (c) { var p = c.parentNode; if (p && p.classList) p.classList.remove("hc-has-chips"); c.remove(); }); }
  function chips(items) { q(function () { renderChips(items); }); }
  function renderChips(items) {
    clearChips(); lastChipItems = items;
    var w = make("div", "hc-chips");
    items.forEach(function (it) {
      var lab = tr(it.label), b = make("button", "hc-chip", lab);
      b.type = "button"; b.setAttribute("dir", "auto");
      b.addEventListener("click", function () { voice.speak = false; stopSpeaking(); clearChips(); me(lab); it.go(); });
      w.appendChild(b);
    });
    var last = el.log.lastElementChild, host = null;
    if (last && last.classList.contains("hc-row") && !last.classList.contains("me")) host = last.querySelector(".hc-m.bot");
    if (host) { host.classList.add("hc-has-chips"); host.appendChild(w); } else el.log.appendChild(w);
    scroll();
  }
  function card(l) { q(function () { renderCard(l); }); }
  function renderCard(l) {
    var c = make("div", "hc-card");
    c.appendChild(make("b", null, l.title));
    c.appendChild(document.createTextNode(l.location + " \u00b7 " + (state.lang === "ur" ? unitsUr(l.area) : l.area) + (l.beds ? " \u00b7 " + l.beds + (state.lang === "ur" ? " \u0628\u06cc\u0688" : " beds") : "")));
    c.appendChild(document.createElement("br"));
    c.appendChild(make("em", null, tr(priceText(l)) + (isAvail(l) ? "" : " \u00b7 " + tr(status(l)))));
    c.appendChild(document.createElement("br"));
    var a = make("a", null, tr("View property")); a.href = pageUrl(l); c.setAttribute("dir", state.lang === "ur" ? "rtl" : "auto");
    c.appendChild(a);
    el.log.appendChild(c);
  }
  /* ---------- Urdu script -> Roman keywords, so the same matching works for both ---------- */
  var UR = [
    ["\u067e\u0627\u0633\u0628\u0627\u0646", "pasban"], ["\u0644\u0648\u0626\u0631 \u06af\u0631\u0627\u0624\u0646\u0688", "lower ground"],
    ["\u0641\u0644\u0648\u0631 \u067e\u0644\u0627\u0646", "floor plan"], ["\u0633\u0648\u0627\u0644\u0627\u062a", "faq"], ["\u06c1\u0645\u0627\u0631\u06d2 \u0628\u0627\u0631\u06d2 \u0645\u06cc\u06ba", "about us"], ["\u067e\u0631\u0627\u0626\u06cc\u0648\u06cc\u0633\u06cc", "privacy"], ["\u0635\u0641\u062d\u06c1", "page"], ["\u0644\u06d2 \u062c\u0627\u0626\u06cc\u06ba", "take me"], ["\u06a9\u06be\u0648\u0644\u06cc\u06ba", "open"], ["\u0631\u0627\u0628\u0637\u06c1 \u06a9\u0627 \u0635\u0641\u062d\u06c1", "contact page"],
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
    ["\u0642\u06cc\u0645\u062a", "qeemat"], ["\u06a9\u062a\u0646\u0627", "kitna"], ["\u06a9\u062a\u0646\u06cc", "kitni"], ["\u06a9\u06cc\u0627", "kya"], ["\u0633\u0644\u0627\u0645", "salam"], ["\u06c1\u06cc\u0644\u0648", "hello"],
    ["\u06a9\u0631\u0627\u0626\u06d2", "rent"],
    ["\u062e\u0631\u06cc\u062f\u0646\u0627", "buy"],
    ["\u062e\u0631\u06cc\u062f\u06cc\u06ba", "buy"],
    ["\u062e\u0631\u06cc\u062f", "buy"],
    ["\u0645\u06a9\u0627\u0646", "ghar"],
    ["\u067e\u0631\u0627\u067e\u0631\u0679\u06cc", "property"],
    ["\u062c\u0627\u0626\u06cc\u062f\u0627\u062f", "property"],
    ["\u062a\u062c\u0627\u0631\u062a\u06cc", "commercial"],
    ["\u06a9\u0645\u0631\u0634\u0644", "commercial"],
    ["\u0631\u06c1\u0627\u0626\u0634\u06cc", "residential"],
    ["\u0628\u062c\u0679", "budget"],
    ["\u0642\u0631\u06cc\u0628", "qareeb"],
    ["\u0622\u0633 \u067e\u0627\u0633", "aas paas"],
    ["\u0642\u0633\u0637", "kist"],
    ["\u0627\u0642\u0633\u0627\u0637", "kist"],
    ["\u06a9\u0646\u0627\u0644", "kanal"],
    ["\u06a9\u0645\u0631\u06d2", "kamr"],
    ["\u06a9\u0645\u0631\u06c1", "kamr"],
    ["\u0628\u0627\u062a\u06be \u0631\u0648\u0645", "bathroom"],
    ["\u0648\u0627\u0634 \u0631\u0648\u0645", "washroom"],
    ["\u062e\u0635\u0648\u0635\u06cc\u0627\u062a", "features"],
    ["\u0633\u06c1\u0648\u0644\u06cc\u0627\u062a", "amenities"],
    ["\u0633\u0648\u0644\u0631", "solar"],
    ["\u0628\u0627\u063a", "garden"],
    ["\u067e\u0627\u0631\u06a9\u0646\u06af", "parking"],
    ["\u0644\u0641\u0679", "lift"],
    ["\u062c\u0646\u0631\u06cc\u0679\u0631", "generator"],
    ["\u0633\u06cc\u06a9\u06cc\u0648\u0631\u0679\u06cc", "security"],
    ["\u0633\u0648\u0626\u0645\u0646\u06af \u067e\u0648\u0644", "swimming pool"],
    ["\u06c1\u0648\u0645 \u062a\u06be\u06cc\u0679\u0631", "home theatre"],
    ["\u0628\u0627\u0644\u06a9\u0648\u0646\u06cc", "balcony"],
    ["\u0628\u06cc\u0633\u0645\u0646\u0679", "basement"],
    ["\u0679\u06cc\u0631\u0633", "terrace"],
    ["\u0631\u0642\u0628\u06c1", "area"],
    ["\u06a9\u06c1\u0627\u06ba", "kahan"],
    ["\u06a9\u062a\u0646\u06d2", "kitne"],
    ["\u062a\u0635\u062f\u06cc\u0642", "confirm"],
    ["\u0645\u0646\u0633\u0648\u062e", "cancel"],
    ["\u06a9\u06cc\u0646\u0633\u0644", "cancel"]
  ];
  var URD_YES = ["\u06c1\u0627\u06ba", "\u062c\u06cc", "\u062c\u06cc \u06c1\u0627\u06ba", "\u06c1\u0627\u06ba \u062c\u06cc", "\u0679\u06be\u06cc\u06a9", "\u0679\u06be\u06cc\u06a9 \u06c1\u06d2", "\u062c\u06cc \u0679\u06be\u06cc\u06a9 \u06c1\u06d2", "\u0627\u0648\u06a9\u06d2", "\u0645\u0646\u0638\u0648\u0631", "\u0645\u062c\u06be\u06d2 \u0645\u0646\u0638\u0648\u0631 \u06c1\u06d2", "\u062c\u06cc \u06c1\u0627\u06ba\u060c \u0645\u062c\u06be\u06d2 \u0645\u0646\u0638\u0648\u0631 \u06c1\u06d2", "\u0628\u0627\u0644\u06a9\u0644"], URD_NO = ["\u0646\u06c1\u06cc\u06ba", "\u0646\u0627", "\u062c\u06cc \u0646\u06c1\u06cc\u06ba", "\u0646\u06c1\u06cc\u06ba \u0634\u06a9\u0631\u06cc\u06c1", "\u062c\u06cc \u0646\u06c1\u06cc\u06ba \u0634\u06a9\u0631\u06cc\u06c1", "\u0646\u06c1\u06cc\u06ba\u060c \u0634\u06a9\u0631\u06cc\u06c1"];
  function normalizeUrdu(t) {
    t = String(t).replace(/[\u06f0-\u06f9]/g, function (c) { return String(c.charCodeAt(0) - 0x06f0); })
                 .replace(/[\u0660-\u0669]/g, function (c) { return String(c.charCodeAt(0) - 0x0660); });
    if (!/[\u0600-\u06ff]/.test(t)) return t;
    var core = t.replace(/[\u06d4.!\u061f?\s]+$/g, "").replace(/^\s+/, "").replace(/\s+/g, " ");
    if (URD_YES.indexOf(core) > -1) return "yes";
    if (URD_NO.indexOf(core) > -1) return "no";
    UR.forEach(function (p) { t = t.split(p[0]).join(" " + p[1] + " "); });
    return t.replace(/\s+/g, " ").trim();
  }

  /* ---------- answers about one listing (uses its features / nearby fields) ---------- */
  var NEAR = [
    ["school", /school|skool|college|university/, "a school"], ["park", /\bparks?\b/, "a park"], ["hospital", /hospital|clinic|doctor/, "a hospital"],
    ["market", /market|mall|shopping|bazaar|bazar/, "a market"], ["mosque", /mosque|masjid/, "a mosque"], ["mainroad", /main ?road|highway|motorway|\broad\b/, "the main road"]
  ];
  var FEAT = [
    [/pool|swimming/, /pool/i, "a swimming pool"], [/garden|lawn/, /garden|lawn/i, "a garden"], [/solar/, /solar/i, "solar panels"],
    [/furnish/, /furnish/i, "furnishing"], [/lift|elevator/, /lift/i, "a lift"], [/generator|backup|ups/, /generator|backup/i, "backup power"],
    [/security|guard/, /security/i, "security"], [/gym/, /gym/i, "a gym"], [/balcon|terrace/, /balcony|terrace/i, "a balcony or terrace"],
    [/basement/, /basement/i, "a basement"], [/servant|quarter/, /servant/i, "servant quarters"], [/theat?re|cinema/, /theat/i, "a home theatre"],
    [/parking|garage|porch/, /parking|porch/i, "parking"], [/\bac\b|air ?condition/, /\bAC\b|air/i, "air conditioning"]
  ];
  /* "car park", "where can I park", "gari park karni" are about parking, not a park nearby */
  var PARKING_VERB = /\bcar[\s-]?park\b|\b(?:can|to|i|we|you|where|car|cars|gari|gaari|bike) park\b(?!\s+(?:near|nearby|close|around))|\bpark (?:my|our|your|the|a) (?:car|cars|vehicle|bike|gari|gaari)\b|\bpark (?:karn[aei]|kar sak)/g;
  function answerAbout(l, t) {
    var out = [], i;
    t = t.replace(PARKING_VERB, " parking ");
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
      out.push("On selected properties you can pay in installments. Business Square units are booked with a small amount, then paid over 18 monthly installments with the balance on possession. Pasban Business Centre offices start from PKR 80 lac on a 2-year plan. Our team will confirm the plan for this property in writing. Would you like an agent to contact you?");
    if (/price|cost|qeemat|kitna|kitni|rate|how much|rent|kiraya/.test(t) && !/installment|instalment/.test(t)) out.push(l.title + " is " + priceText(l) + ".");
    if (/fair|reasonable|expensive|cheap|overpriced|costly|worth|good (price|deal)|value for money|sasta|sasti|mehng|mahng/.test(t) && window.HomyFairPrice) out.push(window.HomyFairPrice.answer(l));
    var asking = QWORDS.test(t) || t.split(/\s+/).length <= 4;
    if (/bed(room)?s?\b|kamr/.test(t) && l.beds && asking) out.push(l.title + " has " + l.beds + " bedrooms" + (l.baths ? " and " + l.baths + " bathrooms." : "."));
    else if (/bath|washroom/.test(t) && l.baths && asking) out.push("It has " + l.baths + " bathrooms.");
    if (asking && /\b(size|area|sq ?ft|marla|kanal|square)\b/.test(t)) out.push("The area is " + l.area + ".");
    if (asking && /where|location|address|kahan|located/.test(t) && !(/ parking /.test(t) && out.length)) out.push("It is in " + l.location + ".");
    return out.length ? out.join("\n") : null;
  }

  /* ---------- conversation ---------- */
  var QWORDS = /\?|^(does|do|is|are|what|how|where|which|can|any|kya|kitna|kitni|kahan)\b|\b(kya|kitna|kitni|kahan)\b/;
  var OPTOUT = /^\s*(stop|unsubscribe|opt[\s-]?out|band kar ?(o|do)|band kro|\u0628\u0646\u062f \u06a9\u0631\u0648)\s*[.!]*\s*$/i;
  var CITIES = [{ k: "islamabad", v: "Islamabad" }, { k: "rawalpindi", v: "Rawalpindi" }, { k: "lahore", v: "Lahore" }];

  function status(l) { return l.status || "Available"; }
  function isAvail(l) { return status(l) === "Available"; }
  function availableList() { return listings().filter(isAvail); }
  function propInfo(l) {
    return { id: l.id, title: l.title, location: l.location, price: l.price, period: l.period || null, type: l.type, rental: isRental(l), status: status(l) };
  }
  function pageUrl(l) { return "/properties/property.html?id=" + encodeURIComponent(l.id); }

  /* the structured search: every filter is optional; only Available units are returned */
  function searchListings(c) {
    var a = c.area ? String(c.area).toLowerCase() : "";
    return availableList().filter(function (l) {
      if (c.rent != null && c.rent !== isRental(l)) return false;
      if (c.type && l.type !== c.type) return false;
      if (c.budget && l.price > c.budget) return false;
      if (c.beds && l.beds !== c.beds) return false;
      if (a && l.location.toLowerCase().indexOf(a) < 0) return false;
      return true;
    }).sort(function (x, y) { return x.price - y.price; });
  }
  function searchFromText(t) {
    var type = /\b(commercial|offices?|shops?|showrooms?|retail)\b/.test(t) ? "commercial" : /\b(residential|ghar|houses?|homes?|apartments?|flats?|villas?|beds?|marla)\b/.test(t) ? "residential" : null, area = null;
    CITIES.forEach(function (c) { if (t.indexOf(c.k) > -1) area = c.v; });
    return { rent: /\b(rent|rental|kiraya|kiray)\b/.test(t), type: type, budget: parseBudget(t), area: area };
  }
  function parseAmount(t, rent) {
    var b = parseBudget(t);
    if (b) return b;
    var n = t.replace(/,/g, "").match(/\b(\d{4,9})\b/);
    return n && rent ? parseInt(n[1], 10) : null;
  }
  function budgetLabel(c) { return c.budget ? money(c.budget) : "any budget"; }

  /* ---------- website navigation: Haya knows every page and can take the visitor there ---------- */
  var SITE = [
    { id: "pasban45", url: "pasban-fourth-fifth-floor-plan.html", k: /^(?!.*(business square|\bbsq\b))(?=.*(\b4th\b|\b5th\b|\bfourth\b|\bfifth\b))(?=.*(pasban|floor ?plan|\b3 ?d\b|walk ?through))/, en: "Pasban 4th and 5th floor 3D plan", ur: "\u067e\u0627\u0633\u0628\u0627\u0646 \u0686\u0648\u062a\u06be\u06cc \u0627\u0648\u0631 \u067e\u0627\u0646\u0686\u0648\u06cc\u06ba \u0645\u0646\u0632\u0644 \u06a9\u0627 \u067e\u0644\u0627\u0646", d: "Tap any office to see its size and reserve it online." },
    { id: "pasbanlg", url: "pasban-lower-ground-floor-plan.html", k: /pasban.*(floor ?plan|\b3 ?d\b|plan|walk ?through)|(floor ?plan|\b3 ?d\b|plan).*pasban|lower ?ground|\blg\b.*plan/, en: "Pasban lower ground floor 3D plan", ur: "\u067e\u0627\u0633\u0628\u0627\u0646 \u0644\u0648\u0626\u0631 \u06af\u0631\u0627\u0624\u0646\u0688 \u0641\u0644\u0648\u0631 \u067e\u0644\u0627\u0646", d: "Tap any mobile shop to see its size, price and payment plan." },
    { id: "floor", url: "business-square-floor-plan.html", k: /floor ?plan|\b3 ?d\b|walk ?through|unit map/, en: "Business Square 3D floor plan", ur: "بزنس اسکوئر کا 3D فلور پلان", d: "Tap any unit to see its size, price and payment plan." },
    { id: "pasban", url: "pasban-business-centre.html", k: /pasban/, en: "Pasban Business Centre", ur: "پاسبان بزنس سینٹر", d: "Our commercial tower on 6th Road, Rawalpindi." },
    { id: "bsq", url: "business-square.html", k: /business square|\bbsq\b/, en: "Business Square", ur: "بزنس اسکوئر", d: "Units from 234 sq ft with an 18-month instalment plan." },
    { id: "listings", url: "listings.html", k: /\blistings?\b|all properties|browse (all |the )?propert|search page/, en: "All Listings", ur: "تمام لسٹنگز", d: "Browse and filter every available property." },
    { id: "properties", url: "properties.html", k: /properties page|our projects|\bprojects?\b/, en: "Properties", ur: "پراپرٹیز", d: "Our projects and properties in one place." },
    { id: "sell", url: "sell.html", hash: "#sellForm", k: /\bsell(er|ers|ing)?\b|list my|valuation|worth/, en: "Sell Your Property", ur: "اپنی پراپرٹی بیچیں", d: "Get a fair price estimate and list your property with us." },
    { id: "how", url: "how-it-works.html", k: /how it works|how does (it|this) work|our process|\bsteps\b/, en: "How It Works", ur: "یہ کیسے کام کرتا ہے", d: "The steps from first call to final keys." },
    { id: "faq", url: "faq.html", k: /\bfaqs?\b|frequently|common questions/, en: "FAQs", ur: "اکثر پوچھے گئے سوالات", d: "Answers to the questions people ask most." },
    { id: "about", url: "about.html", k: /\babout( us)?\b|our team|arshad|who (are|is) (you|homy)|\bfounder\b|\bcompany\b/, en: "About Us", ur: "ہمارے بارے میں", d: "Who we are and the person behind Homy." },
    { id: "contact", url: "contact.html", k: /contact (us|page)|\baddress\b|office (address|location|hours|timings?)|directions to (you|your|the office)|where are you|opening hours/, en: "Contact Us", ur: "رابطہ کریں", d: "Call, WhatsApp, email or visit our Islamabad office." },
    { id: "privacy", url: "privacy-policy.html", k: /privacy/, en: "Privacy Policy", ur: "پرائیویسی پالیسی", d: "How we handle your information." },
    { id: "terms", url: "terms-of-service.html", k: /\bterms\b/, en: "Terms of Service", ur: "سروس کی شرائط", d: "The terms for using this website." },
    { id: "home", url: "index.html", k: /\bhome ?page\b|main page|go (back )?home|back (to )?home|start page/, en: "Home", ur: "ہوم", d: "Back to the start." }
  ];
  var SITE_UR = {"pasban45": "\u06a9\u0633\u06cc \u0628\u06be\u06cc \u062f\u0641\u062a\u0631 \u067e\u0631 \u0679\u06cc\u067e \u06a9\u0631 \u06a9\u06d2 \u0627\u0633 \u06a9\u0627 \u0633\u0627\u0626\u0632 \u062f\u06cc\u06a9\u06be\u06cc\u06ba \u0627\u0648\u0631 \u0622\u0646 \u0644\u0627\u0626\u0646 \u0631\u06cc\u0632\u0631\u0648 \u06a9\u0631\u06cc\u06ba\u06d4", "pasbanlg": "\u06a9\u0633\u06cc \u0628\u06be\u06cc \u0645\u0648\u0628\u0627\u0626\u0644 \u0634\u0627\u067e \u067e\u0631 \u0679\u06cc\u067e \u06a9\u0631 \u06a9\u06d2 \u0627\u0633 \u06a9\u0627 \u0633\u0627\u0626\u0632\u060c \u0642\u06cc\u0645\u062a \u0627\u0648\u0631 \u0627\u062f\u0627\u0626\u06cc\u06af\u06cc \u06a9\u0627 \u067e\u0644\u0627\u0646 \u062f\u06cc\u06a9\u06be\u06cc\u06ba\u06d4", "floor": "\u06a9\u0633\u06cc \u0628\u06be\u06cc \u06cc\u0648\u0646\u0679 \u067e\u0631 \u0679\u06cc\u067e \u06a9\u0631 \u06a9\u06d2 \u0627\u0633 \u06a9\u0627 \u0633\u0627\u0626\u0632\u060c \u0642\u06cc\u0645\u062a \u0627\u0648\u0631 \u0627\u062f\u0627\u0626\u06cc\u06af\u06cc \u06a9\u0627 \u067e\u0644\u0627\u0646 \u062f\u06cc\u06a9\u06be\u06cc\u06ba\u06d4", "pasban": "6th Road\u060c \u0631\u0627\u0648\u0644\u067e\u0646\u0688\u06cc \u0645\u06cc\u06ba \u06c1\u0645\u0627\u0631\u0627 \u06a9\u0645\u0631\u0634\u0644 \u0679\u0627\u0648\u0631\u06d4", "bsq": "234 \u0645\u0631\u0628\u0639 \u0641\u0679 \u0633\u06d2 \u0634\u0631\u0648\u0639 \u06c1\u0648\u0646\u06d2 \u0648\u0627\u0644\u06d2 \u06cc\u0648\u0646\u0679\u060c 18 \u0645\u0627\u06c1 \u06a9\u06d2 \u0642\u0633\u0637\u0648\u06ba \u06a9\u06d2 \u067e\u0644\u0627\u0646 \u06a9\u06d2 \u0633\u0627\u062a\u06be\u06d4", "listings": "\u062a\u0645\u0627\u0645 \u062f\u0633\u062a\u06cc\u0627\u0628 \u067e\u0631\u0627\u067e\u0631\u0679\u06cc\u0632 \u062f\u06cc\u06a9\u06be\u06cc\u06ba \u0627\u0648\u0631 \u0641\u0644\u0679\u0631 \u06a9\u0631\u06cc\u06ba\u06d4", "properties": "\u06c1\u0645\u0627\u0631\u06d2 \u067e\u0631\u0627\u062c\u06cc\u06a9\u0679\u0633 \u0627\u0648\u0631 \u067e\u0631\u0627\u067e\u0631\u0679\u06cc\u0632 \u0627\u06cc\u06a9 \u06c1\u06cc \u062c\u06af\u06c1\u06d4", "sell": "\u0645\u0646\u0627\u0633\u0628 \u0642\u06cc\u0645\u062a \u06a9\u0627 \u0627\u0646\u062f\u0627\u0632\u06c1 \u0644\u06cc\u06ba \u0627\u0648\u0631 \u0627\u067e\u0646\u06cc \u067e\u0631\u0627\u067e\u0631\u0679\u06cc \u06c1\u0645\u0627\u0631\u06d2 \u0633\u0627\u062a\u06be \u0644\u0633\u0679 \u06a9\u0631\u06cc\u06ba\u06d4", "how": "\u067e\u06c1\u0644\u06cc \u06a9\u0627\u0644 \u0633\u06d2 \u0686\u0627\u0628\u06cc \u0645\u0644\u0646\u06d2 \u062a\u06a9 \u06a9\u06d2 \u0645\u0631\u0627\u062d\u0644\u06d4", "faq": "\u0633\u0628 \u0633\u06d2 \u0632\u06cc\u0627\u062f\u06c1 \u067e\u0648\u0686\u06be\u06d2 \u062c\u0627\u0646\u06d2 \u0648\u0627\u0644\u06d2 \u0633\u0648\u0627\u0644\u0627\u062a \u06a9\u06d2 \u062c\u0648\u0627\u0628\u06d4", "about": "\u06c1\u0645 \u06a9\u0648\u0646 \u06c1\u06cc\u06ba \u0627\u0648\u0631 \u06c1\u0648\u0645\u06cc \u06a9\u06d2 \u067e\u06cc\u0686\u06be\u06d2 \u06a9\u0648\u0646 \u06c1\u06d2\u06d4", "contact": "\u06a9\u0627\u0644\u060c \u0648\u0627\u0679\u0633 \u0627\u06cc\u067e \u06cc\u0627 \u0627\u06cc \u0645\u06cc\u0644 \u06a9\u0631\u06cc\u06ba\u060c \u06cc\u0627 \u06c1\u0645\u0627\u0631\u06d2 \u0627\u0633\u0644\u0627\u0645 \u0622\u0628\u0627\u062f \u0622\u0641\u0633 \u0622\u0626\u06cc\u06ba\u06d4", "privacy": "\u06c1\u0645 \u0622\u067e \u06a9\u06cc \u0645\u0639\u0644\u0648\u0645\u0627\u062a \u06a9\u06cc\u0633\u06d2 \u0627\u0633\u062a\u0639\u0645\u0627\u0644 \u06a9\u0631\u062a\u06d2 \u06c1\u06cc\u06ba\u06d4", "terms": "\u0627\u0633 \u0648\u06cc\u0628 \u0633\u0627\u0626\u0679 \u06a9\u06d2 \u0627\u0633\u062a\u0639\u0645\u0627\u0644 \u06a9\u06cc \u0634\u0631\u0627\u0626\u0637\u06d4", "home": "\u0634\u0631\u0648\u0639 \u06a9\u06d2 \u0635\u0641\u062d\u06d2 \u067e\u0631 \u0648\u0627\u067e\u0633\u06d4"};
  var NAV_VERB = /\b(go to|goto|open|take me|bring me|navigate|where('s| is| can i find| do i find)|how do i (get|find)|find (the|your)|link (to|for)|visit (the|your)|show me (the|your)|page|section|website|site)\b/;
  var NAV_GO = /^\s*(?:(?:hey|hi|hello)\s+\w+[\s,]+)?(?:please\s+)?open\b|\b(?:can|could|will|would) you (?:please )?open\b|\bplease open\b|\bopen\b.*\bpage\b|\bpage\b.*\b(?:open|kholo|khol do)\b|\b(?:take me|go to|goto|bring me|navigate)\b/;
  var NAV_BARE = /^(the |your |a )?(faqs?|about( us)?|privacy( policy)?|terms( of service)?|how it works|sell( your property)?|floor ?plan|3 ?d floor ?plan|pasban( business centre)?|business square|listings?|home)\??$/;
  function L(en, ur) { return state.lang === "ur" ? ur : en; }
  function curPage() { return (location.pathname.split("/").pop() || "index.html").toLowerCase(); }
  function navMatch(t) {
    t = t.replace(/[?!.,]+/g, " ").replace(/\s+/g, " ").trim();
    if (!NAV_VERB.test(t) && !NAV_BARE.test(t)) return null;
    for (var i = 0; i < SITE.length; i++) if (SITE[i].k.test(t)) return SITE[i].id === "floor" && !PROJECT.test(t) ? "ambiguous-plan" : SITE[i];
    if (/\b(centre|center|business)\b/.test(t) && !PROJECT.test(t)) return "ambiguous";
    return null;
  }
  function siteById(id) { return SITE.filter(function (x) { return x.id === id; })[0]; }
  function menuOnly() { chips([{ label: L("Main menu", "\u0645\u06cc\u0646 \u0645\u06cc\u0646\u0648"), go: menu }]); }
  /* run fn once Haya has shown her message AND finished saying it out loud (waits for the speech engine's "end" event; never longer than 20 s) */
  function afterSpeech(fn) {
    var t0 = Date.now();
    (function poll() {
      var talking = voice.uttering && Date.now() < voice.utterMax;
      if (!(running || Q.length || talking) || Date.now() - t0 > 20000) return setTimeout(fn, 400);
      setTimeout(poll, 120);
    })();
  }
  /* open a page; pages with a hash (the seller form) land on that section */
  function hashTarget(h) { return h && /^#[A-Za-z][\w-]*$/.test(h) ? document.querySelector(h) : null; }   /* only a plain #id is a page section */
  function goPage(p) {
    var hash = p.hash || "";
    if (curPage() === p.url) {
      var tgt = hashTarget(hash);
      if (tgt) {
        say(L("Taking you to the " + p.en + " form\u2026", "\u0622\u067e \u06a9\u0648 " + p.ur + " \u06a9\u06d2 \u0641\u0627\u0631\u0645 \u067e\u0631 \u0644\u06d2 \u062c\u0627 \u0631\u06c1\u06cc \u06c1\u0648\u06ba\u2026"));
        afterSpeech(function () { closeChat(); tgt.scrollIntoView({ behavior: "smooth", block: "start" }); });
        return;
      }
    }
    say(L("Taking you to " + p.en + "\u2026", "\u0622\u067e \u06a9\u0648 " + p.ur + " \u067e\u0631 \u0644\u06d2 \u062c\u0627 \u0631\u06c1\u06cc \u06c1\u0648\u06ba\u2026"));
    try { sessionStorage.setItem("hc_nav", JSON.stringify({ id: p.id, lang: state.lang })); } catch (e) {}
    afterSpeech(function () { location.href = (window.HOMY_NAV && HOMY_NAV.url ? HOMY_NAV.url(p.url) : p.url) + hash; });   /* she finishes her sentence first */
  }
  /* navigates straight away: no offer buttons */
  function navOffer(p) {
    state.step = "idle";
    if (curPage() === p.url && !hashTarget(p.hash)) {
      say(L("You are already on the " + p.en + " page. " + p.d, "\u0622\u067e \u067e\u06c1\u0644\u06d2 \u06c1\u06cc " + p.ur + " \u06a9\u06d2 \u0635\u0641\u062d\u06d2 \u067e\u0631 \u06c1\u06cc\u06ba\u06d4 " + (SITE_UR[p.id] || "")));
      return menuOnly();
    }
    goPage(p);
  }
  /* "open the floor plan" with no project named: Pasban and Business Square both have one, so ask */
  function navAskPlan() {
    state.step = "idle";
    say(L("Sure. Which floor plan would you like to see?", "\u062c\u06cc \u0636\u0631\u0648\u0631\u06d4 \u0622\u067e \u06a9\u0648\u0646 \u0633\u0627 \u0641\u0644\u0648\u0631 \u067e\u0644\u0627\u0646 \u062f\u06cc\u06a9\u06be\u0646\u0627 \u0686\u0627\u06c1\u062a\u06d2 \u06c1\u06cc\u06ba\u061f"));
    chips([
      { label: L("Pasban lower ground floor", "\u067e\u0627\u0633\u0628\u0627\u0646 \u0644\u0648\u0626\u0631 \u06af\u0631\u0627\u0624\u0646\u0688 \u0641\u0644\u0648\u0631"), go: function () { goPage(siteById("pasbanlg")); } },
      { label: L("Business Square", "\u0628\u0632\u0646\u0633 \u0627\u0633\u06a9\u0648\u0627\u0626\u0631"), go: function () { goPage(siteById("floor")); } },
      { label: L("Main menu", "\u0645\u06cc\u0646 \u0645\u06cc\u0646\u0648"), go: menu }
    ]);
  }
  /* "open the centre page": two projects could mean that, so ask */
  function navAsk() {
    state.step = "idle";
    say(L("I am happy to help you with that. Are you looking for the Pasban Business Centre or the Business Square project page?",
          "\u0645\u06cc\u06ba \u0622\u067e \u06a9\u06cc \u0645\u062f\u062f \u06a9\u0631 \u06a9\u06d2 \u062e\u0648\u0634 \u06c1\u0648\u06ba \u06af\u06cc\u06d4 \u0622\u067e \u067e\u0627\u0633\u0628\u0627\u0646 \u0628\u0632\u0646\u0633 \u0633\u06cc\u0646\u0679\u0631 \u06a9\u0627 \u0635\u0641\u062d\u06c1 \u0686\u0627\u06c1\u062a\u06d2 \u06c1\u06cc\u06ba \u06cc\u0627 \u0628\u0632\u0646\u0633 \u0627\u0633\u06a9\u0648\u0627\u0626\u0631 \u06a9\u0627\u061f"));
    chips([
      { label: L("Pasban Business Centre", "\u067e\u0627\u0633\u0628\u0627\u0646 \u0628\u0632\u0646\u0633 \u0633\u06cc\u0646\u0679\u0631"), go: function () { goPage(siteById("pasban")); } },
      { label: L("Business Square", "\u0628\u0632\u0646\u0633 \u0627\u0633\u06a9\u0648\u0627\u0626\u0631"), go: function () { goPage(siteById("bsq")); } },
      { label: L("Main menu", "\u0645\u06cc\u0646 \u0645\u06cc\u0646\u0648"), go: menu }
    ]);
  }
  function explore() {
    state.step = "idle";
    say(L("Here are the main parts of the website. Tap one and I will take you there, or just tell me what you are looking for.", "ویب سائٹ کے اہم حصے یہاں ہیں۔ کسی پر ٹیپ کریں، میں آپ کو وہاں لے جاؤں گی۔"));
    var ids = ["listings", "floor", "pasbanlg", "pasban", "bsq", "sell", "how", "faq", "about", "contact"];
    chips(SITE.filter(function (p) { return ids.indexOf(p.id) > -1 && p.url !== curPage(); }).map(function (p) {
      return { label: L(p.en, p.ur), go: function () { goPage(p); } };
    }).concat([{ label: L("Back to menu", "مینو پر واپس"), go: menu }]));
  }
  /* after a page change Haya reopens and says where the visitor now is */
  function resumeAfterNav() {
    var raw = null; try { raw = sessionStorage.getItem("hc_nav"); sessionStorage.removeItem("hc_nav"); } catch (e) {}
    if (!raw) return;
    var o; try { o = JSON.parse(raw); } catch (e) { return; }
    if (o.lang === "ur") { state.lang = "ur"; applyLang(); }
    var p = SITE.filter(function (x) { return x.id === o.id; })[0]; if (!p) return;
    state.greeted = true; openChat();
    say(L("You are now on the " + p.en + " page. Is there anything else I can help you find?", "آپ اب " + p.ur + " کے صفحے پر ہیں۔ کچھ اور تلاش کرنی ہے؟"));
    menu();
  }

  function menu() {
    state.step = "idle"; state.lead = {}; state.focus = null; state.search = null; state.installment = false; state.flow = null;
    chips([
      { label: "Book a visit", go: startBooking },
      { label: "Find a property", go: startSearch },
      { label: "Ask about a property", go: startAsk },
      { label: "Explore the website", go: explore },
      { label: "Talk to an agent", go: agent }
    ]);
  }
  function greet() {
    if (state.greeted) return; state.greeted = true;
    say(SCRIPT.welcome);
    say(SCRIPT.welcome2);
    menu();
  }
  function failMsg() {
    say(SCRIPT.sendFailed + "\nCall " + CONFIG.PHONE + " or WhatsApp us: " + CONFIG.WHATSAPP);
  }

  /* ---- sending to n8n: events viewing_booked, lead_captured, handoff, opt_out ---- */
  function deliver(event, lead) {
    if (!CONFIG.WEBHOOK) {
      try { console.info("[Haya] CONFIG.WEBHOOK is empty, nothing was sent:", event, lead); } catch (e) {}
      return Promise.resolve({ ok: false, offline: true });
    }
    return post({ event: event, lead: lead }).then(function (res) {
      return { ok: true, token: res && res.token ? String(res.token) : null };
    }, function () { return { ok: false }; });
  }
  function buildLead(kind) {
    var L = state.lead, S = state.search || {}, p = L.property || null;
    var interest = state.installment ? "Installment" : p ? (p.rental ? "Rent" : "Buy") : S.rent === true ? "Rent" : S.rent === false ? "Buy" : null;
    var lead = {
      name: L.name, phone: L.phone, email: null,
      budget: S.budget || null,
      area: S.area || (p ? p.location : null),
      property_type: S.type || (p ? p.type : null),
      property_id: p ? p.id : null,
      property: p,
      interest: interest,
      source: "Chatbot",
      consent: L.consent === true,
      consent_date: L.consent_date || null,
      consent_source: "chatbot",
      page: location.pathname,
      submitted_at: new Date().toISOString()
    };
    if (kind === "viewing_booked") { lead.viewing_date = L.date; lead.viewing_day = L.day; lead.viewing_slot = L.slot; }
    if (kind === "handoff") lead.context = { property: p, search: state.search || null, last_questions: state.history.slice(-3) };
    return lead;
  }

  /* ---- guided budget search ---- */
  function startSearch() {
    state.topic = null; state.search = {}; state.step = "intent";
    say("Let's find your property. Are you looking to buy or rent?");
    chips([{ label: "Buy", go: function () { setIntent(false); } }, { label: "Rent", go: function () { setIntent(true); } }]);
  }
  function setIntent(rent) {
    state.search.rent = rent; state.step = "type";
    say("What type of property?");
    chips([
      { label: "Residential", go: function () { setType("residential"); } },
      { label: "Commercial", go: function () { setType("commercial"); } },
      { label: "Any type", go: function () { setType(null); } }
    ]);
  }
  function setType(t) {
    state.search.type = t; state.step = "budget";
    var ranges = state.search.rent ? CONFIG.BUDGETS.rent : CONFIG.BUDGETS.buy;
    say("What is your budget? Pick a range or type an amount, for example \"2 crore\"" + (state.search.rent ? " or \"80000\"." : "."));
    chips(ranges.map(function (r) { return { label: r.label, go: function () { setBudget(r.max); } }; })
      .concat([{ label: "No limit", go: function () { setBudget(null); } }]));
  }
  function setBudget(b) {
    state.search.budget = b; state.step = "area";
    say("Any preferred area? This is optional.");
    chips(CITIES.map(function (c) { return { label: c.v, go: function () { setArea(c.v); } }; })
      .concat([{ label: "Any area", go: function () { setArea(null); } }]));
  }
  function setArea(a) { state.search.area = a; runSearch(); }
  function runSearch() {
    var S = state.search; state.step = "idle";
    var found = searchListings(S), what = (S.type || "") + (S.rent ? " rental" : " property");
    if (found.length) return showResults(found, "Here are available " + what.trim() + " options within " + budgetLabel(S) + (S.area ? " in " + S.area : "") + ":");
    var near = searchListings({ rent: S.rent, type: S.type, area: S.area }).slice(0, 2);
    if (!near.length && S.area) near = searchListings({ rent: S.rent, type: S.type }).slice(0, 2);
    say("Nothing available matches " + budgetLabel(S) + (S.area ? " in " + S.area : "") + " right now.");
    if (near.length) { say("The closest available options are:"); near.forEach(card); }
    say(SCRIPT.saveSearch);
    chips(near.map(function (l) { return { label: "Ask or book: " + l.title, go: function () { focusOn(l); } }; })
      .concat([{ label: "Save my search", go: function () { startCapture("lead_captured"); } }, { label: "Talk to an agent", go: agent }]));
  }
  function showResults(found, intro) {
    if (!found.length) {
      say(SCRIPT.noMatch);
      chips([{ label: "Save my search", go: function () { startCapture("lead_captured"); } }, { label: "Browse all listings", go: function () { location.href = "/properties/listings.html"; } }, { label: "Talk to an agent", go: agent }]);
      return;
    }
    say(intro || "Here is what I found:");
    var top = found.slice(0, 3);
    top.forEach(card);
    chips(top.map(function (l) { return { label: "Ask or book: " + l.title, go: function () { focusOn(l); } }; })
      .concat([{ label: "Save this search", go: function () { startCapture("lead_captured"); } }, { label: "See all listings", go: function () { location.href = "/properties/listings.html"; } }]));
  }

  /* ---- property questions ---- */
  function propertyChips(cb) {
    chips(availableList().slice(0, 6).map(function (l) {
      return { label: l.title + " \u2013 " + l.location.split(",")[0], go: function () { cb(l); } };
    }));
  }
  function startAsk() {
    state.step = "askprop";
    say("Which property would you like to ask about? Pick one or type its name or area.");
    propertyChips(focusOn);
  }
  function focusOn(l) {
    state.topic = null; state.focus = l; state.step = "idle";
    card(l);
    if (!isAvail(l)) say("This property is currently " + status(l) + ". You can still ask about it, but I can't book a visit for it.");
    else say("Ask me anything about it, for example \"Is it near a school?\" or \"What features does it have?\"");
    askChips(l);
  }
  function askChips(l) {
    chips([
      { label: "What features does it have?", go: function () { respondAbout(l, "what features"); } },
      { label: "What's nearby?", go: function () { respondAbout(l, "what is nearby"); } },
      { label: "Is the price fair?", go: function () { respondAbout(l, "is the price fair"); } },
      { label: "Book a visit", go: function () { startBooking(l); } },
      { label: "Other properties", go: menu }
    ]);
  }
  function respondAbout(l, t) {
    var a = answerAbout(l, t);
    if (!a) say("I don't have that detail for this property. " + SCRIPT.teamConfirm);
    else say(a);
    state.focus = l; state.step = "idle";
    askChips(l);
  }

  /* a Reserved or Sold unit cannot be booked: say so and offer similar Available ones */
  function unavailable(l) {
    var alt = availableList().filter(function (x) { return x.id !== l.id && isRental(x) === isRental(l) && x.type === l.type; })
      .sort(function (a, b) { return Math.abs(a.price - l.price) - Math.abs(b.price - l.price); }).slice(0, 2);
    state.step = "idle"; state.lead = {};
    say(l.title + " is currently " + status(l) + ", so I can't book a visit for it.");
    if (!alt.length) { say("Would you like to see other properties or talk to our team?"); return menu(); }
    say("These similar properties are available:");
    alt.forEach(card);
    chips(alt.map(function (x) { return { label: "Book: " + x.title, go: function () { startBooking(x); } }; }).concat([{ label: "Talk to an agent", go: agent }]));
  }

  /* ---- booking ---- */
  function startBooking(prefilled) {
    state.topic = null; state.lead = {}; state.flow = "viewing_booked";
    if (prefilled && prefilled.id) return pickProperty(prefilled);
    state.step = "property";
    say("Which property would you like to see? Pick one or type its name or area.");
    propertyChips(pickProperty);
  }
  function pickProperty(l) {
    if (!isAvail(l)) return unavailable(l);
    state.flow = "viewing_booked";
    state.lead = { property: propInfo(l) };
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
  function pickSlot(s) { state.lead.slot = s; askName(); }

  /* ---- name -> phone -> consent, shared by booking, saved searches and agent hand-off ---- */
  function startCapture(kind, opts) {
    var prop = (opts && opts.property) || state.focus;
    state.flow = kind;
    state.lead = { property: prop ? propInfo(prop) : (state.lead && state.lead.property) || null };
    askName();
  }
  function askName() {
    var k = state.known;
    if (k.name && k.phone) {
      state.lead.name = k.name; state.lead.phone = k.phone;
      if (k.consent !== undefined) { state.lead.consent = k.consent; state.lead.consent_date = k.consent_date; }
      return afterContact();
    }
    state.step = "name";
    say(state.flow === "viewing_booked" ? "Great. May I have your name?" : "May I have your name so our team can reach you?");
  }
  function askPhone() {
    state.step = "phone";
    say("Thanks, " + state.lead.name + ". What is your phone number? Our agent will use it to contact you.\n(e.g. 0300 1234567)");
  }
  function afterContact() {
    if (state.lead.consent === undefined) return askConsent();
    proceed();
  }
  function askConsent() {
    state.step = "consent";
    say(SCRIPT.consent, "", false, function (m) {
      m.appendChild(document.createElement("br"));
      var a = make("a", null, tr("Privacy Policy")); a.href = CONFIG.PRIVACY_URL; a.target = "_blank"; a.rel = "noopener";
      m.appendChild(a);
    });
    chips([{ label: SCRIPT.consentYes, go: function () { setConsent(true); } }, { label: SCRIPT.consentNo, go: function () { setConsent(false); } }]);
  }
  function setConsent(v) {
    var L = state.lead, k = state.known;
    L.consent = v; L.consent_date = new Date().toISOString();
    k.consent = v; k.consent_date = L.consent_date;
    say(v ? SCRIPT.consentThanks : SCRIPT.consentDeclined);
    proceed();
  }
  function proceed() { if (state.flow === "viewing_booked") confirm(); else finishCapture(); }
  function confirm() {
    state.step = "confirm";
    var L = state.lead;
    say("Please confirm your visit:\n\u2022 " + L.property.title + ", " + L.property.location + "\n\u2022 " + L.day + " (" + L.date + ") at " + L.slot + "\n\u2022 " + L.name + ", " + L.phone);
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
    var L = state.lead, lead = buildLead("viewing_booked");
    state.known.name = L.name; state.known.phone = L.phone;
    var w = wait();
    deliver("viewing_booked", lead).then(function (r) {
      w.done(); state.busy = false;
      if (!r.ok) {
        failMsg();
      } else if (r.token) {
        /* a token is shown only when the POS issued one */
        say("Your visit is booked. Your reference is:", "ok", true, function (m) {
          m.appendChild(make("span", "tok", r.token));
          m.appendChild(document.createTextNode(L.property.title + "\n" + tr(L.day + " at " + L.slot + "\nWe will call " + L.phone + " to confirm.")));
        });
      } else {
        say("Request received. We will confirm your visit shortly.\n" + L.property.title + "\n" + L.day + " at " + L.slot + "\nWe will call " + L.phone + ".", "ok", true);
      }
      if (r.ok) { try { window.dispatchEvent(new CustomEvent("homy:viewing-booked", { detail: { token: r.token, lead: lead } })); } catch (e) {} }
      state.step = "idle"; state.lead = {}; state.flow = null;
      chips([{ label: "Find another property", go: startSearch }, { label: "I'm done", go: function () { say("Thank you! See you soon."); } }]);
    });
  }

  /* saved search / agent hand-off: lead_captured and handoff events */
  function finishCapture() {
    if (state.busy) return; state.busy = true;
    var kind = state.flow, L = state.lead, lead = buildLead(kind);
    state.known.name = L.name; state.known.phone = L.phone;
    var w = wait();
    deliver(kind, lead).then(function (r) {
      w.done(); state.busy = false;
      if (!r.ok) failMsg();
      else if (kind === "handoff") { say(SCRIPT.handoffDone.replace("{name}", L.name)); say("Need us sooner? Call " + CONFIG.PHONE + " or WhatsApp: " + CONFIG.WHATSAPP); }
      else say(SCRIPT.leadDone.replace("{name}", L.name));
      try { window.dispatchEvent(new CustomEvent("homy:lead-captured", { detail: { event: kind, lead: lead } })); } catch (e) {}
      state.step = "idle";
      menu();
    });
  }
  function agent() {
    say(SCRIPT.hours + "\n" + SCRIPT.agentAsk);
    chips([
      { label: "Have an agent contact me", go: function () { startCapture("handoff"); } },
      { label: "Call or WhatsApp", go: function () { say("Call " + CONFIG.PHONE + " or chat on WhatsApp: " + CONFIG.WHATSAPP); menu(); } }
    ]);
  }

  /* STOP / unsubscribe: tells the CRM to put this person on the do-not-contact list */
  function optOut() {
    clearChips();
    state.flow = null; state.lead = {};
    if (state.known.phone) return sendOptOut(state.known.phone);
    state.step = "optphone";
    say("I'm sorry to see you go. Please type the phone number you gave us so I can stop all messages to it.");
  }
  function sendOptOut(phone) {
    if (state.busy) return; state.busy = true;
    var now = new Date().toISOString();
    var lead = { phone: phone, name: state.known.name || null, source: "Chatbot", consent: false, consent_date: now, consent_source: "chatbot", reason: "STOP", page: location.pathname, submitted_at: now };
    var w = wait();
    deliver("opt_out", lead).then(function (r) {
      w.done(); state.busy = false;
      state.known.consent = false; state.known.consent_date = now;
      if (r.ok) say(SCRIPT.optOutDone);
      else say("I could not record that just now. Please WhatsApp us the word STOP at " + CONFIG.WHATSAPP + " and we will stop all messages.");
      state.step = "idle"; menu();
    });
  }

  /* ---------- AI layer ----------
     Rules run first (STOP, booking steps, navigation, listing search). Only text they cannot place comes here.
     The AI answers from the data we send and may only ASK the widget to do one of a few safe things (search, open a
     property, start booking, hand off, navigate). It never writes to the CRM: booking, consent and lead capture
     stay in the rule-based flows above. Phone numbers are stripped from anything sent. */
  var AI_ACTIONS = ["none", "search", "book", "ask_property", "agent", "navigate", "open_plan", "open_unit"];
  function scrub(x) { return String(x == null ? "" : x).replace(/\+?\d[\d\s\-().]{7,}\d/g, "[number]").slice(0, 500); }
  function aiListings() {
    return listings().slice(0, 40).map(function (l) {
      return { id: l.id, title: l.title, location: l.location, price: l.price, period: l.period || null, type: l.type, rental: isRental(l), status: status(l),
        beds: l.beds || null, baths: l.baths || null, area: l.area || null, floor: l.floor || null, parking: l.parking || null,
        features: (l.features || []).slice(0, 10), nearby: l.nearby || null };
    });
  }
  /* Shop knowledge. Haya reads the SAME data files as the 3D plans (assets/js/pasban-units.js and business-square-units.js),
     loaded on the first AI question. The workflow turns them into her answers, so shop facts are never typed into n8n. */
  var unitLoad = null;
  function loadScript(src) {
    return new Promise(function (resolve) {
      var s = document.createElement("script"); s.src = src; s.async = true;
      s.onload = s.onerror = function () { resolve(); };
      document.head.appendChild(s);
    });
  }
  function loadUnitData() {
    if (!unitLoad) unitLoad = Promise.all([
      window.PASBAN_UNITS ? 0 : loadScript("/assets/js/pasban-units.js"),
      window.BS_FLOORS ? 0 : loadScript("/assets/js/business-square-units.js")
    ]).then(function () { if (!window.PASBAN_UNITS || !window.BS_FLOORS) unitLoad = null; });   /* a failed load is tried again next time */
    return unitLoad;
  }
  function aiShops() {
    var P = window.PASBAN_UNITS, out = {};
    if (P) out.pasban = { ratePerSqFt: P.ratePerSqFt, cornerMarkup: P.cornerMarkup, bookingShare: P.bookingShare, possessionShare: P.possessionShare, instalments: P.instalments, baseStatus: P.baseStatus, units: P.units };
    if (window.BS_FLOORS) out.bsq = { floors: window.BS_FLOORS, reserved: window.BS_RESERVED || [] };
    return out;
  }
  function postAI(payload) {
    var ctl = ("AbortController" in window) ? new AbortController() : null;
    var to = setTimeout(function () { ctl && ctl.abort(); }, 45000);
    return fetch(CONFIG.AI_WEBHOOK, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload), signal: ctl ? ctl.signal : undefined
    }).then(function (r) { clearTimeout(to); if (!r.ok) throw new Error("http " + r.status); return r.json(); });
  }
  function askAI(text, project) {
    state.aiCount++;
    var w = wait();
    loadUnitData().then(function () {
      return postAI({
        text: scrub(text), lang: state.lang, page: location.pathname, step: state.step,
        focus_id: state.focus ? state.focus.id : null,
        focus_unit: state.focusUnit || null,
        voice: !!voice.speak,   /* the visitor is using voice: the reply may include a spoken version */
        history: state.history.slice(-4).map(scrub),
        installment: !!state.installment,
        listings: aiListings(),
        shops: aiShops()
      });
    }).then(function (res) { w.done(); applyAI(res, project); },
            function () { w.done(); say("Sorry, I could not process that just now."); agent(); });
  }
  var PLAN_PAGE = { "pasban-lg": "pasbanlg", "bsq": "floor" };
  /* the chat is about one Pasban shop (for example LG-17): offer to open it in 3D (rotate, top view) or to see similar shops */
  function validUnit(id) { var P = window.PASBAN_UNITS; return !!(/^LG-\d\d$/.test(String(id)) && P && P.units && P.units[id]); }
  function offerUnit(id) {
    var uid = validUnit(id) ? String(id) : null;
    state.step = "idle";
    if (!uid) return menuOnly();
    state.focusUnit = uid;
    chips([
      { label: L("Open " + uid + " in 3D", uid + " 3D \u0645\u06cc\u06ba \u06a9\u06be\u0648\u0644\u06cc\u06ba"), go: function () { openUnit(uid); } },
      { label: L("Similar available shops", "\u0645\u0644\u062a\u06cc \u062c\u0644\u062a\u06cc \u062f\u0633\u062a\u06cc\u0627\u0628 \u062f\u06a9\u0627\u0646\u06cc\u06ba"), go: function () { askAI("Show me available shops similar to " + uid, true); } },
      { label: L("Main menu", "\u0645\u06cc\u0646 \u0645\u06cc\u0646\u0648"), go: menu }
    ]);
  }
  /* the plan page opens straight on this shop in 3D: pasban-lower-ground-floor-plan.html#shop=LG-17&v=iso */
  function openUnit(uid) {
    var base = siteById("pasbanlg"), p = {}, k;
    for (k in base) p[k] = base[k];
    p.hash = "#shop=" + uid + "&v=iso";
    p.en = "shop " + uid + " in 3D";
    p.ur = uid + " \u062f\u06a9\u0627\u0646 \u06a9\u06d2 3D \u0645\u0646\u0638\u0631";
    state.step = "idle";
    goPage(p);
  }
  function aiListing(id) { return id ? listings().filter(function (x) { return x.id === String(id); })[0] || null : null; }
  function applyAI(res, project) {
    res = res && typeof res === "object" ? res : {};
    var reply = typeof res.reply === "string" ? res.reply.trim().slice(0, 700) : "";
    var act = AI_ACTIONS.indexOf(res.action) > -1 ? res.action : "none";
    var s = res.slots && typeof res.slots === "object" ? res.slots : {};
    var l = aiListing(s.property_id);
    /* navigate: navOffer() already says its own line, so skip the AI sentence to avoid a double reply */
    var planTarget = act === "open_plan" ? siteById(PLAN_PAGE[s.plan]) : null;
    var unitNow = act === "open_unit" && s.open_now === true && validUnit(s.unit_id);   /* "open LG-17": no offer, straight there */
    var navTarget = (act === "navigate" ? SITE.filter(function (x) { return x.id === s.page; })[0] : null) || planTarget || (unitNow ? true : null);
    var speech = typeof res.speech === "string" && hasUrdu(res.speech) ? res.speech.trim().slice(0, 500) : "";
    if (reply && !navTarget) say(reply, "", true, null, true, speech);
    /* projects have no listing to search, open or book here: visits are arranged by the team */
    if (project && !l && (act === "search" || act === "book" || act === "ask_property")) act = "agent";
    switch (act) {
      case "search":
        var b = +s.budget, bd = +s.beds;
        state.search = {
          rent: typeof s.rent === "boolean" ? s.rent : false,
          type: s.type === "commercial" || s.type === "residential" ? s.type : null,
          budget: isFinite(b) && b > 0 ? b : null,
          beds: isFinite(bd) && bd > 0 && bd < 12 ? bd : null,
          area: typeof s.area === "string" && s.area.trim() ? s.area.trim().slice(0, 40) : null
        };
        return runSearch();
      case "book": return l ? startBooking(l) : startBooking();
      case "ask_property": return l ? focusOn(l) : startAsk();
      case "agent": return agent();
      case "navigate":
        var pg = SITE.filter(function (x) { return x.id === s.page; })[0];
        return pg ? navOffer(pg) : menu();
      case "open_plan": return planTarget ? navOffer(planTarget) : menu();   /* "opening the floor plan": straight there */
      case "open_unit": return unitNow ? openUnit(String(s.unit_id)) : offerUnit(s.unit_id);   /* a specific shop: she offers, the visitor taps (or goes straight there if asked to open it) */
    }
    if (!reply) say(SCRIPT.notSure);
    menuOnly();
  }

  /* Pasban / Business Square are projects, not rows in HOMY_LISTINGS: the listing matcher must not answer for them */
  var PROJECT = /pa+sba+n|\bpbc\b|business (square|centre|center)|\bbsq\b|\u067e\u0627\u0633\u0628\u0627\u0646|\u0628\u0632\u0646\u0633\s*(\u0627?\u0633\u06a9\u0648[\u0627\u0626]*\u0631|\u0633\u06cc\u0646\u0679\u0631)/i;
  var WANTS_PAGE = /\b(page|website|open|take me|go ?to|show me|link|section)\b/;
  /* questions about Homy itself or how deals work */
  var GENERAL = /\b(homy|your (office|company|team|fees?|charges?)|service charges?|commission|fees?|documents?|paperwork|cnic|receipt|transfer|possession|install?ments?|payment plan|kist|kisht)\b/;
  var PLACE = /\b(islamabad|rawalpindi|lahore|bahria|dha|gulberg|blue area|main boulevard|enclave)\b/;
  var SEEKING = /\b(rent|rental|kiraya|kiray|buy|sale|purchase|show|find|looking|need|want|available|chahiye|dikhao)\b/;
  /* the visitor is looking through the listings (place, budget, size or "show me / for rent") */
  function newSearch(t) { return !!parseBudget(t) || PLACE.test(t) || SEEKING.test(t) || /\d\s*-?\s*(bed|marla|kanal)/.test(t); }
  /* enough to trust the listing matcher: a search, a property type, or a listing's own title */
  function aboutListings(t) {
    return newSearch(t) || /\b(apartments?|flats?|houses?|home|ghar|villas?|offices?|shops?|showrooms?|retail|commercial|residential|property|properties)\b/.test(t) ||
      listings().some(function (l) { return t.indexOf(l.title.toLowerCase()) > -1; });
  }
  function aiOn() { return !!CONFIG.AI_WEBHOOK && state.aiCount < CONFIG.AI_MAX_PER_SESSION; }
  function sendToAI(text, project) {
    state.step = "idle"; state.focus = null; state.lead = {}; state.flow = null;
    return askAI(state.raw != null ? state.raw : text, project);
  }

  function handle(text) {
    var t = text.toLowerCase();
    if (/install?ment|kist|kisht|payment plan/.test(t)) state.installment = true;
    if (/^((hi|hello|hey)\b|salam|assalam|aoa|slam)/.test(t) && t.length < 25 && state.step === "idle") { say("Assalam o Alaikum! How can I help you today?"); return menu(); }
    /* a named Pasban shop (LG-17) is a question about that shop: the AI answers it, not the page-navigation keyword rules */
    if (state.step === "idle" && aiOn() && /\blg[- ]?\d{1,2}\b/.test(t)) return sendToAI(text, true);
    if (state.step === "idle") { var go = NAV_GO.test(t) && !/^\s*(how|where)\b/.test(t), ask = (state.focus && !go && !/\b(page|website|site)\b/.test(t)) || (aiOn() && PROJECT.test(t) && /\b(where|located|location|map)\b/.test(t) && !WANTS_PAGE.test(t)); var nv = ask ? null : navMatch(t); if (nv === "ambiguous") return navAsk(); if (nv === "ambiguous-plan") return navAskPlan(); if (nv) return navOffer(nv); if (/\b(sitemap|site map|explore|menu|all pages|what can i see|what do you have)\b/.test(t) && /\b(website|site|pages|explore|sitemap|site map)\b/.test(t)) return explore(); }
    if (/\b(agent|human|call me|talk to|whatsapp|contact (me|us|you|an? agent|the team))\b/.test(t) && state.step !== "name" && state.step !== "phone") return agent();

    /* capture steps (name, phone, consent, confirm) and day/time are never interrupted */
    if (/^(idle|property|askprop|intent|type|budget|area)$/.test(state.step)) {
      var named = PROJECT.test(t) || PROJECT.test(state.raw || "");
      var followUp = state.topic && state.step === "idle" && !newSearch(t);
      if (named || followUp) {
        state.topic = "project";
        if (aiOn()) return sendToAI(text, true);
        var pid = /pa+sba+n|\u067e\u0627\u0633\u0628\u0627\u0646/i.test(t + " " + (state.raw || "")) ? "pasban" : "bsq";
        return navOffer(SITE.filter(function (x) { return x.id === pid; })[0]);
      }
      state.topic = null;
    }

    switch (state.step) {
      case "property":
      case "askprop":
        var f = matchListings(t, false, true), pick = state.step === "askprop" ? focusOn : pickProperty;
        if (f.length === 1) return pick(f[0]);
        if (f.length) { say("Which one do you mean?"); chips(f.slice(0, 3).map(function (l) { return { label: l.title + " \u2013 " + l.location.split(",")[0], go: function () { pick(l); } }; })); return; }
        say("I could not match that. Please pick from the options or tell me the area (e.g. Bahria Town, DHA, Blue Area)."); return;
      case "intent":
        if (/rent|kiraya|kiray/.test(t)) return setIntent(true);
        if (/buy|sale|purchase|kharid|khareed/.test(t)) return setIntent(false);
        say("Please choose Buy or Rent."); return;
      case "type":
        if (/commercial|office|shop|showroom|retail/.test(t)) return setType("commercial");
        if (/resid|ghar|house|home|apartment|flat|villa/.test(t)) return setType("residential");
        if (/any|both|koi|all/.test(t)) return setType(null);
        say("Please choose Residential, Commercial or Any type."); return;
      case "budget":
        if (/\b(any|no limit|unlimited|koi|nahi|nahin)\b/.test(t)) return setBudget(null);
        var bd = parseAmount(t, state.search && state.search.rent);
        if (bd) return setBudget(bd);
        say("Please pick a range, or type an amount like \"2 crore\" or \"50 lakh\"."); return;
      case "area":
        if (/\b(any|anywhere|koi|no)\b/.test(t)) return setArea(null);
        var ar = null;
        CITIES.forEach(function (c) { if (t.indexOf(c.k) > -1) ar = c.v; });
        return setArea(ar || text.trim().replace(/\s+/g, " ").slice(0, 40));
      case "day":
        var d = parseDay(t);
        if (d === "closed") { say("We are closed on Friday. Please choose another day, Saturday to Thursday."); return; }
        if (d) return pickDay(d);
        say("Please choose a day from the options, or type a day like \"Saturday\"."); return;
      case "time":
        var s = parseSlot(t);
        if (s) return pickSlot(s);
        say("Our visit slots are " + CONFIG.SLOTS.join(", ") + ". Which works?"); return;
      case "name":
        var nm = cleanName(state.raw != null ? state.raw : text);
        if (!validName(nm)) { say("Please type your name."); return; }
        state.lead.name = nm; return askPhone();
      case "phone":
        var p = normPhone(text), rawIn = state.raw != null ? state.raw : text;
        if (!p && !/\d/.test(rawIn) && !/^(yes|no|ok|okay|cancel|back|stop|hi|hello)$/i.test(rawIn.trim())) {
          var fixed = cleanName(rawIn);
          if (validName(fixed)) { state.lead.name = fixed; say("Got it, I have changed your name to " + fixed + ". What is your phone number?\n(e.g. 0300 1234567)"); return; }
        }
        if (!p) { say("That doesn't look like a Pakistani mobile number. Please enter it like 0300 1234567 or +92 300 1234567."); return; }
        state.lead.phone = p; state.known.name = state.lead.name; state.known.phone = p;
        return afterContact();
      case "optphone":
        var op = normPhone(text);
        if (!op) { say("That doesn't look like a Pakistani mobile number. Please enter it like 0300 1234567."); return; }
        return sendOptOut(op);
      case "consent":
        if (/^(yes|y|ok|okay|agree|i agree|haan|han|ji|theek)\b/.test(t)) return setConsent(true);
        if (/^(no|nope|nahi|nahin|n)\b/.test(t)) return setConsent(false);
        say("Please tap \"" + SCRIPT.consentYes + "\" or \"" + SCRIPT.consentNo + "\" (or type yes or no). Choosing No still lets us handle your request."); return;
      case "confirm":
        if (/^(yes|y|ok|okay|confirm|haan|han|ji|theek)/.test(t)) return submit();
        if (/^(no|cancel|nahi|nahin)/.test(t)) { say("No problem, nothing was booked."); return menu(); }
        say("Tap \"Confirm booking\" or type yes to confirm."); return;
    }

    /* idle */
    var wantsView = /\b(view|viewing|visit|see|book|appointment|dekh|dekhna|dikhao|dikhana|mulaqat)\b/.test(t);
    if (state.focus && newSearch(t) && /\b(show|find|looking|any|other|another|do you have|chahiye|dikhao)\b/.test(t)) state.focus = null;
    if (state.focus) {
      if (wantsView) return startBooking(state.focus);
      var a = answerAbout(state.focus, t);
      if (a) { say(a); return askChips(state.focus); }
    }
    var found = matchListings(t), every = matchListings(t, false, true);
    if (!wantsView && aiOn() && (GENERAL.test(t) || (QWORDS.test(t) && !aboutListings(t)))) return sendToAI(text, false);
    if (every.length && !isAvail(every[0]) && (!found.length || every[0].id !== found[0].id) && !wantsView) return unavailable(every[0]);
    if (wantsView) {
      if (every.length === 1) return startBooking(every[0]);
      if (found.length > 1) return showResults(found.slice(0, 3), "Which one would you like to see?");
      return startBooking();
    }
    if (found.length === 1 && QWORDS.test(t)) {
      var a2 = answerAbout(found[0], t);
      if (a2) { state.focus = found[0]; card(found[0]); say(a2); return askChips(found[0]); }
    }
    if (found.length) { state.search = searchFromText(t); return showResults(found); }
    var gone = matchListings(t, true, true).filter(function (l) { return !isAvail(l); });
    if (gone.length) return unavailable(gone[0]);
    var over = parseBudget(t) ? matchListings(t, true) : [];
    if (over.length) {
      state.search = searchFromText(t);
      say("Nothing matches within " + money(parseBudget(t)) + ", but these are the closest options in that area:");
      var near = over.slice().sort(function (a, b) { return a.price - b.price; }).slice(0, 2);
      near.forEach(card);
      say(SCRIPT.saveSearch);
      return chips(near.map(function (l) { return { label: "Ask or book: " + l.title, go: function () { focusOn(l); } }; }).concat([{ label: "Save my search", go: function () { startCapture("lead_captured"); } }, { label: "Talk to an agent", go: agent }]));
    }

    /* nothing in the rules understood this: hand it to the AI layer (if configured), else the old n8n "message" event */
    if (CONFIG.AI_WEBHOOK && state.aiCount < CONFIG.AI_MAX_PER_SESSION) return askAI(state.raw != null ? state.raw : text);
    if (CONFIG.WEBHOOK && !CONFIG.AI_WEBHOOK) {
      var w = wait();
      post({ event: "message", text: text, context: { page: location.pathname, step: state.step, property: state.focus || null } }).then(function (res) {
        w.done(); say((res && res.reply) || SCRIPT.notSure, "", true); menu();
      }, function () { w.done(); say("Sorry, I could not reach our system just now.", "", true); agent(); });
      return;
    }
    if (CONFIG.AI_WEBHOOK) { say(SCRIPT.notSure); return agent(); }
    say(SCRIPT.fallback);
    menu();
  }

  function syncSend() { el.send.disabled = !el.input.value.trim(); if (!el.input.value.trim()) voice.fromMic = false; }

  function onSubmit(e) {
    e.preventDefault();
    var v = el.input.value.trim();
    if (!v || state.busy) return;
    el.input.value = ""; syncSend();
    clearChips(); me(v.slice(0, 500));
    if (state.lang !== "ur" && /[\u0600-\u06ff]/.test(v)) { state.lang = "ur"; applyLang(); }
    if (OPTOUT.test(v)) return optOut();
    if (/^(idle|property|askprop|search|intent|type|budget|area)$/.test(state.step)) { state.history.push(v.slice(0, 200)); if (state.history.length > 10) state.history.shift(); }
    state.raw = v.slice(0, 500);
    handle(normalizeUrdu(v.slice(0, 500)));
  }


  /* proactive hello several seconds after the page loads (once per browser session) */
  /* a session cookie: shared by every page and tab, cleared when the browser session ends */
  var NUDGE_KEY = "homy_chat_nudged", NUDGE_DELAY = 2500;   /* the bubble appears with its text already in it */
  function nudgeSeen() { return document.cookie.split("; ").indexOf(NUDGE_KEY + "=1") > -1; }
  function nudgeMark() { document.cookie = NUDGE_KEY + "=1; path=/; SameSite=Lax"; }
  function hideNudge() { if (el.nudge) el.nudge.hidden = true; if (el.btn) el.btn.classList.remove("hc-wave"); nudgeMark(); }
  function showNudge() {
    if (state.open || nudgeSeen() || !el.nudge) return;
    nudgeMark();
    var n = el.nudge; n.hidden = false; n.textContent = ""; el.btn.classList.add("hc-wave");
    var x = make("button", "hc-nx", "\u00d7"); x.type = "button"; x.setAttribute("aria-label", "Dismiss");
    x.addEventListener("click", function (e) { e.stopPropagation(); hideNudge(); });
    n.appendChild(x);
    n.appendChild(make("div", null, "Hi, I am Haya, Your Homy AI Assistant."));
    var ur = make("span", "ur", "\u06c1\u06cc\u0644\u0648\u060c \u0645\u06cc\u06ba \u062d\u06cc\u0627 \u06c1\u0648\u06ba\u060c \u0622\u067e \u06a9\u06cc \u06c1\u0648\u0645\u06cc \u0627\u06d2 \u0622\u0626\u06cc \u0627\u0633\u0633\u0679\u0646\u0679\u06d4");
    ur.setAttribute("dir", "rtl"); ur.setAttribute("lang", "ur"); n.appendChild(ur);
  }

  function openChat() {
    state.open = true; hideNudge(); el.box.hidden = false; el.btn.hidden = true;
    el.btn.setAttribute("aria-expanded", "true");
    ensureUrduFont(); greet(); setTimeout(function () { el.input.focus(); }, 50);
  }
  function closeChat() {
    state.open = false; stopVoice(); el.box.hidden = true; el.btn.hidden = false;
    el.btn.setAttribute("aria-expanded", "false"); el.btn.focus();
  }

  function mount() {
    if (document.getElementById("homyChat")) return;
    var st = make("style"); st.textContent = css; document.head.appendChild(st);

    var btn = make("button", "hc-launch");
    btn.type = "button"; btn.setAttribute("aria-label", "Chat with Haya"); btn.setAttribute("aria-expanded", "false");
    btn.innerHTML = MASCOT_VIDEO;

    var box = make("section", "hc"); box.id = "homyChat"; box.hidden = true;
    box.setAttribute("role", "dialog"); box.setAttribute("aria-label", "Haya chat");
    var head = make("div", "hc-head");
    var title = make("b", null, "Haya"), sub = make("small", null, "Your Homy AI Assistant"); title.appendChild(sub);
    var x = make("button", "hc-x", "\u00d7"); x.type = "button"; x.setAttribute("aria-label", "Close chat");
    var av = make("span", "hc-av"); av.setAttribute("aria-hidden", "true"); av.innerHTML = FACE;
    var lang = make("button", "hc-lang"); lang.type = "button"; lang.title = "\u0627\u0631\u062f\u0648 \u0645\u06cc\u06ba \u0628\u062f\u0644\u06cc\u06ba"; lang.setAttribute("aria-label", "Language: English. Tap for Urdu");
    var lgEn = make("span", "hc-lg on", "EN"), lgUr = make("span", "hc-lg", "\u0627\u0631\u062f\u0648"); lgUr.setAttribute("lang", "ur"); lang.appendChild(lgEn); lang.appendChild(lgUr);
    head.appendChild(av); head.appendChild(title); head.appendChild(lang); head.appendChild(x);
    var log = make("div", "hc-log"); log.setAttribute("role", "log"); log.setAttribute("aria-live", "polite");
    var form = make("form", "hc-form");
    var input = make("input", "hc-in"); input.type = "text"; input.placeholder = "Type your message\u2026"; input.setAttribute("aria-label", "Message"); input.autocomplete = "off"; input.maxLength = 500;
    var send = make("button", "hc-send"); send.type = "submit"; send.innerHTML = SEND_SVG; send.disabled = true; send.setAttribute("aria-label", "Send"); send.title = "Send";
    var mic = make("button", "hc-mic"); mic.type = "button"; mic.innerHTML = MIC_SVG; mic.setAttribute("aria-label", "Speak your message"); mic.setAttribute("aria-pressed", "false"); mic.title = "Speak your message";
    var composer = make("div", "hc-box"), tools = make("div", "hc-tools");
    if (SR) tools.appendChild(mic);
    tools.appendChild(send); composer.appendChild(input); composer.appendChild(tools); form.appendChild(composer);
    input.addEventListener("input", syncSend);
    composer.addEventListener("click", function (e) { if (e.target === composer || e.target === tools) input.focus(); });
    box.appendChild(head); box.appendChild(log); box.appendChild(form);
    var nudge = make("div", "hc-nudge"); nudge.hidden = true; nudge.setAttribute("role", "status");
    nudge.addEventListener("click", function () { openChat(); });
    document.body.appendChild(btn); document.body.appendChild(nudge); document.body.appendChild(box);

    el = { x: x, btn: btn, box: box, log: log, input: input, nudge: nudge, form: form, mic: mic, lang: lang, send: send, sub: sub, lgEn: lgEn, lgUr: lgUr };
    mic.addEventListener("click", function () { unlockAudio(); if (voice.listening) stopListening(); else startListening(); });
    lang.addEventListener("click", function () { setLang(state.lang === "en" ? "ur" : "en", true); });
    if (TTS && TTS.getVoices) TTS.getVoices();
    setTimeout(showNudge, NUDGE_DELAY);
    resumeAfterNav();
    btn.addEventListener("click", openChat);
    box.addEventListener("click", unlockAudio);
    x.addEventListener("click", closeChat);
    form.addEventListener("submit", function (e) { unlockAudio(); stopSpeaking(); voice.speak = voice.fromMic; voice.fromMic = false; onSubmit(e); });   /* spoken question -> spoken answer */
    box.addEventListener("keydown", function (e) { if (e.key === "Escape") closeChat(); });
    /* data-homy-book="<listing id>" opens the chat straight into booking; data-homy-ask="<id>" opens it in "ask about this property" mode */
    document.addEventListener("click", function (e) {
      var b = e.target.closest && e.target.closest("[data-homy-book],[data-homy-ask]");
      if (!b) return;
      e.preventDefault();
      var ask = b.hasAttribute("data-homy-ask"), id = b.getAttribute(ask ? "data-homy-ask" : "data-homy-book");
      var l = listings().filter(function (x) { return x.id === id; })[0];
      openChat(); clearChips();
      if (l && ask) { me(L("Tell me about " + l.title, "\u0645\u062c\u06be\u06d2 \u0627\u0633 \u06a9\u06d2 \u0628\u0627\u0631\u06d2 \u0645\u06cc\u06ba \u0628\u062a\u0627\u0626\u06cc\u06ba: " + l.title)); focusOn(l); }
      else if (l) { me(L("I want to see " + l.title, "\u0645\u062c\u06be\u06d2 \u06cc\u06c1 \u062f\u06cc\u06a9\u06be\u0646\u0627 \u06c1\u06d2: " + l.title)); startBooking(l); }
    });
  }

  /* the mascot's eyes drift around on their own and follow the cursor while it moves */
  (function lookAround() {
    if (window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    var MX = 24, MY = 12, idle = null, root = document.documentElement, lastMove = 0;
    function look(x, y) { root.style.setProperty("--hx", x.toFixed(1) + "px"); root.style.setProperty("--hy", y.toFixed(1) + "px"); }
    function wander() { look((Math.random() * 2 - 1) * MX, (Math.random() * 2 - 1) * MY); idle = setTimeout(wander, 1300 + Math.random() * 2000); }
    document.addEventListener("mousemove", function (e) {
      var now = Date.now(); if (now - lastMove < 60) return; lastMove = now;
      var ic = document.querySelector(".hc-launch:not([hidden]) .hc-ic, .hc:not([hidden]) .hc-av .hc-ic"); if (!ic) return;
      var r = ic.getBoundingClientRect(), dx = e.clientX - (r.left + r.width / 2), dy = e.clientY - (r.top + r.height / 2), d = Math.sqrt(dx * dx + dy * dy) || 1, k = Math.min(1, d / 200);
      clearTimeout(idle); look(dx / d * MX * k, dy / d * MY * k); idle = setTimeout(wander, 2500);
    }, { passive: true });
    wander();
  })();
  window.HomyChat = { open: function () { if (el.box) openChat(); }, _t: { answerAbout: answerAbout, normalizeUrdu: normalizeUrdu, parseBudget: parseBudget, normPhone: normPhone, parseDay: parseDay, parseSlot: parseSlot, matchListings: matchListings, money: money, searchListings: searchListings, buildLead: buildLead, state: state, CONFIG: CONFIG } };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", mount); else mount();
})();
(function(){var s=document.createElement("script");s.src="/assets/js/homy-chat-format.js";s.defer=true;document.head.appendChild(s);})();
