# KINTSUGI — Cup Collection Showcase

An interactive showcase for handmade ceramics, glassware, and travel cups built around a three-click kintsugi ritual:

1. **Shattered (Resting):** Every cup floats as Voronoi polygon shards in a pseudo-3D field with depth parallax and gentle cursor gravity.
2. **Click 1 — Mend:** Shards fly together into the upright whole cup with glowing molten gold seams and sparks as the write-up flows out beside it.
3. **Click 2 — Release:** The gold seams brighten and lift off as swirling gold dust, leaving the cup clean and whole while its write-up stays open.
4. **Click 3 — Shatter:** The cup shatters back into shards and rejoins the field (pressing `Escape` or clicking empty space also returns it).

---

## How to Add a New Cup

Everything is driven by a single file: `data/cups.json`.

### Step 1: Prepare a Cut-Out Photo (Transparent PNG)

1. Take or choose a straight-on **upright** photo of your cup.
2. Remove the background so the cup sits on a transparent background (including any hole inside a mug handle):
   - **CLI (free & local):**
     ```bash
     pip install "rembg[cpu]" pillow
     rembg i -m isnet-general-use -a raw-cup.jpg assets/cups/my-cup.png
     ```
   - **Or online:** Use any background-removal tool (e.g. remove.bg, Adobe Express, or iOS/macOS "Copy Subject") and export as a **PNG with transparency**.
3. Ideally center the cup on a square canvas (around `800×800` px) with ~8% transparent padding around it, and save it in `assets/cups/`.

### Step 2: Add an Entry to `data/cups.json`

Open `data/cups.json` and append a new object to the JSON array (the shard constellation, category filters, and archive grid automatically scale as you add vessels):

```json
{
  "id": "my-new-cup",
  "number": "02",
  "name": "Kyoto Rain Teacup",
  "originalName": "",
  "maker": "Potter Name",
  "category": "Ceramics",
  "place": "Kyoto",
  "year": "2026",
  "priceNote": "",
  "image": "assets/cups/my-cup.png",
  "placeholder": false,
  "writeup": [
    "First paragraph of your story — where you found it, what caught your eye, or who gifted it.",
    "Second paragraph — add as many paragraphs as you like; each reveals smoothly when the cup mends."
  ],
  "markers": [
    {
      "label": "Glaze rim",
      "phrase": "what caught your eye",
      "x": 0.48,
      "y": 0.22,
      "note": "Short note linked to this spot on the cup"
    }
  ]
}
```

#### Field reference
- `category`: `"Ceramics"`, `"Glass"`, or `"Travel"` (used by the filter bar).
- `placeholder`: Set to `false` for real cups in your collection (`true` displays a `PLACEHOLDER` badge).
- `writeup`: Array of strings — each item becomes a paragraph.
- `markers` *(optional)*: Gold callout dots on the cup (`x` and `y` from `0.0` to `1.0`). If `phrase` appears in your `writeup`, hovering either highlights the connecting gold line.

### Step 3: Publish

Commit and push to `main` — GitHub Pages updates automatically in about a minute.
