/* Pasban Business Centre, lower ground floor: the commercial facts for every mobile shop. ONE place to edit.
   Read by the interactive 3D plan (pasban-lower-ground-floor-plan.html) and by Haya (homy-chat.js),
   so a change here shows up in both and nothing needs to be edited in the Haya automation.
   Shop positions and shapes are NOT here: they stay in the plan page.
   Live status (available / reserved / sold) comes from the Homy POS through unit-status.js; baseStatus below is only
   used if the POS cannot be reached.
   a = area in sq ft, d = shop size (feet and inches), corner = corner / main-road shop (price plus cornerMarkup),
   name = optional signboard name (default "Mobile Shop"). */
window.PASBAN_UNITS = {
  project: "pasban",
  floor: "lower-ground",
  ratePerSqFt: 175000,          /* PKR per sq ft */
  cornerMarkup: 0.10,           /* corner / main-road shops cost 10 percent more */
  bookingShare: 0.30,           /* 30 percent on booking */
  instalments: 12,              /* 40 percent in 12 equal instalments */
  possessionShare: 0.30,        /* 30 percent on possession */
  baseStatus: {"LG-01": "reserved", "LG-02": "reserved", "LG-03": "reserved", "LG-04": "reserved"},
  units: {
    "LG-01": {a: 301.5, d: "12′-10″ × 19′-0″", corner: false},
    "LG-02": {a: 255.62, d: "11′-3″ × 18′-0″", corner: false},
    "LG-03": {a: 244, d: "11′-3″ × 17′-4″", corner: false},
    "LG-04": {a: 252.5, d: "11′-6″ × 16′-6″", corner: false},
    "LG-05": {a: 121.25, d: "9′-6″ × 10′-3″", corner: true},
    "LG-06": {a: 121.25, d: "9′-6″ × 10′-3″", corner: false},
    "LG-07": {a: 121.25, d: "9′-6″ × 10′-3″", corner: false},
    "LG-08": {a: 121.25, d: "9′-6″ × 10′-3″", corner: true},
    "LG-09": {a: 121.25, d: "9′-6″ × 10′-3″", corner: false},
    "LG-10": {a: 121.25, d: "9′-6″ × 10′-3″", corner: false},
    "LG-11": {a: 121.25, d: "9′-6″ × 10′-3″", corner: true},
    "LG-12": {a: 121.25, d: "9′-6″ × 10′-3″", corner: false},
    "LG-13": {a: 121.25, d: "9′-6″ × 10′-3″", corner: false},
    "LG-14": {a: 121.25, d: "9′-6″ × 10′-3″", corner: true},
    "LG-15": {a: 121.25, d: "9′-6″ × 10′-3″", corner: false},
    "LG-16": {a: 121.25, d: "9′-6″ × 10′-3″", corner: false},
    "LG-17": {a: 261.25, d: "Irregular shape", corner: false, name: "TUCK SHOP"},
    "LG-18": {a: 235, d: "19′-6″ × 9′-7½″", corner: false},
    "LG-19": {a: 235, d: "19′-6″ × 9′-7½″", corner: false},
    "LG-20": {a: 145, d: "17′-10½″ × 6′-6″", corner: false},
    "LG-21": {a: 202.5, d: "12′-0″ × 13′-6″", corner: false},
    "LG-22": {a: 202.5, d: "12′-0″ × 13′-6″", corner: false},
    "LG-23": {a: 104, d: "9′-0″ × 9′-3″", corner: true},
    "LG-24": {a: 104, d: "9′-0″ × 9′-3″", corner: false},
    "LG-25": {a: 104, d: "9′-0″ × 9′-3″", corner: false},
    "LG-26": {a: 104, d: "9′-0″ × 9′-3″", corner: true},
    "LG-27": {a: 104, d: "9′-0″ × 9′-3″", corner: false},
    "LG-28": {a: 104, d: "9′-0″ × 9′-3″", corner: false},
    "LG-29": {a: 104, d: "9′-0″ × 9′-3″", corner: true},
    "LG-30": {a: 104, d: "9′-0″ × 9′-3″", corner: false},
    "LG-31": {a: 104, d: "9′-0″ × 9′-3″", corner: false},
    "LG-32": {a: 104, d: "9′-0″ × 9′-3″", corner: true},
    "LG-33": {a: 104, d: "9′-0″ × 9′-3″", corner: false},
    "LG-34": {a: 104, d: "9′-0″ × 9′-3″", corner: false},
    "LG-35": {a: 104, d: "9′-0″ × 9′-3″", corner: true},
    "LG-36": {a: 104, d: "9′-0″ × 9′-3″", corner: false},
    "LG-37": {a: 104, d: "9′-0″ × 9′-3″", corner: false},
    "LG-38": {a: 104, d: "9′-0″ × 9′-3″", corner: true},
    "LG-39": {a: 104, d: "9′-0″ × 9′-3″", corner: false},
    "LG-40": {a: 104, d: "9′-0″ × 9′-3″", corner: false},
    "LG-41": {a: 142.5, d: "9′-0″ × 12′-7½″", corner: true},
    "LG-42": {a: 142.5, d: "9′-0″ × 12′-7½″", corner: false},
    "LG-43": {a: 142.5, d: "9′-0″ × 12′-7½″", corner: false}
  }
};
