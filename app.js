
"use strict";

// ============================================
// CUSTOMS DESCRIPTION GENERATOR
// COMPLETE UPDATED VERSION
// ============================================

const $ = id => document.getElementById(id);

const REFERENCE_FILE = "./reference.xlsx";

const PACKING_TEXT =
  "All the materials are packed in a carton box with bubbled wrap cover";

const DEFAULT_MANUFACTURE_DETAILS =
  "DMart - Hyderguda, Sudheer Tapani Towers, Hyderguda-Basheerbagh Rd, Old MLA Quarters, King Koti, Himayatnagar, Hyderguda, Hyderabad, Telangana 500029";

const SELF_MADE_DETAILS =
  "Self-made by the shipper @ his / her residence in INDIA .";

const PDF_WORKER =
  "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js";

let referenceRecords = [];
let customsRows = [];
let referenceLoadPromise = null;

// ============================================
// INITIALIZATION
// ============================================

function initialize() {
  $("extractBtn").addEventListener("click", processInvoice);
  $("downloadExcelBtn").addEventListener("click", downloadExcel);

  $("invoiceFile").addEventListener("change", () => {
    const file = $("invoiceFile").files[0];
    setStatus(file ? "Selected: " + file.name : "Please select a PDF.");
  });

  $("downloadExcelBtn").disabled = true;

  referenceLoadPromise = loadReferenceWorkbookFromGitHub();
}

function setStatus(message) {
  const status = $("fileStatus");
  if (status) status.textContent = message;
}

document.addEventListener("DOMContentLoaded", initialize);

// ============================================
// PROCESS INVOICE
// ============================================

async function processInvoice() {
  const file = $("invoiceFile").files[0];

  if (!file) {
    setStatus("Please select a PDF invoice first.");
    return;
  }

  if (!file.name.toLowerCase().endsWith(".pdf")) {
    setStatus("Please select a PDF file.");
    return;
  }

  if (!window.pdfjsLib) {
    setStatus("PDF reader failed to load. Check your internet connection.");
    return;
  }

  const button = $("extractBtn");
  button.disabled = true;
  button.textContent = "Processing...";

  try {
    if (referenceLoadPromise) await referenceLoadPromise;

    await extractInvoice(file);
  } catch (error) {
    console.error(error);
    setStatus("Error: " + error.message);
  } finally {
    button.disabled = false;
    button.textContent = "Generate Customs Description";
  }
}

// ============================================
// PDF EXTRACTION
// ============================================

async function extractInvoice(file) {
  pdfjsLib.GlobalWorkerOptions.workerSrc = PDF_WORKER;

  setStatus("Reading invoice PDF...");

  const buffer = await file.arrayBuffer();

  const pdf = await pdfjsLib.getDocument({
    data: new Uint8Array(buffer)
  }).promise;

  const allItems = [];

  for (let pageNo = 1; pageNo <= pdf.numPages; pageNo++) {
    setStatus("Reading page " + pageNo + " of " + pdf.numPages);

    const page = await pdf.getPage(pageNo);
    const content = await page.getTextContent();

    content.items.forEach(item => {
      if (item.str && item.str.trim()) {
        allItems.push({
          text: item.str.trim(),
          x: item.transform[4],
          y: item.transform[5],
          width: item.width || 0,
          height: item.height || 0,
          page: pageNo
        });
      }
    });
  }

  if (!allItems.length) {
    throw new Error("No selectable text found. Scanned PDFs need OCR.");
  }

  // First attempt: extract product and manufacturer columns.
  let results = extractRowsWithManufacturerColumn(allItems);

  // Fallback: extract product descriptions from invoice text.
  if (!results.length) {
    results = extractRowsByText(reconstructLines(allItems));
  }

  if (!results.length) {
    results = extractRowsByPosition(allItems);
  }

  results = removeDuplicateItems(results);

  if (!results.length) {
    throw new Error("Could not identify invoice product descriptions.");
  }

  generateDescriptions(results);

  const count = results.filter(item =>
    item.manufacturerDetails
  ).length;

  setStatus(
    "Completed. " + results.length +
    " unique products processed. " +
    count + " manufacturer details extracted from invoice."
  );
}

// ============================================
// NORMALIZE TEXT
// ============================================

