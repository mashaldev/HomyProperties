/* =====================================================================
   EDIT YOUR LISTINGS HERE  (single source: used by the home page, listings.html, property.html and the chatbot)
   - type: "residential" or "commercial"
   - price: number in PKR (shown as Lakh / Crore automatically)
   - image: paste an image URL to replace the placeholder (leave "" for placeholder)
   - residential uses beds / baths / area ; commercial uses area / floor / parking
   - category: "rentals" tags a listing as a rental (it appears only under the Rentals tab, and the
     card gets data-category="rentals"). Add period:"month" to show "/ month" after the price.
   - local videos live in assets/videos/property/ (e.g. src:"/assets/videos/property/3769951.mp4")
   ===================================================================== */
var HOMY_LISTINGS = [
];

/* =====================================================================
   LIVE LISTINGS FROM THE HOMY POS
   Properties that are added in the POS with "Show this property on the website" ticked appear here
   automatically (read-only view public_listings). The hand-written list above stays as it is.
   The last answer is remembered, so the page paints at once and refreshes a moment later.
   ===================================================================== */
(function () {
  var URL_ = 'https://xssepqcdozkotbopqzxn.supabase.co/rest/v1/public_listings?select=*&order=updated_at.desc',
      KEY = 'sb_publishable_Wcl0vGc5xuzFX5lGRzhXDg_gctPF2jS', CK = 'homy:live-listings', live = [];
  var isVid = function (u) { return /\.(mp4|webm|mov|m4v)([?#]|$)/i.test(u) || /(?:youtu\.be\/|youtube(?:-nocookie)?\.com\/)/i.test(u); };
  function map(r) {
    var rentOnly = r.purpose === 'Rent', commercial = String(r.category || '').toLowerCase() === 'commercial';
    var photos = (r.photos || []).filter(Boolean), vids = (r.videos || []).map(function (v) { return v && v.url; }).filter(function (u) { return u && isVid(u); });
    var amen = (r.amenities || []).filter(Boolean), area = r.area ? (r.area + ' ' + (r.area_unit || '')).trim() : '';
    var l = {
      id: 'db-' + r.id, live: true, status: r.status || 'Available', type: commercial ? 'commercial' : 'residential',
      title: r.title || 'Property', location: r.location || r.address || '', price: Number(rentOnly ? (r.rent || r.price) : (r.price || r.rent)) || 0,
      area: area || '-', image: '', media: photos.concat(vids), description: r.description || '', features: amen
    };
    if (rentOnly) { l.category = 'rentals'; l.period = 'month'; }
    if (commercial) { l.floor = r.type || 'Commercial'; l.parking = amen.some(function (a) { return /park/i.test(a); }) ? 'Parking available' : 'On request'; }
    else { l.beds = r.bedrooms || '-'; l.baths = r.bathrooms || '-'; }
    return l;
  }
  function apply(rows) {
    var before = live.map(function (l) { return l.id; }).join('|') + JSON.stringify(live);
    var fresh = rows.map(map);
    for (var i = HOMY_LISTINGS.length - 1; i >= 0; i--) if (HOMY_LISTINGS[i].live) HOMY_LISTINGS.splice(i, 1);
    HOMY_LISTINGS.unshift.apply(HOMY_LISTINGS, fresh); live = fresh;
    return before !== (live.map(function (l) { return l.id; }).join('|') + JSON.stringify(live));
  }
  try { var c = JSON.parse(localStorage.getItem(CK) || '[]'); if (c.length) apply(c); } catch (e) {}
  window.HOMY_LIVE_PENDING = true;
  fetch(URL_, { headers: { apikey: KEY }, cache: 'no-store' }).then(function (r) { if (!r.ok) throw 0; return r.json(); }).then(function (rows) {
    try { localStorage.setItem(CK, JSON.stringify(rows)); } catch (e) {}
    var changed = apply(rows); window.HOMY_LIVE_PENDING = false;
    dispatchEvent(new CustomEvent('homy:listings', { detail: { changed: changed, count: rows.length } }));
  }).catch(function () { window.HOMY_LIVE_PENDING = false; dispatchEvent(new CustomEvent('homy:listings', { detail: { changed: false, count: 0 } })); });
})();
