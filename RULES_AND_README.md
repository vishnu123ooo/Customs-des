# Customs Description Generator — Advanced v5

## Files
- `index.html` — website page
- `app.js` — PDF extraction, product analysis, reference matching, editing and Excel export
- `style.css` — supplemental styles
- `reference.xlsx` — cleaned December 2026 customs reference workbook

## New product intelligence
- Detects gender from each item description: Men, Women/Girls, Boys, Unisex, or Kids when no gender is stated. The UI shows the detected classification under the item description.
- Detects Baby, Infant, Kid(s), Child(ren) wording and applies the confirmed rule: **Kids above 14 years old**. The normalized wording is reflected in the generated product description and the age classification is shown in the UI.
- Extracts invoice composition phrases such as `MADE UP OF`, `MADE OF`, `COMPOSITION`, `COMPOSED OF`, and `FABRIC:` from the individual invoice item row. Invoice composition takes priority over reference composition.
- If the invoice does not state composition, uses the matched reference workbook composition. If neither source has it, leaves it blank.
- Strips the composition phrase from the product-name matching text so material wording does not prevent a reference match.

## Preserved rules
- Extract product descriptions from the invoice description column, including wrapped rows and multiple pages.
- Reject totals and amount-in-words rather than treating them as products.
- Remove duplicate products after normalization and reference matching.
- Manufacturer priority: homemade declaration; invoice `MANUFACTURER NAME AND ADDRESS`; reference manufacturer details; configured DMart fallback.
- Homemade declaration: `Self-made by the shipper @ his / her residence in INDIA .`
- Packing type: `All the materials are packed in a carton box with bubbled wrap cover`
- Final Excel exports exactly five columns, in the existing order: Description of Items, End Use, Product Composition, Manufacture Details, Packing Type. Internal gender/age tags are displayed on the page but are not added as extra Excel columns.
- Editable output and Blob-based Excel download are retained.

## Deploy
Upload/replace `index.html`, `app.js`, `style.css`, and `reference.xlsx` together in the GitHub Pages repository root. Commit, wait for Pages to deploy, then hard-refresh with Ctrl+Shift+R.

## Important
Gender and age detection are rule-based text detection. Verify each classification and all customs descriptions/manufacturer details before submission. The age rule is applied exactly as confirmed by the user; it is not an independent legal age determination. Scanned PDFs without selectable text still require OCR.