function normalizeHeading(value) {
  return String(value || "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");
}

function normalizeProductText(value) {
  return String(value || "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\b(the|and|of|for|with|in|to|a|an)\b/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

// ============================================
// RECONSTRUCT PDF LINES
// ============================================

function groupPdfLines(items) {
  const groups = [];

  items.forEach(item => {
    let group = groups.find(g =>
      Math.abs(g.y - item.y) <= 3
    );

    if (!group) {
      group = { y: item.y, items: [] };
      groups.push(group);
    }

    group.items.push(item);
  });

  return groups
    .sort((a, b) => b.y - a.y)
    .map(group => ({
      y: group.y,
      items: group.items.sort((a, b) => a.x - b.x),
      text: group.items
        .sort((a, b) => a.x - b.x)
        .map(item => item.text)
        .join(" ")
        .replace(/\s+/g, " ")
        .trim()
    }));
}

function reconstructLines(items) {
  const pages = [...new Set(items.map(item => item.page))];
  const output = [];

  pages.forEach(pageNo => {
    groupPdfLines(
      items.filter(item => item.page === pageNo)
    ).forEach(group => {
      if (group.text) output.push(group.text);
    });
  });

  return output;
}

function combinePdfColumn(items) {
  return groupPdfLines(items)
    .map(group => group.text)
    .join(" ")
    .replace(/\s+/g, " ")
    .trim();
}

// ============================================
// MANUFACTURER HEADER DETECTION
// ============================================

function isManufacturerHeader(text) {
  const value = normalizeHeading(text);

  return (
    value.includes("manufacturernameandaddress") ||
    value.includes("manufacturernameaddress") ||
    value.includes("manufacturerdetailsandaddress") ||
    value.includes("manufacturerdetails") ||
    value.includes("manufactureraddress") ||
    value === "manufacturer"
  );
}

function isDescriptionHeader(text) {
  const value = normalizeHeading(text);

  return (
    value.includes("descriptionofgoods") ||
    value.includes("descriptionofitems") ||
    value === "description" ||
    value === "itemdescription"
  );
}

function isCountryHeader(text) {
  const value = normalizeHeading(text);

  return (
    value === "country" ||
    value.includes("countryoforigin") ||
    value.includes("origin")
  );
}

function isOtherColumnHeader(text) {
  const value = normalizeHeading(text);

  return (
    value.includes("quantity") ||
    value.includes("hsn") ||
    value.includes("hs code") ||
    value.includes("unitprice") ||
    value.includes("amount") ||
    value.includes("rate") ||
    value.includes("value")
  );
}

// ============================================
// EXTRACT PRODUCT + MANUFACTURER COLUMNS
// SUPPORTS MANUFACTURER NAME AND ADDRESS
// ============================================

function extractRowsWithManufacturerColumn(items) {
  const results = [];
  const pages = [...new Set(items.map(item => item.page))];

  pages.forEach(pageNo => {
    const pageItems = items.filter(item => item.page === pageNo);
    const lines = groupPdfLines(pageItems);

    // Find the header even when PDF splits it into
    // separate text elements such as:
    // MANUFACTURER NAME / AND ADDRESS.
    const manufacturerLine = lines.find(line =>
      isManufacturerHeader(line.text)
    );

    if (!manufacturerLine) return;

    const headerY = manufacturerLine.y;

    // Find the text elements belonging to the manufacturer heading.
    const manufacturerHeaderItems = manufacturerLine.items;

    const manufacturerStart = Math.min(
      ...manufacturerHeaderItems.map(item => item.x)
    );

    const manufacturerEnd = Math.max(
      ...manufacturerHeaderItems.map(item =>
        item.x + Math.max(item.width, item.text.length * 4)
      )
    );

    const manufacturerCenter =
      (manufacturerStart + manufacturerEnd) / 2;

    // Find other column headings on the same header row.
    const nearbyHeaders = lines
      .filter(line =>
        Math.abs(line.y - headerY) <= 5 &&
        line !== manufacturerLine
      )
      .map(line => {
        const left = Math.min(...line.items.map(item => item.x));
        const right = Math.max(...line.items.map(item =>
          item.x + Math.max(item.width, item.text.length * 4)
        ));

        return {
          text: line.text,
          left,
          right,
          center: (left + right) / 2
        };
      });

    const leftHeaders = nearbyHeaders
      .filter(h => h.center < manufacturerCenter)
      .sort((a, b) => b.center - a.center);

    const rightHeaders = nearbyHeaders
      .filter(h => h.center > manufacturerCenter)
      .sort((a, b) => a.center - b.center);

    // Use the nearest neighbouring column headings
    // to determine the manufacturer column boundaries.
    let manufacturerLeft = leftHeaders.length
      ? (leftHeaders[0].center + manufacturerCenter) / 2
      : manufacturerStart - 30;

    let manufacturerRight = rightHeaders.length
      ? (rightHeaders[0].center + manufacturerCenter) / 2
      : Math.max(...pageItems.map(item =>
          item.x + Math.max(item.width, item.text.length * 4)
        )) + 20;

    // Correct the boundaries if the heading is unusually wide.
    manufacturerLeft = Math.min(manufacturerLeft, manufacturerStart);
    manufacturerRight = Math.max(manufacturerRight, manufacturerEnd);

    // Find the description column.
    const descriptionLine = lines.find(line =>
      Math.abs(line.y - headerY) <= 5 &&
      isDescriptionHeader(line.text)
    );

    let descriptionLeft = 0;
    let descriptionRight = manufacturerLeft;

    if (descriptionLine) {
      descriptionLeft = Math.min(
        ...descriptionLine.items.map(item => item.x)
      );
    }

    // Find product row anchors.
    let anchors = pageItems.filter(item =>
      item.y < headerY - 8 &&
      item.x < Math.max(60, descriptionLeft + 35) &&
      /^\d{1,3}$/.test(item.text.trim())
    );

    // If serial numbers are not available, use HSN numbers.
    if (!anchors.length) {
      anchors = pageItems.filter(item =>
        item.y < headerY - 8 &&
        /^\d{8,10}$/.test(item.text.replace(/\D/g, ""))
      );
    }

    anchors.sort((a, b) => b.y - a.y);

    const uniqueAnchors = [];

    anchors.forEach(anchor => {
      if (!uniqueAnchors.some(existing =>
        Math.abs(existing.y - anchor.y) < 4
      )) {
        uniqueAnchors.push(anchor);
      }
    });

    uniqueAnchors.forEach((anchor, index) => {
      const nextAnchor = uniqueAnchors[index + 1];

      const upperBoundary = anchor.y + 4;

      const lowerBoundary = nextAnchor
        ? (anchor.y + nextAnchor.y) / 2
        : anchor.y - 45;

      const rowItems = pageItems.filter(item =>
        item.y <= upperBoundary &&
        item.y >= lowerBoundary
      );

      const descriptionItems = rowItems.filter(item =>
        item.x >= descriptionLeft &&
        item.x < descriptionRight
      );

      const manufacturerItems = rowItems.filter(item =>
        item.x >= manufacturerLeft &&
        item.x <= manufacturerRight
      );

      let description = cleanDescription(
        combinePdfColumn(descriptionItems)
      );

      let manufacturerDetails = cleanManufacturerText(
        combinePdfColumn(manufacturerItems)
      );

      if (!description) return;

      // Do not use headings, country names or totals as addresses.
      if (
        isManufacturerHeader(manufacturerDetails) ||
        /^(country|india|total|subtotal|amount)$/i.test(
          manufacturerDetails
        )
      ) {
        manufacturerDetails = "";
      }

      results.push({
        description,
        manufacturerDetails
      });
    });
  });

  return results;
}

// ============================================
// CLEAN MANUFACTURER DETAILS
// ============================================

function cleanManufacturerText(value) {
  let result = String(value || "")
    .replace(/\s+/g, " ")
    .replace(/^[\s,:;-]+|[\s,:;-]+$/g, "")
    .trim();

  result = result.replace(
    /^MANUFACTURER\s*NAME\s*(?:AND|&)?\s*ADDRESS\s*[:\-]?\s*/i,
    ""
  );

  result = result.replace(
    /^MANUFACTURER\s*DETAILS\s*[:\-]?\s*/i,
    ""
  );

  result = result.replace(
    /^AND\s+ADDRESS\s*/i,
    ""
  );

  return result.trim();
}

// ============================================
// EXTRACT PRODUCTS FROM TEXT
// ============================================

function extractRowsByText(lines) {
  const results = [];

  const unitPattern =
    "PCS|PC|NOS|KG|SET|BOX|UNIT|PAIR|PR|DOZ";

  const countryPattern =
    "IN|IND|INDIA|US|USA|GB|UK";

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].replace(/\s+/g, " ").trim();

    const hsMatch = line.match(/\b\d{8,10}\b/);
    if (!hsMatch) continue;

    const prefix = line.substring(0, hsMatch.index).trim();

    const startMatch = prefix.match(
      new RegExp(
        "^\\d+\\s+\\d+\\s+(" + unitPattern + ")\\s+(.+)$",
        "i"
      )
    );

    if (!startMatch) continue;

    let description = startMatch[2];

    const countryMatch = line.match(
      new RegExp("\\b(" + countryPattern + ")\\b", "i")
    );

    if (countryMatch) {
      const position = description.toUpperCase()
        .indexOf(countryMatch[0].toUpperCase());

      if (position >= 0) {
        description = description.substring(0, position);
      }
    }

    description = cleanDescription(description);

    if (!description) continue;

    const nextLine = lines[i + 1] || "";

    if (
      nextLine &&
      !/\b\d{8,10}\b/.test(nextLine) &&
      !/^\s*\d+\s+\d+\s+/i.test(nextLine) &&
      !/TOTAL|SUBTOTAL|INVOICE TOTAL/i.test(nextLine) &&
      !isManufacturerHeader(nextLine) &&
      nextLine.length < 150
    ) {
      description += " " + nextLine;
    }

    results.push({
      description: cleanDescription(description),
      manufacturerDetails: ""
    });
  }

  return results;
}

