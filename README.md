# Customs Clearance Auto Description Generator

A static GitHub Pages starter website for converting commercial invoice PDF details into an editable customs-description table and exporting it to Excel.

## Features
- Upload a text-based PDF invoice.
- Extract selectable PDF text in the browser using PDF.js.
- Basic, conservative item-line suggestions (not guaranteed invoice parsing).
- Enter manufacturer name/address when missing from the invoice.
- Edit/add/remove rows.
- Export `.xlsx` with these exact columns:
  1. Description of Items
  2. End Use
  3. Product Composition
  4. Manufacture Details
  5. Packing Type

## Publish on GitHub Pages
1. Create a GitHub repository, for example `customs-description-generator`.
2. Extract this ZIP on your computer.
3. Upload `index.html`, `style.css`, `script.js`, and `README.md` directly into the repository root.
4. Open **Settings → Pages**.
5. Under **Build and deployment**, choose **Deploy from a branch**.
6. Select branch `main` and folder `/(root)`, then Save.
7. Wait for GitHub Pages to publish the site.

Do not choose `/docs` unless you put all website files inside a folder named `docs`.

## Important limitations
- This is a front-end starter/demo. PDF text extraction works only when the PDF contains selectable text. Scanned/image-only PDFs need OCR.
- Invoice parsing uses simple heuristics and may miss, split, or misidentify item descriptions. Always review every field.
- It does not automatically infer technical composition, end use, manufacturer details, packaging, HS codes, country of origin, customs valuation, or regulatory requirements. Supply accurate details where the invoice does not state them.
- The website does not send invoice contents to a server. PDF processing happens in the browser.
- PDF.js and SheetJS are loaded from public CDNs, so an internet connection is required.
- For reliable AI-assisted extraction, OCR, saved templates, and repeatable manufacturer profiles, connect a secure backend. Never put private API keys in GitHub Pages JavaScript.

## Example row
| Description of Items | End Use | Product Composition | Manufacture Details | Packing Type |
|---|---|---|---|---|
| Tea Powder | Used for Drinking Tea | Tea Powder for personal use - made from tea leaves | Jivraj Tea Ltd - 501, 5th Floor, Union Heights, Maharana Pratap Rd, Vesu, Surat, Gujarat 395007 | All the materials are packed in a carton box with bubble wrap cover |
