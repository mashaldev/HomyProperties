# Business Square - Interactive Floor Plan

Context: Homy Properties site (vanilla HTML/CSS/JS, Vercel). Do not touch unrelated pages. No frameworks.

## Files (already in the repo)
- assets/floorplans/floor-2.png, floor-3.png  - the plan images
- assets/floorplans/units.json               - every unit: size, gross area, status, hotspot box (% of image)
- assets/floorplans/ref-*.png                - STYLE REFERENCES only (not for display)

## Build
1. On the Business Square page, add a "Floor Plans" section with tabs: 2nd Floor / 3rd Floor.
2. Show the plan image with a transparent SVG/absolute-positioned overlay using the hotspot boxes from units.json.
3. Hover/tap/keyboard-focus a unit: highlight it and show a side panel (unit name, size, gross area, status, a photo placeholder, Enquire button -> existing WhatsApp/contact flow).
4. Sold units: greyed highlight, "Sold out" badge, no enquire button.
5. Mobile: panel goes below the plan; tap to select; pinch/zoom friendly.
6. Load units.json with fetch; keep the component reusable (floor + units in data, not in code).
7. Style: premium look like the two reference screenshots (dark navy + copper/gold accents, serif headings, thin lines, generous spacing). Use CSS variables.
8. Open the page, check hotspots line up with each unit, adjust the JSON numbers if not. List files created/changed.