// ============================================
// POSITION-BASED PRODUCT EXTRACTION
// ============================================

function extractRowsByPosition(items) {
  const results = [];

  const hsItems = items.filter(item =>
    /^\d{8,10}$/.test(item.text.replace(/\D/g, ""))
  );

  hsItems.forEach(hsItem => {
    const sameLine = items.filter(item =>
      item.page === hsItem.page &&
      Math.abs(item.y - hsItem.y) <= 3
    );

    const unitItem = sameLine.find(item =>
      /^(PCS|PC|NOS|KG|SET|BOX|UNIT|PAIR|PR|DOZ)$/i.test(
        item.text
      )
    );

    if (!unitItem) return;

    const descriptionParts = sameLine
      .filter(item =>
        item.x > unitItem.x &&
        item.x < hsItem.x
      )
      .sort((a, b) => a.x - b.x)
      .map(item => item.text);

    const description = cleanDescription(
      descriptionParts.join(" ")
    );

    if (description) {
      results.push({
        description,
        manufacturerDetails: ""
      });
    }
  });

  return results;
}

// ============================================
// CLEAN DESCRIPTION
// ============================================

function cleanDescription(value) {
  return String(value || "")
    .replace(/\s+/g, " ")
    .replace(/^DESCRIPTION\s+OF\s+GOODS\s*/i, "")
    .replace(/^DESCRIPTION\s+OF\s+ITEMS\s*/i, "")
    .replace(/^ITEM\s+DESCRIPTION\s*/i, "")
    .trim();
}

