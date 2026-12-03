/* Business Square: prices, sizes and sold units. ONE place to edit.
   Used by BOTH the payment table on business-square.html and the interactive floor plan.
   Each row is one flat, in order 1 to 9 (flat 201, 202 ... 209):
   [price in lac, size in sq ft, booking in lac, monthly instalment in PKR]
   Put 0 as the instalment to mark a flat as SOLD.
   To mark a flat as RESERVED, add its number to BS_RESERVED below (e.g. 307 = 3rd floor, flat 7). Remove it again when it is available. */
window.BS_WA = "923170701616";
/* n8n webhook for the Reserve button. When set, the request is sent here as JSON and WhatsApp is NOT opened. Leave empty to use WhatsApp. */
window.BS_WEBHOOK = "https://miral.app.n8n.cloud/webhook/ea14320a-e46d-4b2b-b6e3-bcf0b07d755c";
window.BS_RESERVED = [307];
window.BS_FLOORS = {
  2: { label: "2nd floor", units: [
    [38,275,6,80000],[38,275,6,80000],[30,234,4,75000],[30,234,4,75000],[30,241,4,75000],
    [30,241,4,75000],[38,290,6,0],[30,240,4,0],[38,290,6,0]
  ]},
  3: { label: "3rd floor", units: [
    [35,275,6,80000],[35,275,6,80000],[29,234,4,75000],[29,234,4,75000],[29,241,4,75000],
    [29,241,4,75000],[35,290,6,80000],[29,240,4,0],[35,290,6,80000]
  ]}
};
