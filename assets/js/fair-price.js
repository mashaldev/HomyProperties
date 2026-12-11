/* Homy price check: the "Good price / Fair price / Above average / Premium price" badge. No AI.

   How it works: a listing's price per sq ft (per month for rentals) is compared with a typical
   range for its area, type and purpose, taken from the RATES table below.

   !! The RATES below are DEMO values, not real market data. Replace them with real rates for your
   !! areas (for example from your agents' own deals), then set SAMPLE to false.
   While SAMPLE is true, the badge notes and the chatbot say "demo rates" so nobody mistakes
   them for real figures.

   Load after assets/js/listings-data.js. Pages call HomyFairPrice.line(listing), .pill(listing) and
   .answer(listing). Set ENABLED to false to switch the whole feature off. */
(function (root) {
  'use strict';

  var ENABLED = true;
  var SAMPLE = true;

  /* match = text found in the listing's location (lowercase). The first matching row wins, so put
     specific areas ("dha phase 2") before general ones ("dha").
     low / high = typical PKR per sq ft for sale, or PKR per sq ft per month for rent. */
  var RATES = [
    { match: "dha phase 2",    type: "residential", purpose: "sale", low: 24000, high: 30000, label: "DHA Phase 2" },
    { match: "dha phase 2",    type: "residential", purpose: "rent", low: 40,    high: 50,    label: "DHA Phase 2" },
    { match: "bahria enclave", type: "residential", purpose: "sale", low: 17000, high: 20000, label: "Bahria Enclave" },
    { match: "bahria town",    type: "residential", purpose: "sale", low: 16000, high: 19000, label: "Bahria Town" },
    { match: "bahria town",    type: "residential", purpose: "rent", low: 70,    high: 90,    label: "Bahria Town" },
    { match: "gulberg",        type: "residential", purpose: "sale", low: 28000, high: 36000, label: "Gulberg, Lahore" },
    { match: "blue area",      type: "commercial",  purpose: "sale", low: 20000, high: 26000, label: "Blue Area" },
    { match: "blue area",      type: "commercial",  purpose: "rent", low: 150,   high: 200,   label: "Blue Area" },
    { match: "gulberg",        type: "commercial",  purpose: "sale", low: 45000, high: 60000, label: "Gulberg, Lahore" },
    { match: "bahria town",    type: "commercial",  purpose: "sale", low: 18000, high: 24000, label: "Bahria Town" },
    { match: "dha phase 5",    type: "commercial",  purpose: "sale", low: 34000, high: 45000, label: "DHA Phase 5" }
  ];

  var TIERS = {
    good:  "Good price",
    fair:  "Fair price",
    above: "Above average",
    high:  "Premium price"
  };

  function sqft(a) {
    var m = String(a || "").replace(/,/g, "").match(/([\d.]+)\s*(kanal|marla|sq\s*ft)/i);
    if (!m) return null;
    var n = parseFloat(m[1]), u = m[2].toLowerCase().replace(/\s/g, "");
    return u === "kanal" ? n * 5445 : u === "marla" ? n * 272.25 : n;
  }
  function fmt(n) { return (n >= 100 ? Math.round(n) : Math.round(n * 10) / 10).toLocaleString("en-IN"); }
  function esc(t) { return String(t).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); }

  function evaluate(l) {
    if (!ENABLED || !l || !(l.price > 0)) return null;
    var s = sqft(l.area);
    if (!s) return null;
    var purpose = l.category === "rentals" ? "rent" : "sale", loc = String(l.location || "").toLowerCase(), row = null;
    for (var i = 0; i < RATES.length; i++) {
      var r = RATES[i];
      if (r.type === l.type && r.purpose === purpose && loc.indexOf(r.match) > -1) { row = r; break; }
    }
    if (!row) return null;
    var me = l.price / s, mid = (row.low + row.high) / 2, pct = Math.round((me - mid) / mid * 100);
    var key = me < row.low ? "good" : me <= row.high ? "fair" : me <= row.high * 1.2 ? "above" : "high";
    return { key: key, label: TIERS[key], perSqft: me, pct: pct, row: row, rent: purpose === "rent" };
  }

  function unit(ev) { return "per sq ft" + (ev.rent ? " per month" : ""); }

  function tip(ev) {
    return "Typical for " + ev.row.label + ": Rs " + fmt(ev.row.low) + " to " + fmt(ev.row.high) + " " + unit(ev) +
      ". A guide, not a valuation." + (SAMPLE ? " Demo rates." : "");
  }

  function note(ev) {
    var t = ev.key === "fair" ? "Within the typical range for " + ev.row.label
      : Math.abs(ev.pct) + "% " + (ev.pct < 0 ? "below" : "above") + " the typical rate for " + ev.row.label;
    return t + (SAMPLE ? " (demo)" : "");
  }

  /* Just the coloured pill */
  function pill(l) {
    var ev = evaluate(l);
    return ev ? '<span class="hfp-pill hfp-' + ev.key + '" title="' + esc(tip(ev)) + '">' + ev.label + "</span>" : "";
  }

  /* Pill plus a short plain-words note, for listing cards */
  function line(l) {
    var ev = evaluate(l);
    return ev ? '<div class="hfp">' + pill(l) + '<span class="hfp-note">' + esc(note(ev)) + "</span></div>" : "";
  }

  /* Chatbot reply to "Is this a fair price?" */
  function answer(l) {
    var ev = evaluate(l);
    if (!ev) return "I don't have a typical rate for this area yet, so I can't say how the price compares. Our team can tell you.";
    var where = ev.key === "fair" ? "within the typical range" : Math.abs(ev.pct) + "% " + (ev.pct < 0 ? "below" : "above") + " the typical rate";
    return "At about Rs " + fmt(ev.perSqft) + " " + unit(ev) + ", this is " + where + " for " + ev.row.label +
      " (typically Rs " + fmt(ev.row.low) + " to " + fmt(ev.row.high) + "), so I would rate it \u201c" + ev.label + "\u201d. " +
      "It is a guide, not a valuation." + (SAMPLE ? " These are demo rates for now." : "");
  }

  var css = ".hfp{display:flex;flex-wrap:wrap;align-items:center;gap:6px 10px;margin:12px 0 0}" +
    ".hfp-pill{display:inline-block;padding:4px 11px;border-radius:99px;font-size:12.5px;font-weight:600;line-height:1.4;white-space:nowrap}" +
    ".hfp-good{background:#DDF4F2;color:#0E6E66}.hfp-fair{background:#E3EEF9;color:#0A4F8F}" +
    ".hfp-above{background:#FFF1D6;color:#8A5A00}.hfp-high{background:#FBE3E0;color:#9A2D22}" +
    ".hfp-note{font-size:12.5px;color:#667892}";
  var st = document.createElement("style"); st.textContent = css; document.head.appendChild(st);

  root.HomyFairPrice = { evaluate: evaluate, pill: pill, line: line, answer: answer, rates: RATES };
})(window);