// ============================================
// REMOVE DUPLICATE PRODUCTS
// ============================================

function removeDuplicateItems(items) {
  const seen = new Map();

  items.forEach(item => {
    const key = normalizeProductText(item.description);
    if (!key) return;

    if (!seen.has(key)) {
      seen.set(key, item);
    } else {
      const existing = seen.get(key);

      if (
        !existing.manufacturerDetails &&
        item.manufacturerDetails
      ) {
        existing.manufacturerDetails =
          item.manufacturerDetails;
      }
    }
  });

  return Array.from(seen.values());
}

// ============================================
// HOMEMADE DETECTION
// ============================================

function isHomemadeProduct(description) {
  return /\bhome[\s-]*made\b/i.test(
    String(description || "")
  );
}

// ============================================
// REFERENCE MATCHING
// ============================================

function tokenSet(value) {
  return new Set(
    normalizeProductText(value)
      .split(" ")
      .filter(word => word.length > 1)
  );
}

function similarityScore(a, b) {
  const aa = tokenSet(a);
  const bb = tokenSet(b);

  if (!aa.size || !bb.size) return 0;

  let common = 0;

  aa.forEach(word => {
    if (bb.has(word)) common++;
  });

  return (2 * common) / (aa.size + bb.size);
}

function findReferenceRecord(description) {
  const target = normalizeProductText(description);
  if (!target) return null;

  let bestPhraseMatch = null;
  let bestPhraseLength = 0;

  // First find the longest complete reference product
  // name inside the longer invoice description.
  referenceRecords.forEach(record => {
    const source = normalizeProductText(record.description);
    if (!source) return;

    const sourceWords = source.split(" ");
    if (sourceWords.length < 2) return;

    if ((" " + target + " ").includes(" " + source + " ")) {
      if (sourceWords.length > bestPhraseLength) {
        bestPhraseMatch = record;
        bestPhraseLength = sourceWords.length;
      }
    }
  });

  if (bestPhraseMatch) return bestPhraseMatch;

  // Otherwise use similarity matching.
  let best = null;
  let bestScore = 0;

  referenceRecords.forEach(record => {
    const source = normalizeProductText(record.description);
    if (!source) return;

    const score = source === target
      ? 1
      : similarityScore(target, source);

    if (score > bestScore) {
      bestScore = score;
      best = record;
    }
  });

  return bestScore >= 0.55 ? best : null;
}

// ============================================
// REFERENCE EXCEL HEADER DETECTION
// ============================================

function findHeader(headers, alternatives) {
  const normalized = headers.map(normalizeProductText);

  for (const alt of alternatives) {
    const index = normalized.indexOf(
      normalizeProductText(alt)
    );

    if (index >= 0) return index;
  }

  return -1;
}

// ============================================
// LOAD REFERENCE EXCEL FROM GITHUB
// ============================================

async function loadReferenceWorkbookFromGitHub() {
  try {
    if (!window.XLSX) {
      throw new Error("Excel reader did not load.");
    }

    setStatus("Loading reference database from GitHub...");

    const response = await fetch(
      REFERENCE_FILE + "?v=" + Date.now(),
      { cache: "no-store" }
    );

    if (!response.ok) {
      throw new Error(
        "reference.xlsx not found in GitHub repository root."
      );
    }

    const buffer = await response.arrayBuffer();

    const workbook = XLSX.read(buffer, {
      type: "array",
      sheetRows: 40000
    });

    const sheet =
      workbook.Sheets[workbook.SheetNames[0]];

    if (!sheet) {
      throw new Error("No worksheet found.");
    }

    const rows = XLSX.utils.sheet_to_json(sheet, {
      header: 1,
      defval: "",
      raw: false
    });

    if (!rows.length) {
      throw new Error("Reference worksheet is empty.");
    }

    const headers = rows[0].map(value =>
      String(value || "").trim()
    );

    const descIndex = findHeader(headers, [
      "Description of Items",
      "Description of Item",
      "Description",
      "Product Description",
      "Item Description"
    ]);

    const endUseIndex = findHeader(headers, [
      "End Use",
      "Enduse",
      "Use"
    ]);

    const compositionIndex = findHeader(headers, [
      "Product Composition",
      "Composition",
      "Material Composition"
    ]);

    const manufactureIndex = findHeader(headers, [
      "Manufacture Details",
      "Manufacturer Details",
      "Manufacturer",
      "Mfg Details",
      "Mfg Address"
    ]);

    if (descIndex < 0) {
      throw new Error(
        "Description of Items column not found."
      );
    }

    const unique = new Map();

    for (let i = 1; i < rows.length; i++) {
      const row = rows[i];

      const description = String(
        row[descIndex] || ""
      ).trim();

      if (!description) continue;

      const key = normalizeProductText(description);
      if (!key) continue;

      const record = {
        description,

        endUse: endUseIndex >= 0
          ? String(row[endUseIndex] || "").trim()
          : "",

        composition: compositionIndex >= 0
          ? String(row[compositionIndex] || "").trim()
          : "",

        address: manufactureIndex >= 0
          ? String(row[manufactureIndex] || "").trim()
          : ""
      };

      const existing = unique.get(key);

      if (!existing) {
        unique.set(key, record);
      } else {
        if (!existing.endUse) existing.endUse = record.endUse;
        if (!existing.composition) existing.composition = record.composition;
        if (!existing.address) existing.address = record.address;
      }
    }

    referenceRecords = Array.from(unique.values());

    if (!referenceRecords.length) {
      throw new Error("No reference products found.");
    }

    setStatus(
      "Reference database loaded successfully (" +
      referenceRecords.length +
      " products). Upload your invoice."
    );

  } catch (error) {
    referenceRecords = [];
    console.error(error);

    setStatus(
      "Reference database error: " + error.message
    );
  }
}

// ============================================
// GENERATE FIVE COLUMN OUTPUT
// ============================================

function generateDescriptions(invoiceItems) {
  customsRows = removeDuplicateItems(invoiceItems).map(item => {
    const match = findReferenceRecord(item.description);

    // Use clean reference product name when it appears
    // as a complete phrase in the invoice description.
    let finalDescription = item.description;

    if (match) {
      const invoiceText =
        " " + normalizeProductText(item.description) + " ";

      const referenceText =
        " " + normalizeProductText(match.description) + " ";

      if (invoiceText.includes(referenceText)) {
        finalDescription = match.description;
      }
    }

    let manufacturerDetails = "";

    // Priority 1: Homemade product.
    if (isHomemadeProduct(item.description)) {
      manufacturerDetails = SELF_MADE_DETAILS;
    }

    // Priority 2: Manufacturer details from invoice.
    else if (
      item.manufacturerDetails &&
      item.manufacturerDetails.trim()
    ) {
      manufacturerDetails = cleanManufacturerText(
        item.manufacturerDetails
      );
    }

    // Priority 3: Manufacturer details from reference.
    else if (match && match.address) {
      manufacturerDetails = match.address;
    }

    // Priority 4: Default address.
    else {
      manufacturerDetails = DEFAULT_MANUFACTURE_DETAILS;
    }

    return {
      "Description of Items": finalDescription,

      // Only from reference. No match = blank.
      "End Use": match ? match.endUse : "",

      // Only from reference. No match = blank.
      "Product Composition": match ? match.composition : "",

      "Manufacture Details": manufacturerDetails,

      "Packing Type": PACKING_TEXT
    };
  });

  renderCustoms();

  $("downloadExcelBtn").disabled = !customsRows.length;

  $("exportStatus").textContent =
    customsRows.length + " unique products ready for Excel.";
}

// ============================================
// DISPLAY CUSTOMS TABLE
// ============================================

function renderCustoms() {
  const body = $("customsTableBody");
  body.innerHTML = "";

  const fields = [
    "Description of Items",
    "End Use",
    "Product Composition",
    "Manufacture Details",
    "Packing Type"
  ];

  customsRows.forEach((record, index) => {
    const row = document.createElement("tr");

    fields.forEach(field => {
      const td = document.createElement("td");
      const textarea = document.createElement("textarea");

      textarea.value = record[field] || "";

      textarea.setAttribute(
        "aria-label",
        field + " row " + (index + 1)
      );

      textarea.addEventListener("input", () => {
        customsRows[index][field] = textarea.value;
      });

      td.appendChild(textarea);
      row.appendChild(td);
    });

    body.appendChild(row);
  });
}

// ============================================
// DOWNLOAD EXCEL
// ============================================

function downloadExcel() {
  if (!customsRows.length) {
    alert("Generate descriptions first.");
    return;
  }

  if (!window.XLSX) {
    alert("Excel library did not load.");
    return;
  }

  const headers = [
    "Description of Items",
    "End Use",
    "Product Composition",
    "Manufacture Details",
    "Packing Type"
  ];

  const sheet = XLSX.utils.json_to_sheet(
    customsRows,
    { header: headers }
  );

  sheet["!cols"] = [
    { wch: 35 },
    { wch: 30 },
    { wch: 40 },
    { wch: 55 },
    { wch: 55 }
  ];

  const workbook = XLSX.utils.book_new();

  XLSX.utils.book_append_sheet(
    workbook,
    sheet,
    "Customs Descriptions"
  );

  XLSX.writeFile(
    workbook,
    "Customs_Clearance_Descriptions.xlsx"
  );

  $("exportStatus").textContent =
    "Excel file downloaded successfully.";
}
